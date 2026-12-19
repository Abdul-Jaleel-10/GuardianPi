"""
Comprehensive automated test suite for GuardianPi backend.
Uses an isolated temporary SQLite database and images directory,
and mocks Twilio + OpenStreetMap Overpass so NO real SMS is ever sent
and existing records/images in guardianpi.db / images/ are never touched.
"""

import os
import shutil
import sqlite3
import tempfile
import time
import unittest
from unittest.mock import MagicMock, patch
import requests

# Configure isolated test environment BEFORE importing server/database
_TEST_TMP_DIR = tempfile.mkdtemp(prefix="guardianpi_test_")
os.environ["GUARDIANPI_DB_FILE"] = os.path.join(_TEST_TMP_DIR, "test_guardianpi.db")
os.environ["GUARDIANPI_IMAGES_DIR"] = os.path.join(_TEST_TMP_DIR, "images")
os.environ["GUARDIANPI_SKIP_DOTENV"] = "true"
os.environ["TWILIO_ACCOUNT_SID"] = "AC_TEST_MOCK_SID"
os.environ["TWILIO_AUTH_TOKEN"] = "TEST_MOCK_TOKEN"
os.environ["TWILIO_PHONE_NUMBER"] = "+15005550006"
os.environ["DESTINATION_PHONE_NUMBER"] = "+910000000000"
os.environ["SMS_CANCEL_WINDOW_SECONDS"] = "2"
os.environ["DEVICE_OFFLINE_THRESHOLD_SECONDS"] = "10"
os.environ["ENABLE_SIMULATION_SMS"] = "false"

import database  # noqa: E402
import server  # noqa: E402
import companion_gateway  # noqa: E402

SAMPLE_JPEG = bytes([
    0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xFF, 0xD9
])


class GuardianPiTestCase(unittest.TestCase):
    def setUp(self):
        server.app.config["SKIP_SMS_FOR_CALL_TEST"] = False
        server.app.config["HARDWARE_EVIDENCE_TEST"] = False
        server.app.config["REQUIRE_LOCAL_AUTH"] = False
        server._LOGIN_IP_FAILS.clear()
        # Reset isolated test DB and images folder for each test
        with server.sms_dispatch_lock:
            for tid in list(server.active_timers.keys()):
                timer = server.active_timers.pop(tid, None)
                if timer:
                    timer.cancel()

        if os.path.exists(server.SAVE_FOLDER):
            shutil.rmtree(server.SAVE_FOLDER, ignore_errors=True)
        os.makedirs(server.SAVE_FOLDER, exist_ok=True)
        database.init_db(database.DB_FILE, server.SAVE_FOLDER)
        conn = database.get_db_connection(database.DB_FILE)
        try:
            for tbl in (
                "user_sessions",
                "users",
                "incident_access_tokens",
                "system_runtime_config",
                "call_requests",
                "images",
                "event_logs",
                "accidents",
                "mobile_locations",
                "device_heartbeats",
                "hospital_cache",
            ):
                conn.execute(f"DELETE FROM {tbl}")
            conn.execute("UPDATE device_pairings SET auto_call_enabled = 1")
            conn.execute("DELETE FROM sqlite_sequence")
            conn.commit()
        finally:
            conn.close()
        self.client = server.app.test_client()

        # Always mock Twilio client
        self.mock_twilio = MagicMock()
        mock_msg = MagicMock()
        mock_msg.sid = "SM_MOCK_1234567890"
        mock_msg.status = "queued"
        mock_msg.error_code = None
        mock_msg.error_message = None
        self.mock_twilio.messages.create.return_value = mock_msg

        mock_fetch_msg = MagicMock()
        mock_fetch_msg.status = "delivered"
        mock_fetch_msg.error_code = None
        mock_fetch_msg.error_message = None
        self.mock_twilio.messages.return_value.fetch.return_value = mock_fetch_msg

        server.twilio_client = self.mock_twilio

    def test_01_non_destructive_migration_of_real_db_copy(self):
        real_db = os.path.join(os.path.dirname(os.path.abspath(__file__)), "guardianpi.db")
        if not os.path.exists(real_db):
            self.skipTest("guardianpi.db not present")

        pre_conn = sqlite3.connect(real_db)
        try:
            pre_acc = pre_conn.execute("SELECT COUNT(*) FROM accidents").fetchone()[0]
            pre_img = pre_conn.execute("SELECT COUNT(*) FROM images").fetchone()[0]
            has_cr = pre_conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='call_requests'"
            ).fetchone()
            pre_cr = pre_conn.execute("SELECT COUNT(*) FROM call_requests").fetchone()[0] if has_cr else 0
            cols = [r[1] for r in pre_conn.execute("PRAGMA table_info(accidents)").fetchall()]
            pre_pending = (
                pre_conn.execute("SELECT COUNT(*) FROM accidents WHERE call_status = 'PENDING'").fetchone()[0]
                if "call_status" in cols
                else 0
            )
        finally:
            pre_conn.close()

        copy_db = os.path.join(_TEST_TMP_DIR, "real_copy.db")
        shutil.copy(real_db, copy_db)
        database.init_db(db_file=copy_db, images_dir=None)

        conn = sqlite3.connect(copy_db)
        try:
            acc_count = conn.execute("SELECT COUNT(*) FROM accidents").fetchone()[0]
            img_count = conn.execute("SELECT COUNT(*) FROM images").fetchone()[0]
            null_inc = conn.execute("SELECT COUNT(*) FROM accidents WHERE incident_id IS NULL").fetchone()[0]
            cr_count = conn.execute("SELECT COUNT(*) FROM call_requests").fetchone()[0]
            pending_hist = conn.execute("SELECT COUNT(*) FROM accidents WHERE call_status = 'PENDING'").fetchone()[0]
            tok_tbl = conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='incident_access_tokens'"
            ).fetchone()
            cfg_tbl = conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='system_runtime_config'"
            ).fetchone()
            users_tbl = conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='users'"
            ).fetchone()
            sess_tbl = conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='user_sessions'"
            ).fetchone()
            self.assertEqual(acc_count, pre_acc)
            self.assertEqual(img_count, pre_img)
            self.assertEqual(null_inc, 0)
            self.assertEqual(cr_count, pre_cr)
            self.assertEqual(pending_hist, pre_pending)
            self.assertIsNotNone(tok_tbl)
            self.assertIsNotNone(cfg_tbl)
            self.assertIsNotNone(users_tbl)
            self.assertIsNotNone(sess_tbl)
        finally:
            conn.close()

    def test_02_register_unique_incident_duplicate_guard_and_five_images(self):
        payload = {
            "device_id": "ESP32-CAM-01",
            "vehicle_id": "TN-01-GP-2027",
            "accel_g": 3.45,
            "accel_ms2": 33.83,
            "gyro_dps": 210.5,
            "tilt_deg": 62.4,
            "impact_delta_g": 2.45,
            "trigger_reason": "ACCEL_THRESHOLD_EXCEEDED+HIGH_GYRO+HIGH_TILT",
            "camera_available": True,
            "mpu_available": True,
        }
        res = self.client.post("/api/accidents/register", json=payload)
        self.assertEqual(res.status_code, 201)
        data = res.get_json()
        self.assertTrue(data["success"])
        self.assertFalse(data["duplicate"])
        incident_id = data["incident_id"]
        accident_id = data["accident_id"]
        self.assertTrue(incident_id.startswith("GPI-"))
        self.assertEqual(data["sms_status"], "PENDING")

        # Duplicate rapid trigger from same device should reuse existing incident
        res_dup = self.client.post("/api/accidents/register", json=payload)
        self.assertEqual(res_dup.status_code, 200)
        dup_data = res_dup.get_json()
        self.assertTrue(dup_data["duplicate"])
        self.assertEqual(dup_data["incident_id"], incident_id)

        # Upload 5 frames linked to incident_id
        for _ in range(5):
            up = self.client.post(
                f"/upload?incident_id={incident_id}",
                data=SAMPLE_JPEG,
                content_type="image/jpeg",
            )
            self.assertEqual(up.status_code, 200)

        detail = self.client.get(f"/api/accidents/{accident_id}").get_json()["accident"]
        self.assertEqual(detail["images_count"], 5)
        self.assertEqual(len(detail["images"]), 5)
        self.assertAlmostEqual(detail["accel_g"], 3.45, places=2)
        self.assertAlmostEqual(detail["gyro_dps"], 210.5, places=1)
        self.assertAlmostEqual(detail["tilt_deg"], 62.4, places=1)

        # Cancel so timer doesn't linger
        self.client.post(f"/api/accidents/{accident_id}/cancel", json={"reason": "test cleanup"})

    def test_03_backward_compatible_legacy_upload_grouping(self):
        for _ in range(5):
            up = self.client.post("/upload", data=SAMPLE_JPEG, content_type="image/jpeg")
            self.assertEqual(up.status_code, 200)

        accs = self.client.get("/api/accidents").get_json()["accidents"]
        self.assertEqual(len(accs), 1)
        self.assertEqual(accs[0]["images_count"], 5)
        self.assertEqual(accs[0]["sensor_data_source"], "LEGACY_UPLOAD")
        self.client.post(f"/api/accidents/{accs[0]['id']}/cancel", json={"reason": "test cleanup"})

    def test_04_false_alarm_cancellation_preserves_evidence_and_blocks_sms(self):
        res = self.client.post("/api/accidents/register", json={"accel_g": 2.9, "accel_ms2": 28.4})
        data = res.get_json()
        acc_id = data["accident_id"]
        inc_id = data["incident_id"]

        # Upload 2 images during countdown
        for _ in range(2):
            self.client.post(f"/upload?incident_id={inc_id}", data=SAMPLE_JPEG, content_type="image/jpeg")

        cancel_res = self.client.post(
            f"/api/accidents/{acc_id}/cancel",
            json={"reason": "Rider confirmed safe"},
        )
        self.assertEqual(cancel_res.status_code, 200)
        cancelled_acc = cancel_res.get_json()["accident"]
        self.assertEqual(cancelled_acc["sms_status"], "CANCELLED")
        self.assertEqual(cancelled_acc["status"], "CANCELLED")
        self.assertEqual(cancelled_acc["response_status"], "FALSE_ALARM_CANCELLED")
        self.assertEqual(cancelled_acc["images_count"], 2)

        # Wait past 2s window to ensure no SMS is dispatched
        time.sleep(2.4)
        self.mock_twilio.messages.create.assert_not_called()

        # Immediate SOS after cancellation must fail with 409
        sos_res = self.client.post(f"/api/accidents/{acc_id}/send-sos")
        self.assertEqual(sos_res.status_code, 409)

    def test_05_auto_sms_dispatch_after_countdown_and_twilio_verification(self):
        res = self.client.post(
            "/api/accidents/register",
            json={
                "device_id": "ESP32-CAM-01",
                "vehicle_id": "TN-01-GP-2027",
                "accel_g": 3.80,
                "accel_ms2": 37.26,
                "gyro_dps": 250.0,
                "tilt_deg": 70.0,
            },
        )
        data = res.get_json()
        acc_id = data["accident_id"]
        inc_id = data["incident_id"]

        # Wait for 2s cancellation window to expire automatically
        time.sleep(2.5)

        self.mock_twilio.messages.create.assert_called_once()
        sms_kwargs = self.mock_twilio.messages.create.call_args.kwargs
        body = sms_kwargs["body"]
        self.assertIn("GuardianPi SOS: Possible accident detected.", body)
        self.assertIn("Vehicle: TN-01-GP-2027", body)
        self.assertIn("Impact: 3.80 g", body)
        self.assertIn("Location: Unavailable (No GPS fix)", body)
        self.assertNotIn(server.LATITUDE, body)
        self.assertIn("Please contact the rider immediately.", body)
        self.assertLessEqual(len(body), 200)

        detail = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]
        self.assertEqual(detail["sms_status"], "SUBMITTED")
        self.assertEqual(detail["sms_sid"], "SM_MOCK_1234567890")

        # Attempting to cancel after dispatch must return 409
        late_cancel = self.client.post(f"/api/accidents/{acc_id}/cancel")
        self.assertEqual(late_cancel.status_code, 409)

        # Verify delivery status via Twilio mock
        verify_res = self.client.post(f"/api/accidents/{acc_id}/verify-sms")
        self.assertEqual(verify_res.status_code, 200)
        verified_acc = verify_res.get_json()["accident"]
        self.assertEqual(verified_acc["sms_status"], "DELIVERED")
        self.assertEqual(verified_acc["twilio_raw_status"], "delivered")

    def test_06_immediate_sos_prevents_duplicate_dispatch(self):
        res = self.client.post("/api/accidents/register", json={"accel_g": 4.1, "accel_ms2": 40.2})
        acc_id = res.get_json()["accident_id"]

        sos1 = self.client.post(f"/api/accidents/{acc_id}/send-sos")
        self.assertEqual(sos1.status_code, 200)
        self.assertEqual(sos1.get_json()["accident"]["sms_status"], "SUBMITTED")
        self.mock_twilio.messages.create.assert_called_once()

        # Second SOS call must not send a second SMS
        sos2 = self.client.post(f"/api/accidents/{acc_id}/send-sos")
        self.assertEqual(sos2.status_code, 409)
        self.mock_twilio.messages.create.assert_called_once()

    def test_07_operator_response_tracking_and_timeline_sources(self):
        res = self.client.post("/api/accidents/register", json={"accel_g": 3.0, "accel_ms2": 29.4})
        acc_id = res.get_json()["accident_id"]
        self.client.post(f"/api/accidents/{acc_id}/send-sos")

        ack = self.client.post(f"/api/accidents/{acc_id}/acknowledge", json={"notes": "Operator saw alert"})
        self.assertEqual(ack.status_code, 200)
        self.assertEqual(ack.get_json()["accident"]["response_status"], "ACKNOWLEDGED")

        assist = self.client.post(f"/api/accidents/{acc_id}/assistance-arranged", json={"notes": "Campus patrol dispatched"})
        self.assertEqual(assist.status_code, 200)
        self.assertEqual(assist.get_json()["accident"]["response_status"], "ASSISTANCE_ARRANGED")

        resolved = self.client.post(f"/api/accidents/{acc_id}/resolve", json={"notes": "Rider safe"})
        self.assertEqual(resolved.status_code, 200)
        resolved_acc = resolved.get_json()["accident"]
        self.assertEqual(resolved_acc["status"], "RESOLVED")
        self.assertEqual(resolved_acc["response_status"], "RESOLVED")

        detail = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]
        sources = {item["event_type"]: item["source"] for item in detail["timeline"]}
        self.assertEqual(sources.get("ACCIDENT_DETECTED"), "AUTOMATIC_SENSOR")
        self.assertEqual(sources.get("OPERATOR_ACKNOWLEDGED"), "OPERATOR_MANUAL")
        self.assertEqual(sources.get("ASSISTANCE_ARRANGED"), "OPERATOR_MANUAL")
        self.assertEqual(sources.get("ACCIDENT_RESOLVED"), "OPERATOR_MANUAL")

    def test_08_simulation_isolation_and_no_real_sms_by_default(self):
        sim_res = self.client.post("/api/simulate-accident", json={})
        self.assertEqual(sim_res.status_code, 200)
        sim_data = sim_res.get_json()
        self.assertTrue(sim_data["is_simulated"])
        self.assertEqual(sim_data["sms_status"], "SKIPPED_SIMULATION")
        self.assertEqual(len(sim_data["statuses"]), 5)
        self.mock_twilio.messages.create.assert_not_called()

        # Attempting real SMS simulation when disabled on server must be rejected
        denied = self.client.post("/api/simulate-accident", json={"confirm_real_sms": True})
        self.assertEqual(denied.status_code, 403)
        self.mock_twilio.messages.create.assert_not_called()

        # Simulation must NOT fake ESP32 online status
        dev_status = self.client.get("/api/device/status").get_json()
        self.assertFalse(dev_status["esp32_online"])

    def test_09_device_heartbeat_monitoring(self):
        # Initially offline even though Flask is running
        stats0 = self.client.get("/api/stats").get_json()
        self.assertEqual(stats0["system_status"], "ONLINE")
        self.assertFalse(stats0["device_status"]["esp32_online"])

        hb = self.client.post(
            "/api/device/heartbeat",
            json={
                "device_id": "ESP32-CAM-01",
                "camera_available": True,
                "mpu_available": True,
                "wifi_rssi": -58,
                "firmware_version": "2.0.0-HACKATHON",
            },
        )
        self.assertEqual(hb.status_code, 200)
        dev = hb.get_json()["device_status"]
        self.assertTrue(dev["esp32_online"])
        self.assertTrue(dev["camera_available"])
        self.assertTrue(dev["mpu_available"])
        self.assertEqual(dev["wifi_rssi"], -58)

    @patch("server.requests.post")
    def test_10_nearby_hospitals_overpass_and_fallback(self, mock_post):
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.raise_for_status.return_value = None
        mock_resp.json.return_value = {
            "elements": [
                {"lat": 12.8750, "lon": 80.2250, "tags": {"name": "Chettinad Hospital"}},
                {"lat": 12.8800, "lon": 80.2300, "tags": {"name": "Apollo Clinic"}},
                {"center": {"lat": 12.8900, "lon": 80.2400}, "tags": {"name": "Global Hospitals"}},
                {"lat": 12.9100, "lon": 80.2500, "tags": {"name": "Farther Hospital"}},
            ]
        }
        mock_post.return_value = mock_resp

        res = self.client.get("/api/hospitals?lat=12.8707391&lon=80.2221586")
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertTrue(data["available"])
        self.assertEqual(len(data["hospitals"]), 4)
        self.assertEqual(data["hospitals"][0]["name"], "Chettinad Hospital")
        self.assertIn("navigation_url", data["hospitals"][0])

        # Test graceful failure on uncached coordinates when Overpass fails
        mock_post.side_effect = server.requests.RequestException("Overpass timeout")
        res_err = self.client.get("/api/hospitals?lat=13.00000&lon=80.10000")
        self.assertEqual(res_err.status_code, 200)
        err_data = res_err.get_json()
        self.assertFalse(err_data["available"])
        self.assertEqual(err_data["hospitals"], [])

    def test_11_legacy_upload_cancelled_mid_burst_no_duplicate_sms(self):
        # Upload first 2 frames from legacy firmware (no incident_id)
        for _ in range(2):
            up = self.client.post("/upload", data=SAMPLE_JPEG, content_type="image/jpeg")
            self.assertEqual(up.status_code, 200)

        accs = self.client.get("/api/accidents").get_json()["accidents"]
        self.assertEqual(len(accs), 1)
        acc_id = accs[0]["id"]

        # Cancel alert mid-burst
        cancel_res = self.client.post(f"/api/accidents/{acc_id}/cancel", json={"reason": "false alarm"})
        self.assertEqual(cancel_res.status_code, 200)

        # Remaining 3 legacy frames arrive -> must attach to the cancelled incident, NOT create a 2nd incident
        for _ in range(3):
            up = self.client.post("/upload", data=SAMPLE_JPEG, content_type="image/jpeg")
            self.assertEqual(up.status_code, 200)

        accs_after = self.client.get("/api/accidents").get_json()["accidents"]
        self.assertEqual(len(accs_after), 1)
        self.assertEqual(accs_after[0]["images_count"], 5)
        self.assertEqual(accs_after[0]["sms_status"], "CANCELLED")

        time.sleep(2.4)
        self.mock_twilio.messages.create.assert_not_called()

    def test_12_interrupted_dispatch_recovery_prevents_duplicate_sms(self):
        conn = database.get_db_connection(database.DB_FILE)
        try:
            conn.execute(
                """
                INSERT INTO accidents (
                    incident_id, timestamp, latitude, longitude, location_name,
                    status, buzzer_status, sms_status, images_count
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                ("GPI-20261218-9999", "2026-12-18 12:00:00", "12.8707391", "80.2221586", "St. Paul's Block", "ACTIVE", "LOCAL_PULSE_TRIGGERED", "DISPATCHING", 0),
            )
            conn.commit()
        finally:
            conn.close()

        server._recover_interrupted_dispatches()
        self.mock_twilio.messages.create.assert_not_called()

        accs = self.client.get("/api/accidents").get_json()["accidents"]
        self.assertEqual(accs[0]["sms_status"], "FAILED")
        self.assertIn("auto-retry suppressed", accs[0]["sms_error"])

    @patch("server.requests.post")
    def test_13_hospital_mirror_fallback_and_stale_cache(self, mock_post):
        mock_ok = MagicMock()
        mock_ok.status_code = 200
        mock_ok.raise_for_status.return_value = None
        mock_ok.json.return_value = {
            "elements": [
                {"lat": 12.8750, "lon": 80.2250, "tags": {"name": "Mirror Hospital"}}
            ]
        }
        # First 2 calls (primary endpoint retries) fail; 3rd call (fallback mirror) succeeds
        mock_post.side_effect = [
            server.requests.RequestException("primary timeout 1"),
            server.requests.RequestException("primary timeout 2"),
            mock_ok,
        ]
        res = self.client.get("/api/hospitals?lat=12.87074&lon=80.22216")
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertTrue(data["available"])
        self.assertEqual(data["hospitals"][0]["name"], "Mirror Hospital")
        self.assertIn("google_maps_search_url", data)

        # Force refresh when all Overpass endpoints fail -> should return stale cache cleanly
        mock_post.side_effect = server.requests.RequestException("all mirrors down")
        res_stale = self.client.get("/api/hospitals?lat=12.87074&lon=80.22216&refresh=1")
        self.assertEqual(res_stale.status_code, 200)
        stale_data = res_stale.get_json()
        self.assertTrue(stale_data["available"])
        self.assertTrue(stale_data["stale_cache"])
        self.assertEqual(stale_data["hospitals"][0]["name"], "Mirror Hospital")

    def test_14_log_privacy_masking_for_phone_and_sid(self):
        conn = database.get_db_connection(database.DB_FILE)
        try:
            conn.execute(
                "INSERT INTO event_logs (accident_id, timestamp, event_type, description, status, source) VALUES (?, ?, ?, ?, ?, ?)",
                (None, "2026-12-18 12:00:00", "SMS_SENT", "Legacy SMS sent to +919345277879 (SID: SM1234567890abcdef)", "success", "AUTOMATIC_TWILIO"),
            )
            conn.commit()
        finally:
            conn.close()

        logs = self.client.get("/api/logs").get_json()["logs"]
        desc = logs[0]["description"]
        self.assertNotIn("+919345277879", desc)
        self.assertNotIn("SM1234567890abcdef", desc)
        self.assertIn("7879", desc)
        self.assertIn("****", desc)

    def _get_pairing_token(self):
        res = self.client.get("/api/location/status")
        self.assertEqual(res.status_code, 200)
        return res.get_json()["pairing_token"]

    def test_15_mobile_location_auth_and_validation(self):
        token = self._get_pairing_token()
        now_iso = time.strftime("%Y-%m-%dT%H:%M:%S")

        # Missing / invalid token -> 401
        unauth = self.client.post(
            "/api/mobile-location",
            json={"latitude": 12.9912, "longitude": 80.2334, "accuracy_m": 12.5, "gps_timestamp": now_iso},
        )
        self.assertEqual(unauth.status_code, 401)

        bad_tok = self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": "wrong-token"},
            json={"latitude": 12.9912, "longitude": 80.2334, "accuracy_m": 12.5, "gps_timestamp": now_iso},
        )
        self.assertEqual(bad_tok.status_code, 401)

        # Invalid coordinates / accuracy / timestamp -> 400
        bad_lat = self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 95.0, "longitude": 80.2334, "accuracy_m": 12.5, "gps_timestamp": now_iso},
        )
        self.assertEqual(bad_lat.status_code, 400)

        bad_acc = self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 12.9912, "longitude": 80.2334, "accuracy_m": -5, "gps_timestamp": now_iso},
        )
        self.assertEqual(bad_acc.status_code, 400)

        bad_ts = self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 12.9912, "longitude": 80.2334, "accuracy_m": 10, "gps_timestamp": "not-a-timestamp"},
        )
        self.assertEqual(bad_ts.status_code, 400)

        # Valid submission -> 200 and only latest stored
        ok = self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 12.991234, "longitude": 80.233456, "accuracy_m": 14.2, "gps_timestamp": now_iso},
        )
        self.assertEqual(ok.status_code, 200)
        self.assertTrue(ok.get_json()["is_accurate"])

        status = self.client.get("/api/location/status").get_json()
        self.assertEqual(status["status_label"], "ACTIVE_VALID")
        self.assertTrue(status["is_usable"])

    def test_16_permanent_accident_location_snapshot_and_sms_format(self):
        token = self._get_pairing_token()
        now_iso = time.strftime("%Y-%m-%dT%H:%M:%S")

        # 1. Phone reports valid GPS near IIT Madras
        self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 12.991234, "longitude": 80.233456, "accuracy_m": 12.5, "gps_timestamp": now_iso},
        )

        # 2. Register crash & immediately dispatch SMS (mocked Twilio)
        reg = self.client.post(
            "/api/accidents/register",
            json={"device_id": "ESP32-CAM-01", "accel_g": 3.5, "accel_ms2": 34.3},
        )
        self.assertEqual(reg.status_code, 201)
        acc_id = reg.get_json()["accident_id"]

        # 3. Phone subsequently moves elsewhere
        self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 13.082700, "longitude": 80.270700, "accuracy_m": 9.0, "gps_timestamp": now_iso},
        )

        # 4. Historical incident snapshot must remain at 12.991234, 80.233456
        detail = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]
        self.assertEqual(detail["location_source"], "MOBILE_GPS")
        self.assertAlmostEqual(float(detail["latitude"]), 12.991234, places=5)
        self.assertAlmostEqual(float(detail["longitude"]), 80.233456, places=5)
        self.assertAlmostEqual(float(detail["location_accuracy_m"]), 12.5, places=1)

        # 5. Dispatch SOS and verify SMS body uses concise Mobile GPS format + exact map link
        sos = self.client.post(f"/api/accidents/{acc_id}/send-sos")
        self.assertEqual(sos.status_code, 200)
        sms_body = self.mock_twilio.messages.create.call_args.kwargs["body"]
        self.assertIn("Location: https://maps.google.com/?q=12.9912340,80.2334560", sms_body)
        self.assertNotIn("Demo Location", sms_body)
        self.assertLessEqual(len(sms_body), 200)

    def test_17_stale_poor_accuracy_last_known_and_missing_gps_safety(self):
        token = self._get_pairing_token()
        now_iso = time.strftime("%Y-%m-%dT%H:%M:%S")

        # Case A: Poor accuracy (> 100m) -> preserves LAST_KNOWN_GPS instead of static St. Paul's demo coords
        self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 12.991234, "longitude": 80.233456, "accuracy_m": 250.0, "gps_timestamp": now_iso},
        )
        reg_poor = self.client.post("/api/accidents/register", json={"accel_g": 3.2, "accel_ms2": 31.4})
        acc_poor = reg_poor.get_json()["accident"]
        self.assertEqual(acc_poor["location_source"], "LAST_KNOWN_GPS")
        self.assertAlmostEqual(float(acc_poor["latitude"]), 12.991234, places=5)
        self.assertIn("accuracy insufficient", acc_poor["location_fallback_reason"].lower())
        self.client.post(f"/api/accidents/{acc_poor['id']}/cancel", json={"reason": "cleanup"})

        # Case B: Stale location (> 30s old) -> preserves last known coordinates + timestamp, clearly labelled in SMS
        self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 12.991234, "longitude": 80.233456, "accuracy_m": 10.0, "gps_timestamp": "2026-12-19 08:30:00"},
        )
        conn = database.get_db_connection(database.DB_FILE)
        try:
            conn.execute(
                "UPDATE mobile_locations SET received_at = '2026-01-01 00:00:00' WHERE device_id = 'ESP32-CAM-01'"
            )
            conn.commit()
        finally:
            conn.close()

        reg_stale = self.client.post("/api/accidents/register", json={"accel_g": 3.6, "accel_ms2": 35.3})
        acc_stale = reg_stale.get_json()["accident"]
        self.assertEqual(acc_stale["location_source"], "LAST_KNOWN_GPS")
        self.assertAlmostEqual(float(acc_stale["latitude"]), 12.991234, places=5)
        self.assertIn("2026-12-19 08:30:00", acc_stale["location_timestamp"])
        self.assertIn("stale", acc_stale["location_fallback_reason"].lower())

        # Verify SMS clearly indicates Last Known location with timestamp (no fake St. Paul's coords)
        self.client.post(f"/api/accidents/{acc_stale['id']}/send-sos")
        sms_body = self.mock_twilio.messages.create.call_args.kwargs["body"]
        self.assertIn("Last Known", sms_body)
        self.assertIn("12.9912340,80.2334560", sms_body)
        self.assertNotIn(server.LATITUDE, sms_body)
        self.assertLessEqual(len(sms_body), 200)

        # Case C: Completely unavailable GPS (distinct device with no mobile_locations row) -> LOCATION_UNAVAILABLE
        self.mock_twilio.messages.create.reset_mock()
        reg_missing = self.client.post(
            "/api/accidents/register",
            json={"device_id": "ESP32-CAM-NO-GPS", "vehicle_id": "NO-GPS-VEH", "accel_g": 4.0, "accel_ms2": 39.2},
        )
        self.assertEqual(reg_missing.status_code, 201)
        acc_missing = reg_missing.get_json()["accident"]
        self.assertEqual(acc_missing["location_source"], "LOCATION_UNAVAILABLE")
        self.assertEqual(acc_missing["location_name"], "Location Unavailable")
        self.assertIsNone(acc_missing["latitude"])
        self.assertIsNone(acc_missing["longitude"])
        self.assertIsNone(acc_missing["maps_url"])

        # Real SMS still dispatches immediately without faking St. Paul's Block coordinates
        self.client.post(f"/api/accidents/{acc_missing['id']}/send-sos")
        self.mock_twilio.messages.create.assert_called_once()
        missing_sms = self.mock_twilio.messages.create.call_args.kwargs["body"]
        self.assertIn("Location: Unavailable", missing_sms)
        self.assertNotIn(server.LATITUDE, missing_sms)

        # Hospital lookup with unavailable GPS skips cleanly without substituting demo coords
        hosp_missing = self.client.get(f"/api/accidents/{acc_missing['id']}/hospitals").get_json()
        self.assertFalse(hosp_missing["available"])
        self.assertIsNone(hosp_missing["query_location"])
        self.assertIsNone(hosp_missing["google_maps_search_url"])

    def test_18_stop_sharing_session_preserves_last_known_location(self):
        token = self._get_pairing_token()
        now_iso = time.strftime("%Y-%m-%dT%H:%M:%S")
        self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 12.991234, "longitude": 80.233456, "accuracy_m": 10.0, "gps_timestamp": now_iso},
        )
        stop_res = self.client.post("/api/mobile-location/stop", headers={"X-Pairing-Token": token})
        self.assertEqual(stop_res.status_code, 200)
        self.assertFalse(stop_res.get_json()["sharing_active"])

        reg = self.client.post("/api/accidents/register", json={"accel_g": 3.1, "accel_ms2": 30.4})
        acc = reg.get_json()["accident"]
        self.assertEqual(acc["location_source"], "LAST_KNOWN_GPS")
        self.assertAlmostEqual(float(acc["latitude"]), 12.991234, places=5)
        self.assertIn("stopped", acc["location_fallback_reason"].lower())
        self.client.post(f"/api/accidents/{acc['id']}/cancel", json={"reason": "cleanup"})

    def test_19_simulated_incidents_stay_separated_from_mobile_gps(self):
        token = self._get_pairing_token()
        now_iso = time.strftime("%Y-%m-%dT%H:%M:%S")
        self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 12.991234, "longitude": 80.233456, "accuracy_m": 10.0, "gps_timestamp": now_iso},
        )

        sim = self.client.post("/api/simulate-accident", json={}).get_json()
        detail = self.client.get(f"/api/accidents/{sim['accident_id']}").get_json()["accident"]
        self.assertTrue(detail["is_simulated"])
        self.assertEqual(detail["location_source"], "SIMULATION_STATIC_DEMO")
        self.assertEqual(detail["latitude"], server.LATITUDE)

    def test_20_restricted_companion_gateway_blocks_admin_and_unauthenticated_scope_b(self):
        gw = companion_gateway.gateway_app.test_client()
        for blocked_path in (
            "/api/images",
            "/api/location/status",
            "/api/simulate-accident",
            "/api/auth/setup",
            "/upload",
            "/admin",
        ):
            r = gw.get(blocked_path)
            self.assertEqual(r.status_code, 403, f"Expected 403 on {blocked_path}, got {r.status_code}")

        # Scope B protected endpoints reject unauthenticated requests cleanly (401)
        for unauth_path in (
            "/api/accidents",
            "/api/stats",
            "/api/logs",
            "/images/test.jpg",
        ):
            r = gw.get(unauth_path)
            self.assertEqual(r.status_code, 401, f"Expected 401 on {unauth_path}, got {r.status_code}")

        # Root with pairing token redirects to /location-companion
        r_root = gw.get("/?token=abc")
        self.assertEqual(r_root.status_code, 302)
        self.assertIn("/location-companion?token=abc", r_root.headers["Location"])

    def test_21_sms_length_gsm7_segments_and_twilio_error_logging(self):
        # 1. Verify Mobile GPS and Demo Fallback SMS metrics (<=200 chars, GSM-7, <=2 trial segments)
        mobile_acc = {
            "id": 99,
            "vehicle_id": "TN-01-GP-2027",
            "accel_g": 5.25,
            "latitude": "12.9912340",
            "longitude": "80.2334560",
            "location_source": "MOBILE_GPS",
            "is_simulated": False,
        }
        mobile_body = server._build_emergency_sms(mobile_acc)
        mobile_metrics = server._estimate_sms_segments(mobile_body, include_trial_prefix=True)
        self.assertTrue(mobile_metrics["is_gsm7"])
        self.assertLessEqual(mobile_metrics["body_length"], 200)
        self.assertLessEqual(mobile_metrics["estimated_segments"], 2)

        demo_acc = {
            "id": 100,
            "vehicle_id": "TN-01-GP-2027",
            "accel_g": 5.25,
            "latitude": "12.8707391",
            "longitude": "80.2221586",
            "location_source": "STATIC_DEMO_FALLBACK",
            "is_simulated": False,
        }
        demo_body = server._build_emergency_sms(demo_acc)
        demo_metrics = server._estimate_sms_segments(demo_body, include_trial_prefix=True)
        self.assertTrue(demo_metrics["is_gsm7"])
        self.assertLessEqual(demo_metrics["body_length"], 200)
        self.assertLessEqual(demo_metrics["estimated_segments"], 2)

        # 2. Verify Twilio error code and message are recorded in logs on immediate create failure
        class FakeTwilioError(Exception):
            def __init__(self, code, msg):
                super().__init__(msg)
                self.code = code
                self.msg = msg

        self.mock_twilio.messages.create.side_effect = FakeTwilioError(30044, "Trial Message Length Exceeded")
        reg = self.client.post("/api/accidents/register", json={"accel_g": 4.2, "accel_ms2": 41.2})
        acc_id = reg.get_json()["accident_id"]
        self.client.post(f"/api/accidents/{acc_id}/send-sos")

        detail = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]
        self.assertEqual(detail["sms_status"], "FAILED")
        self.assertIn("30044", detail["sms_error"])
        self.assertIn("Trial Message Length Exceeded", detail["sms_error"])
        fail_logs = [l for l in detail["timeline"] if l["event_type"] == "SMS_FAILED"]
        self.assertEqual(len(fail_logs), 1)
        self.assertIn("30044", fail_logs[0]["description"])
        self.assertIn("Trial Message Length Exceeded", fail_logs[0]["description"])

        # 3. Verify async delivery failure (fetch returns failed + error_code + error_message)
        self.mock_twilio.messages.create.side_effect = None
        reg2 = self.client.post(
            "/api/accidents/register",
            json={"device_id": "ESP32-CAM-02", "accel_g": 3.9, "accel_ms2": 38.2},
        )
        acc2_id = reg2.get_json()["accident_id"]
        self.assertNotEqual(acc2_id, acc_id)
        self.client.post(f"/api/accidents/{acc2_id}/send-sos")

        fetch_fail = MagicMock()
        fetch_fail.status = "failed"
        fetch_fail.error_code = 30044
        fetch_fail.error_message = "Trial Message Length Exceeded"
        self.mock_twilio.messages.return_value.fetch.return_value = fetch_fail

        self.client.post(f"/api/accidents/{acc2_id}/verify-sms")
        detail2 = self.client.get(f"/api/accidents/{acc2_id}").get_json()["accident"]
        self.assertEqual(detail2["sms_status"], "FAILED")
        self.assertIn("30044", detail2["sms_error"])
        deliv_fail_logs = [l for l in detail2["timeline"] if l["event_type"] == "SMS_DELIVERY_FAILED"]
        self.assertEqual(len(deliv_fail_logs), 1)
        self.assertIn("30044", deliv_fail_logs[0]["description"])

    @patch("server.requests.post")
    def test_22_incident_hospital_lookup_5_to_10km_snapshot_and_logs(self, mock_post):
        token = self._get_pairing_token()
        now_iso = time.strftime("%Y-%m-%dT%H:%M:%S")
        self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 12.991234, "longitude": 80.233456, "accuracy_m": 12.0, "gps_timestamp": now_iso},
        )
        reg = self.client.post("/api/accidents/register", json={"accel_g": 3.4, "accel_ms2": 33.3})
        acc_id = reg.get_json()["accident_id"]

        # Move phone elsewhere after crash registration
        self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 13.082700, "longitude": 80.270700, "accuracy_m": 10.0, "gps_timestamp": now_iso},
        )

        # 5km empty -> 10km returns 6 hospitals -> sorted and capped at 5
        empty_resp = MagicMock()
        empty_resp.status_code = 200
        empty_resp.raise_for_status.return_value = None
        empty_resp.json.return_value = {"elements": []}

        ten_km_resp = MagicMock()
        ten_km_resp.status_code = 200
        ten_km_resp.raise_for_status.return_value = None
        ten_km_resp.json.return_value = {
            "elements": [
                {"lat": 13.0500, "lon": 80.2800, "tags": {"name": "Hospital 6 Far"}},
                {"lat": 13.0000, "lon": 80.2400, "tags": {"name": "Hospital 2 Near", "addr:street": "Sardar Patel Rd", "addr:city": "Chennai", "phone": "+91-44-12345678", "emergency": "yes"}},
                {"lat": 13.0200, "lon": 80.2500, "tags": {"name": "Hospital 4 Mid", "emergency": "no"}},
                {"lat": 12.9950, "lon": 80.2350, "tags": {"name": "Hospital 1 Nearest", "addr:full": "IIT Madras Campus Hospital", "contact:phone": "N/A"}},
                {"lat": 13.0100, "lon": 80.2450, "tags": {"name": "Hospital 3", "phone": "044-22223333"}},
                {"lat": 13.0350, "lon": 80.2650, "tags": {"name": "Hospital 5"}},
            ]
        }
        mock_post.side_effect = [empty_resp, ten_km_resp]

        res = self.client.get(f"/api/accidents/{acc_id}/hospitals")
        self.assertEqual(res.status_code, 200)
        call_kwargs = mock_post.call_args_list[0].kwargs
        self.assertEqual(call_kwargs["headers"]["User-Agent"], server.OVERPASS_USER_AGENT)
        self.assertEqual(call_kwargs["headers"]["Accept"], "application/json")
        self.assertEqual(call_kwargs["timeout"], 45)
        self.assertIn("[timeout:25];nwr[", call_kwargs["data"]["data"])
        self.assertIn("out center;", call_kwargs["data"]["data"])
        data = res.get_json()
        self.assertTrue(data["available"])
        self.assertEqual(data["query_location"]["radius_m"], 10000)
        self.assertAlmostEqual(data["query_location"]["latitude"], 12.991234, places=5)
        self.assertEqual(data["location_meta"]["location_source"], "MOBILE_GPS")
        self.assertEqual(len(data["hospitals"]), 5)
        self.assertEqual(data["hospitals"][0]["name"], "Hospital 1 Nearest")
        self.assertIsNone(data["hospitals"][0]["tel_href"])  # "N/A" must not produce a broken tel: link
        self.assertEqual(data["hospitals"][1]["name"], "Hospital 2 Near")
        self.assertEqual(data["hospitals"][1]["tel_href"], "tel:+914412345678")
        self.assertTrue(data["hospitals"][1]["emergency_available"])
        self.assertEqual(data["hospitals"][1]["address"], "Sardar Patel Rd, Chennai")
        self.assertIn("origin=12.991234,80.233456", data["hospitals"][1]["navigation_url"])
        self.assertFalse(data["hospitals"][3]["emergency_available"])

        detail = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]
        log_types = [l["event_type"] for l in detail["timeline"]]
        self.assertIn("HOSPITAL_LOOKUP_SUCCESS", log_types)

        # Force refresh when Overpass fails (after clearing cache? no, force refresh still falls back to stale cache,
        # so test failure logging on a fresh accident at different coords)
        self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": token},
            json={"latitude": 12.750000, "longitude": 80.150000, "accuracy_m": 10.0, "gps_timestamp": now_iso},
        )
        reg2 = self.client.post(
            "/api/accidents/register",
            json={"device_id": "ESP32-CAM-02", "accel_g": 3.8, "accel_ms2": 37.2},
        )
        acc2_id = reg2.get_json()["accident_id"]
        mock_post.side_effect = server.requests.RequestException("Overpass unreachable")
        res_fail = self.client.get(f"/api/accidents/{acc2_id}/hospitals")
        self.assertEqual(res_fail.status_code, 200)
        fail_data = res_fail.get_json()
        self.assertFalse(fail_data["available"])
        self.assertIn("google_maps_search_url", fail_data)

        detail2 = self.client.get(f"/api/accidents/{acc2_id}").get_json()["accident"]
        log_types2 = [l["event_type"] for l in detail2["timeline"]]
        self.assertIn("HOSPITAL_LOOKUP_FAILED", log_types2)
        self.mock_twilio.messages.create.assert_not_called()

    def test_23_android_call_auth_countdown_immediate_sos_claim_ack_and_dedup(self):
        # 1. Authentication required on all /api/mobile-calls/* endpoints
        self.assertEqual(self.client.get("/api/mobile-calls/config").status_code, 401)
        self.assertEqual(self.client.get("/api/mobile-calls/pending").status_code, 401)
        self.assertEqual(self.client.post("/api/mobile-calls/settings", json={"auto_call_enabled": True}).status_code, 401)
        self.assertEqual(self.client.post("/api/mobile-calls/CALL-FAKE/claim", json={}).status_code, 401)
        self.assertEqual(self.client.post("/api/mobile-calls/CALL-FAKE/ack", json={"status": "CALL_INITIATED"}).status_code, 401)

        token = self.client.get("/api/location/status").get_json()["pairing_token"]
        cfg_res = self.client.get("/api/mobile-calls/config", headers={"X-Pairing-Token": token})
        self.assertEqual(cfg_res.status_code, 200)
        cfg_data = cfg_res.get_json()
        self.assertTrue(cfg_data["auto_call_enabled"])
        self.assertTrue(cfg_data["contact_configured"])
        self.assertEqual(cfg_data["emergency_contact"], "+910000000000")

        # 2. Register hardware accident -> during 15s (2s in test) countdown, NO call_request exists yet
        reg = self.client.post(
            "/api/accidents/register",
            json={"device_id": "ESP32-CAM-01", "vehicle_id": "TN-01-GP-2027", "accel_g": 3.4, "accel_ms2": 33.3},
        )
        self.assertEqual(reg.status_code, 201)
        acc_id = reg.get_json()["accident_id"]

        pending_before = self.client.get("/api/mobile-calls/pending", headers={"X-Pairing-Token": token}).get_json()
        self.assertIsNone(pending_before["call_request"])

        # 3. Trigger Immediate SOS -> creates exactly ONE call_request
        sos = self.client.post(f"/api/accidents/{acc_id}/send-sos")
        self.assertEqual(sos.status_code, 200)
        acc_after_sos = sos.get_json()["accident"]
        self.assertEqual(acc_after_sos["call_status"], "PENDING")
        call_req_id = acc_after_sos["call_request_id"]
        self.assertTrue(call_req_id.startswith("CALL-"))

        # Verify persistent incident-level deduplication cannot insert another call request
        conn = database.get_db_connection(database.DB_FILE)
        try:
            res_second = server._create_call_request_for_accident(conn, acc_after_sos, "DUPLICATE_CHECK")
            self.assertEqual(res_second["call_request_id"], call_req_id)
            cnt = conn.execute("SELECT COUNT(*) FROM call_requests WHERE accident_id = ?", (acc_id,)).fetchone()[0]
            self.assertEqual(cnt, 1)
        finally:
            conn.close()

        # 4. Android polls -> receives pending call request
        pending = self.client.get("/api/mobile-calls/pending", headers={"X-Pairing-Token": token}).get_json()
        self.assertIsNotNone(pending["call_request"])
        self.assertEqual(pending["call_request"]["call_request_id"], call_req_id)

        # 5. Claim -> returns phone number cleanly; duplicate claim -> 409
        claim = self.client.post(f"/api/mobile-calls/{call_req_id}/claim", headers={"X-Pairing-Token": token}, json={})
        self.assertEqual(claim.status_code, 200)
        self.assertEqual(claim.get_json()["phone_number"], "+910000000000")
        claim2 = self.client.post(f"/api/mobile-calls/{call_req_id}/claim", headers={"X-Pairing-Token": token}, json={})
        self.assertEqual(claim2.status_code, 409)

        # 6. Ack -> CALL_INITIATED updates accident status cleanly; duplicate ack -> 409
        ack = self.client.post(
            f"/api/mobile-calls/{call_req_id}/ack",
            headers={"X-Pairing-Token": token},
            json={"status": "CALL_INITIATED"},
        )
        self.assertEqual(ack.status_code, 200)
        ack2 = self.client.post(
            f"/api/mobile-calls/{call_req_id}/ack",
            headers={"X-Pairing-Token": token},
            json={"status": "CALL_INITIATED"},
        )
        self.assertEqual(ack2.status_code, 409)

        detail = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]
        self.assertEqual(detail["call_status"], "CALL_INITIATED")
        self.assertNotIn("+910000000000", str(detail.get("call_recipient_masked")))
        log_types = [l["event_type"] for l in detail["timeline"]]
        self.assertIn("CALL_REQUEST_CREATED", log_types)
        self.assertIn("CALL_REQUEST_CLAIMED", log_types)
        self.assertIn("CALL_INITIATED", log_types)

    def test_24_android_call_cancelled_incident_and_twilio_failure_independence(self):
        token = self.client.get("/api/location/status").get_json()["pairing_token"]

        # 1. Cancelled incident MUST NOT create any call request
        reg1 = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-01", "accel_g": 3.1, "accel_ms2": 30.4})
        acc1 = reg1.get_json()["accident_id"]
        cancel_res = self.client.post(f"/api/accidents/{acc1}/cancel", json={"reason": "Rider ok"})
        self.assertEqual(cancel_res.status_code, 200)
        self.assertEqual(cancel_res.get_json()["accident"]["call_status"], "CANCELLED")
        time.sleep(2.3)
        self.assertIsNone(self.client.get("/api/mobile-calls/pending", headers={"X-Pairing-Token": token}).get_json()["call_request"])

        # 2. Twilio SMS failure MUST NOT prevent automatic call request after 15s (2s in test) expiration
        self.mock_twilio.messages.create.side_effect = RuntimeError("Simulated Twilio outage")
        reg2 = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-01", "accel_g": 4.2, "accel_ms2": 41.2})
        acc2 = reg2.get_json()["accident_id"]
        time.sleep(2.5)

        detail2 = self.client.get(f"/api/accidents/{acc2}").get_json()["accident"]
        self.assertEqual(detail2["sms_status"], "FAILED")
        self.assertEqual(detail2["call_status"], "PENDING")
        pending = self.client.get("/api/mobile-calls/pending", headers={"X-Pairing-Token": token}).get_json()
        self.assertIsNotNone(pending["call_request"])
        self.assertEqual(pending["call_request"]["accident_id"], acc2)

    def test_25_android_call_expiry_simulation_exclusion_and_historical_exclusion(self):
        token = self.client.get("/api/location/status").get_json()["pairing_token"]

        # 1. Historical pre-existing incident must NEVER be called on reconnect
        conn = database.get_db_connection(database.DB_FILE)
        try:
            conn.execute(
                """
                INSERT INTO accidents (timestamp, latitude, longitude, location_name, status, buzzer_status, sms_status, images_count, call_status)
                VALUES ('2026-01-01 08:00:00', '12.8707', '80.2221', 'Legacy Block', 'ACTIVE', 'LOCAL_PULSE_TRIGGERED', 'SENT', 5, 'UNKNOWN')
                """
            )
            conn.commit()
        finally:
            conn.close()
        self.assertIsNone(self.client.get("/api/mobile-calls/pending", headers={"X-Pairing-Token": token}).get_json()["call_request"])

        # 2. Simulated incident (even if ENABLE_SIMULATION_SMS=true & confirm_real_sms=true) NEVER triggers call
        prev_sim_sms = os.environ.get("ENABLE_SIMULATION_SMS")
        os.environ["ENABLE_SIMULATION_SMS"] = "true"
        try:
            sim = self.client.post("/api/simulate-accident", json={"confirm_real_sms": True})
            self.assertEqual(sim.status_code, 200)
            sim_id = sim.get_json()["accident_id"]
            self.client.post(f"/api/accidents/{sim_id}/send-sos")
            sim_detail = self.client.get(f"/api/accidents/{sim_id}").get_json()["accident"]
            self.assertEqual(sim_detail["call_status"], "SKIPPED_SIMULATION")
            self.assertIsNone(self.client.get("/api/mobile-calls/pending", headers={"X-Pairing-Token": token}).get_json()["call_request"])
        finally:
            if prev_sim_sms is not None:
                os.environ["ENABLE_SIMULATION_SMS"] = prev_sim_sms

        # 3. Call expiry transitions PENDING -> EXPIRED cleanly and blocks subsequent claims
        reg = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-01", "accel_g": 3.5, "accel_ms2": 34.3})
        acc_id = reg.get_json()["accident_id"]
        sos = self.client.post(f"/api/accidents/{acc_id}/send-sos")
        call_req_id = sos.get_json()["accident"]["call_request_id"]

        conn = database.get_db_connection(database.DB_FILE)
        try:
            conn.execute(
                "UPDATE call_requests SET expires_at = '2020-01-01 00:00:00' WHERE call_request_id = ?",
                (call_req_id,),
            )
            conn.commit()
        finally:
            conn.close()

        pending_after_exp = self.client.get("/api/mobile-calls/pending", headers={"X-Pairing-Token": token}).get_json()
        self.assertIsNone(pending_after_exp["call_request"])
        claim_exp = self.client.post(f"/api/mobile-calls/{call_req_id}/claim", headers={"X-Pairing-Token": token}, json={})
        self.assertEqual(claim_exp.status_code, 409)
        detail = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]
        self.assertEqual(detail["call_status"], "EXPIRED")

    def test_26_android_call_disable_setting_and_invalid_ack_rejection(self):
        token = self.client.get("/api/location/status").get_json()["pairing_token"]

        # Disable auto-calling via authenticated Android Companion settings endpoint
        set_res = self.client.post(
            "/api/mobile-calls/settings",
            headers={"X-Pairing-Token": token},
            json={"auto_call_enabled": False, "call_permission": "denied", "sim_ready": True},
        )
        self.assertEqual(set_res.status_code, 200)
        self.assertFalse(set_res.get_json()["auto_call_enabled"])

        reg = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-01", "accel_g": 3.7, "accel_ms2": 36.2})
        acc_id = reg.get_json()["accident_id"]
        sos = self.client.post(f"/api/accidents/{acc_id}/send-sos")
        self.assertEqual(sos.status_code, 200)
        self.assertEqual(sos.get_json()["accident"]["call_status"], "DISABLED")
        self.assertIsNone(self.client.get("/api/mobile-calls/pending", headers={"X-Pairing-Token": token}).get_json()["call_request"])

        # Re-enable and backdate first accident timestamp so dedup guard allows second incident immediately
        conn = database.get_db_connection(database.DB_FILE)
        try:
            conn.execute("UPDATE accidents SET timestamp = '2026-01-01 00:00:00' WHERE id = ?", (acc_id,))
            conn.commit()
        finally:
            conn.close()

        self.client.post(
            "/api/mobile-calls/settings",
            headers={"X-Pairing-Token": token},
            json={"auto_call_enabled": True, "call_permission": "granted", "sim_ready": True},
        )
        reg2 = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-01", "accel_g": 3.9, "accel_ms2": 38.2})
        self.assertEqual(reg2.status_code, 201)
        acc2 = reg2.get_json()["accident_id"]
        call_req_id = self.client.post(f"/api/accidents/{acc2}/send-sos").get_json()["accident"]["call_request_id"]
        self.assertEqual(
            self.client.post(f"/api/mobile-calls/{call_req_id}/claim", headers={"X-Pairing-Token": token}, json={}).status_code,
            200,
        )
        bad_ack = self.client.post(
            f"/api/mobile-calls/{call_req_id}/ack",
            headers={"X-Pairing-Token": token},
            json={"status": "COMPLETED"},
        )
        self.assertEqual(bad_ack.status_code, 400)

        # Record FAILED cleanly (e.g. background restriction)
        fail_ack = self.client.post(
            f"/api/mobile-calls/{call_req_id}/ack",
            headers={"X-Pairing-Token": token},
            json={"status": "FAILED", "reason": "SIM unavailable in Android Companion."},
        )
        self.assertEqual(fail_ack.status_code, 200)
        detail2 = self.client.get(f"/api/accidents/{acc2}").get_json()["accident"]
        self.assertEqual(detail2["call_status"], "FAILED")
        self.assertIn("SIM unavailable", detail2["call_error"])

    def test_27_restricted_companion_gateway_allows_mobile_calls_and_blocks_admin(self):
        gw_client = companion_gateway.gateway_app.test_client()

        # CORS OPTIONS preflight works on companion endpoints
        opt_res = gw_client.open("/api/mobile-calls/pending", method="OPTIONS")
        self.assertEqual(opt_res.status_code, 204)
        self.assertIn("X-Pairing-Token", opt_res.headers.get("Access-Control-Allow-Headers", ""))

        # Sensitive admin routes stay strictly 403 Forbidden; Scope B endpoints reject unauthenticated access (401)
        for blocked in ("/api/images", "/upload", "/api/location/status", "/api/simulate-accident", "/api/auth/setup"):
            res = gw_client.get(blocked)
            self.assertEqual(res.status_code, 403, f"Expected 403 for {blocked}")
        for unauth in ("/api/accidents", "/api/stats", "/api/logs", "/api/device/status"):
            res = gw_client.get(unauth)
            self.assertEqual(res.status_code, 401, f"Expected 401 for {unauth}")

        # Proxy forwards allowed mobile-calls routes cleanly to Flask backend
        token = self.client.get("/api/location/status").get_json()["pairing_token"]
        mock_backend_resp = MagicMock()
        mock_backend_resp.status_code = 200
        mock_backend_resp.content = b'{"success":true,"call_request":null}'
        mock_backend_resp.headers = {"Content-Type": "application/json"}
        with patch("companion_gateway.requests.request", return_value=mock_backend_resp) as mock_req:
            gw_pending = gw_client.get("/api/mobile-calls/pending", headers={"X-Pairing-Token": token})
            self.assertEqual(gw_pending.status_code, 200)
            self.assertEqual(gw_pending.headers.get("Access-Control-Allow-Origin"), "*")
            mock_req.assert_called_once()

            gw_claim = gw_client.post("/api/mobile-calls/CALL-GPI-20261219-0001/claim", headers={"X-Pairing-Token": token}, json={})
            self.assertEqual(gw_claim.status_code, 200)
            gw_ack = gw_client.post("/api/mobile-calls/CALL-GPI-20261219-0001/ack", headers={"X-Pairing-Token": token}, json={"status": "CALL_INITIATED"})
            self.assertEqual(gw_ack.status_code, 200)

    def test_28_isolated_call_workflow_test_skips_sms_preserves_normal_sms(self):
        token = self.client.get("/api/location/status").get_json()["pairing_token"]

        # 1. Disabled by default (403) so normal operation never skips SMS
        self.assertEqual(
            self.client.post("/api/test/call-workflow", json={"confirm_call_test": True}).status_code,
            403,
        )

        # 2. Explicitly enabled via ENABLE_CALL_WORKFLOW_TEST=true + confirm_call_test=true
        os.environ["ENABLE_CALL_WORKFLOW_TEST"] = "true"
        try:
            self.assertEqual(self.client.post("/api/test/call-workflow", json={}).status_code, 400)

            start_res = self.client.post("/api/test/call-workflow", json={"confirm_call_test": True})
            self.assertEqual(start_res.status_code, 201)
            test_acc_id = start_res.get_json()["accident_id"]

            # Wait for countdown -> must skip Twilio SMS but create Android SIM call request
            time.sleep(2.4)
            self.mock_twilio.messages.create.assert_not_called()

            detail = self.client.get(f"/api/accidents/{test_acc_id}").get_json()["accident"]
            self.assertEqual(detail["sms_status"], "SKIPPED_TEST_MODE")
            self.assertEqual(detail["call_status"], "PENDING")
            call_req_id = detail["call_request_id"]
            self.assertTrue(call_req_id.startswith("CALL-"))

            # Android companion picks up, claims, and acknowledges CALL_INITIATED
            pending = self.client.get("/api/mobile-calls/pending", headers={"X-Pairing-Token": token}).get_json()
            self.assertIsNotNone(pending["call_request"])
            self.assertEqual(pending["call_request"]["call_request_id"], call_req_id)
            self.assertEqual(
                self.client.post(f"/api/mobile-calls/{call_req_id}/claim", headers={"X-Pairing-Token": token}, json={}).status_code,
                200,
            )
            self.assertEqual(
                self.client.post(
                    f"/api/mobile-calls/{call_req_id}/ack",
                    headers={"X-Pairing-Token": token},
                    json={"status": "CALL_INITIATED"},
                ).status_code,
                200,
            )

            # 3. Normal accident registration immediately afterwards MUST still send Twilio SMS!
            reg_normal = self.client.post(
                "/api/accidents/register",
                json={"device_id": "ESP32-CAM-02", "accel_g": 4.1, "accel_ms2": 40.2},
            )
            normal_id = reg_normal.get_json()["accident_id"]
            self.client.post(f"/api/accidents/{normal_id}/send-sos")
            self.mock_twilio.messages.create.assert_called_once()

            # 4. Explicit CLI flag mode (--skip-sms-for-call-test) suppresses Twilio for hardware endpoint too
            self.mock_twilio.messages.create.reset_mock()
            server.app.config["SKIP_SMS_FOR_CALL_TEST"] = True
            conn_bd = database.get_db_connection(database.DB_FILE)
            try:
                conn_bd.execute("UPDATE accidents SET timestamp = '2026-01-01 00:00:00' WHERE id = ?", (test_acc_id,))
                conn_bd.commit()
            finally:
                conn_bd.close()
            reg_cli = self.client.post(
                "/api/accidents/register",
                json={"device_id": "ESP32-CAM-01", "accel_g": 3.8, "accel_ms2": 37.3},
            )
            self.assertEqual(reg_cli.status_code, 201)
            cli_id = reg_cli.get_json()["accident_id"]
            self.client.post(f"/api/accidents/{cli_id}/send-sos")
            self.mock_twilio.messages.create.assert_not_called()
            cli_detail = self.client.get(f"/api/accidents/{cli_id}").get_json()["accident"]
            self.assertEqual(cli_detail["sms_status"], "SKIPPED_TEST_MODE")
            self.assertEqual(cli_detail["call_status"], "PENDING")
        finally:
            os.environ.pop("ENABLE_CALL_WORKFLOW_TEST", None)
            server.app.config["SKIP_SMS_FOR_CALL_TEST"] = False

    def test_29_shared_incident_token_lifecycle_and_scoping(self):
        import companion_gateway

        os.environ.pop("PUBLIC_BASE_URL", None)
        try:
            # 1. Invalid HTTP public URL must be rejected
            bad_url = self.client.post(
                "/api/location/public-url",
                json={"public_base_url": "http://insecure.example.com"},
            )
            self.assertEqual(bad_url.status_code, 400)

            # 2. Save valid HTTPS tunnel base URL (trailing slash stripped)
            good_url = self.client.post(
                "/api/location/public-url",
                json={"public_base_url": "https://demo-tunnel.trycloudflare.com/"},
            )
            self.assertEqual(good_url.status_code, 200)
            self.assertEqual(good_url.get_json()["public_base_url"], "https://demo-tunnel.trycloudflare.com")
            self.assertTrue(good_url.get_json()["configured"])

            # 3. Submit fresh Mobile GPS for ESP32-CAM-01, then register Accident 1 + image, Accident 2 + image
            pairing_tok = self._get_pairing_token()
            now_iso = time.strftime("%Y-%m-%dT%H:%M:%S")
            self.client.post(
                "/api/mobile-location",
                headers={"X-Pairing-Token": pairing_tok},
                json={"latitude": 13.0798, "longitude": 80.2317, "accuracy_m": 10.0, "gps_timestamp": now_iso},
            )
            r1 = self.client.post(
                "/api/accidents/register",
                json={"device_id": "ESP32-CAM-01", "accel_g": 4.25, "accel_ms2": 41.7, "gyro_dps": 180.0, "tilt_deg": 64.0},
            )
            self.assertEqual(r1.status_code, 201)
            acc1_id = r1.get_json()["accident_id"]
            inc1_id = r1.get_json()["incident_id"]
            up1 = self.client.post(f"/upload?incident_id={inc1_id}", data=SAMPLE_JPEG, content_type="image/jpeg")
            self.assertEqual(up1.status_code, 200)

            r2 = self.client.post(
                "/api/accidents/register",
                json={"device_id": "ESP32-CAM-02", "accel_g": 3.90, "accel_ms2": 38.2},
            )
            self.assertEqual(r2.status_code, 201)
            acc2_id = r2.get_json()["accident_id"]
            inc2_id = r2.get_json()["incident_id"]
            up2 = self.client.post(f"/upload?incident_id={inc2_id}", data=SAMPLE_JPEG, content_type="image/jpeg")
            self.assertEqual(up2.status_code, 200)

            # Cancel acc2 later after checking its image ID
            imgs_acc1 = self.client.get(f"/api/accidents/{acc1_id}").get_json()["accident"]["images"]
            imgs_acc2 = self.client.get(f"/api/accidents/{acc2_id}").get_json()["accident"]["images"]
            self.assertEqual(len(imgs_acc1), 1)
            self.assertEqual(len(imgs_acc2), 1)
            img1_id = imgs_acc1[0]["id"]
            img2_id = imgs_acc2[0]["id"]

            # 4. Trigger immediate SOS on acc1 -> issues token & appends non-truncated Incident link inside 3-segment GSM-7 budget
            sos_res = self.client.post(f"/api/accidents/{acc1_id}/send-sos")
            self.assertEqual(sos_res.status_code, 200)
            self.mock_twilio.messages.create.assert_called_once()
            sms_body = self.mock_twilio.messages.create.call_args.kwargs["body"]
            self.assertIn("https://maps.google.com/?q=", sms_body)
            self.assertIn("https://demo-tunnel.trycloudflare.com/i/", sms_body)

            seg_info = server._estimate_sms_segments(sms_body, include_trial_prefix=True)
            self.assertTrue(seg_info["is_gsm7"])
            self.assertLessEqual(seg_info["estimated_segments"], 3)

            token = sms_body.split("https://demo-tunnel.trycloudflare.com/i/", 1)[1].splitlines()[0].strip()
            self.assertRegex(token, r"^[A-Za-z0-9_-]{16,64}$")

            # Verify raw token is NOT stored in SQLite (only SHA-256 hash)
            conn = database.get_db_connection(database.DB_FILE)
            try:
                tok_rows = conn.execute(
                    "SELECT * FROM incident_access_tokens WHERE accident_id = ?", (acc1_id,)
                ).fetchall()
                self.assertEqual(len(tok_rows), 1)
                self.assertNotEqual(tok_rows[0]["token_hash"], token)
                self.assertEqual(len(tok_rows[0]["token_hash"]), 64)
            finally:
                conn.close()

            # 5. Valid scoped incident GET succeeds with strict no-store & no-referrer headers
            shared_res = self.client.get(f"/api/shared-incidents/{token}")
            self.assertEqual(shared_res.status_code, 200)
            self.assertIn("no-store", shared_res.headers.get("Cache-Control", ""))
            self.assertEqual(shared_res.headers.get("Referrer-Policy"), "no-referrer")
            self.assertEqual(shared_res.headers.get("X-Content-Type-Options"), "nosniff")
            self.assertEqual(shared_res.headers.get("X-Frame-Options"), "DENY")

            shared_inc = shared_res.get_json()["incident"]
            self.assertEqual(shared_inc["incident_id"], inc1_id)
            self.assertTrue(shared_inc["read_only"])
            self.assertEqual(len(shared_inc["images"]), 1)
            self.assertEqual(shared_inc["images"][0]["url"], f"/api/shared-incidents/{token}/images/{img1_id}")
            self.assertNotIn("pairing_token", shared_res.get_data(as_text=True))

            # 6. Own image succeeds; cross-incident image returns 404; invalid token returns 404
            own_img = self.client.get(f"/api/shared-incidents/{token}/images/{img1_id}")
            try:
                self.assertEqual(own_img.status_code, 200)
                self.assertEqual(own_img.mimetype, "image/jpeg")
            finally:
                own_img.close()

            cross_img = self.client.get(f"/api/shared-incidents/{token}/images/{img2_id}")
            self.assertEqual(cross_img.status_code, 404)

            bad_tok = self.client.get("/api/shared-incidents/invalid_token_value_123456")
            self.assertEqual(bad_tok.status_code, 404)

            # 7. Revoke tokens -> immediate 403 on both detail and image endpoints
            rev_res = self.client.post(f"/api/accidents/{acc1_id}/revoke-share-tokens")
            self.assertEqual(rev_res.status_code, 200)
            self.assertEqual(rev_res.get_json()["revoked_count"], 1)
            self.assertEqual(self.client.get(f"/api/shared-incidents/{token}").status_code, 403)
            self.assertEqual(self.client.get(f"/api/shared-incidents/{token}/images/{img1_id}").status_code, 403)

            # 8. Expired token returns 410 Gone
            conn = database.get_db_connection(database.DB_FILE)
            try:
                acc1_dict = dict(conn.execute("SELECT * FROM accidents WHERE id = ?", (acc1_id,)).fetchone())
                raw_tok2, _ = server._create_incident_access_token(conn, acc1_dict, expiry_hours=-1)
                conn.commit()
            finally:
                conn.close()
            exp_res = self.client.get(f"/api/shared-incidents/{raw_tok2}")
            self.assertEqual(exp_res.status_code, 410)

            self.client.post(f"/api/accidents/{acc2_id}/cancel", json={"reason": "test cleanup"})
            companion_gateway._rate_limit_buckets.clear()
        finally:
            os.environ.pop("PUBLIC_BASE_URL", None)

    def test_30_cancelled_accident_no_token_and_untrusted_host_ignored(self):
        os.environ.pop("PUBLIC_BASE_URL", None)

        # 1. Cancelled accident never generates an incident access token
        r_cancel = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-01", "accel_g": 3.5})
        cancel_id = r_cancel.get_json()["accident_id"]
        self.client.post(f"/api/accidents/{cancel_id}/cancel", json={"reason": "False alarm"})

        conn = database.get_db_connection(database.DB_FILE)
        try:
            cnt = conn.execute(
                "SELECT COUNT(*) FROM incident_access_tokens WHERE accident_id = ?", (cancel_id,)
            ).fetchone()[0]
            self.assertEqual(cnt, 0)
        finally:
            conn.close()

        # 2. Without trusted PUBLIC_BASE_URL, spoofed Host / X-Forwarded-Host headers are ignored during SOS
        r_sos = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-02", "accel_g": 4.4})
        acc_id = r_sos.get_json()["accident_id"]
        self.client.post(
            f"/api/accidents/{acc_id}/send-sos",
            headers={"Host": "evil.attacker.example", "X-Forwarded-Host": "evil.attacker.example"},
        )
        self.mock_twilio.messages.create.assert_called_once()
        sms_body = self.mock_twilio.messages.create.call_args.kwargs["body"]
        self.assertNotIn("evil.attacker.example", sms_body)
        self.assertIn("Location: Unavailable", sms_body)
        self.assertNotIn(server.LATITUDE, sms_body)
        seg_info = server._estimate_sms_segments(sms_body, include_trial_prefix=True)
        self.assertLessEqual(seg_info["estimated_segments"], 3)

    def test_31_restricted_gateway_scope_a_isolation_rate_limit_and_headers(self):
        import companion_gateway

        os.environ.pop("PUBLIC_BASE_URL", None)
        companion_gateway._rate_limit_buckets.clear()
        gw_client = companion_gateway.gateway_app.test_client()

        # Create valid accident + token
        r1 = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-01", "accel_g": 3.9})
        acc_id = r1.get_json()["accident_id"]
        conn = database.get_db_connection(database.DB_FILE)
        try:
            acc_dict = dict(conn.execute("SELECT * FROM accidents WHERE id = ?", (acc_id,)).fetchone())
            raw_tok, _ = server._create_incident_access_token(conn, acc_dict)
            conn.commit()
        finally:
            conn.close()

        # 1. Gateway health works; root with token redirects to /location-companion; admin routes return 403; unauthenticated Scope B returns 401
        self.assertEqual(gw_client.get("/api/gateway/health").status_code, 200)
        root_tok_res = gw_client.get("/?token=demo")
        self.assertEqual(root_tok_res.status_code, 302)
        self.assertIn("/location-companion", root_tok_res.headers.get("Location", ""))
        for blocked_path in (
            "/api/hospitals",
            "/api/images",
            "/api/location/status",
            "/api/location/public-url",
            "/api/simulate-accident",
            "/api/auth/setup",
            f"/api/accidents/{acc_id}/revoke-share-tokens",
            f"/api/accidents/{acc_id}/share-link",
            "/api/test/incident-share-link",
            "/upload",
            "/admin-only",
        ):
            res_blk = gw_client.get(blocked_path)
            self.assertEqual(res_blk.status_code, 403, f"Expected 403 for {blocked_path}, got {res_blk.status_code}")
        for unauth_path in ("/api/accidents", "/api/logs", "/api/stats", "/images/fake.jpg"):
            res_unauth = gw_client.get(unauth_path)
            self.assertEqual(res_unauth.status_code, 401, f"Expected 401 for {unauth_path}, got {res_unauth.status_code}")

        # 2. HTTP method restrictions (POST/PUT/DELETE rejected with 405 + no-store headers)
        for path in (
            f"/i/{raw_tok}",
            f"/api/shared-incidents/{raw_tok}",
            f"/api/shared-incidents/{raw_tok}/hospitals",
            f"/api/shared-incidents/{raw_tok}/images/1",
        ):
            res_post = gw_client.post(path, json={"hack": True})
            self.assertEqual(res_post.status_code, 405, f"Expected 405 for POST {path}")
            self.assertIn("no-store", res_post.headers.get("Cache-Control", ""))
            self.assertEqual(res_post.headers.get("Referrer-Policy"), "no-referrer")

        # 3. Malformed token rejected with 404
        self.assertEqual(gw_client.get("/i/short").status_code, 404)
        self.assertEqual(gw_client.get("/api/shared-incidents/short").status_code, 404)

        # 4. Proxy /api/shared-incidents/<token> and graceful hospital failure via gateway
        class _FakeUpstreamResp:
            def __init__(self, flask_res):
                self.content = flask_res.get_data()
                self.status_code = flask_res.status_code
                self.headers = {"Content-Type": flask_res.headers.get("Content-Type", "application/json")}

        def _forward_to_backend(url, params=None, headers=None, timeout=10):
            from urllib.parse import urlparse
            parsed = urlparse(url)
            qs = "&".join(f"{k}={v}" for k, v in (params or {}).items())
            full_path = f"{parsed.path}?{qs}" if qs else parsed.path
            return _FakeUpstreamResp(self.client.get(full_path, headers=headers or {}))

        with patch("companion_gateway.requests.get", side_effect=_forward_to_backend), patch(
            "server.requests.post", side_effect=requests.exceptions.Timeout("Overpass timeout")
        ):
            proxied_inc = gw_client.get(f"/api/shared-incidents/{raw_tok}")
            self.assertEqual(proxied_inc.status_code, 200)
            self.assertIn("no-store", proxied_inc.headers.get("Cache-Control", ""))
            self.assertEqual(proxied_inc.headers.get("Referrer-Policy"), "no-referrer")
            self.assertTrue(proxied_inc.get_json()["incident"]["read_only"])

            proxied_hosp = gw_client.get(f"/api/shared-incidents/{raw_tok}/hospitals?refresh=1")
            self.assertEqual(proxied_hosp.status_code, 200)
            hosp_json = proxied_hosp.get_json()
            self.assertFalse(hosp_json["available"])
            self.assertIn("google_maps_search_url", hosp_json)

        # 5. Rate limiting triggers HTTP 429 when bucket exceeds threshold
        companion_gateway._rate_limit_buckets.clear()
        with patch.object(companion_gateway, "_get_shared_rate_limit_per_min", return_value=2):
            with patch("companion_gateway.requests.get", side_effect=_forward_to_backend):
                self.assertEqual(gw_client.get(f"/api/shared-incidents/{raw_tok}").status_code, 200)
                self.assertEqual(gw_client.get(f"/api/shared-incidents/{raw_tok}").status_code, 200)
                limited = gw_client.get(f"/api/shared-incidents/{raw_tok}")
                self.assertEqual(limited.status_code, 429)
                self.assertEqual(limited.headers.get("Retry-After"), "60")
        companion_gateway._rate_limit_buckets.clear()
        self.client.post(f"/api/accidents/{acc_id}/cancel", json={"reason": "test cleanup"})

    def test_32_credit_free_test_share_link_gating_and_log_redaction(self):
        import companion_gateway
        import logging

        os.environ.pop("ENABLE_SHARE_LINK_TEST", None)
        os.environ.pop("PUBLIC_BASE_URL", None)
        try:
            # 1. Blocked by default when disabled
            disabled_res = self.client.post("/api/test/incident-share-link", json={"confirm_test_link": True})
            self.assertEqual(disabled_res.status_code, 403)

            # 2. When enabled, forwarded proxy requests are still rejected (local-only)
            os.environ["ENABLE_SHARE_LINK_TEST"] = "true"
            self.client.post(
                "/api/location/public-url",
                json={"public_base_url": "https://safe-preview.trycloudflare.com"},
            )
            fwd_blocked = self.client.post(
                "/api/test/incident-share-link",
                json={"confirm_test_link": True},
                headers={"X-Forwarded-For": "203.0.113.9"},
            )
            self.assertEqual(fwd_blocked.status_code, 403)

            # 3. With active Mobile GPS, test-share-link captures live GPS + SKIPPED_TEST_MODE call_status WITHOUT SMS or SIM call
            pairing_tok = self._get_pairing_token()
            now_iso = time.strftime("%Y-%m-%dT%H:%M:%S")
            self.client.post(
                "/api/mobile-location",
                headers={"X-Pairing-Token": pairing_tok},
                json={"latitude": 13.0798022, "longitude": 80.2317722, "accuracy_m": 9.1, "gps_timestamp": now_iso},
            )
            res = self.client.post("/api/test/incident-share-link", json={"confirm_test_link": True})
            self.assertEqual(res.status_code, 201)
            body = res.get_json()
            self.assertTrue(body["success"])
            self.assertTrue(body["share_url"].startswith("https://safe-preview.trycloudflare.com/i/"))
            self.assertIn("https://maps.google.com/?q=13.0798022,80.2317722", body["sms_preview"])
            self.assertLessEqual(body["sms_metrics"]["estimated_segments"], 3)
            self.mock_twilio.messages.create.assert_not_called()

            conn = database.get_db_connection(database.DB_FILE)
            try:
                call_cnt = conn.execute("SELECT COUNT(*) FROM call_requests").fetchone()[0]
                self.assertEqual(call_cnt, 0)
            finally:
                conn.close()

            tok = body["share_path"].split("/i/", 1)[1]
            shared_res = self.client.get(f"/api/shared-incidents/{tok}")
            self.assertEqual(shared_res.status_code, 200)
            shared_inc = shared_res.get_json()["incident"]
            self.assertEqual(shared_inc["location_source"], "MOBILE_GPS")
            self.assertEqual(shared_inc["latitude"], "13.0798022")
            self.assertEqual(shared_inc["call_status"], "SKIPPED_TEST_MODE")
            self.assertIn("skipped", shared_inc["call_status_note"].lower())

            # 4. Log filters redact shared tokens in both server.py and companion_gateway.py
            for filt in (server._TokenRedactingLogFilter(), companion_gateway._GatewayTokenRedactingFilter()):
                rec = logging.LogRecord("werkzeug", logging.INFO, "", 0, f"GET /api/shared-incidents/{tok} HTTP/1.1", None, None)
                filt.filter(rec)
                self.assertNotIn(tok, rec.msg)
                self.assertIn("<REDACTED>", rec.msg)
        finally:
            os.environ.pop("ENABLE_SHARE_LINK_TEST", None)
            os.environ.pop("PUBLIC_BASE_URL", None)

    def test_33_operator_secure_link_for_existing_accident_and_image_isolation(self):
        os.environ.pop("PUBLIC_BASE_URL", None)
        try:
            self.client.post(
                "/api/location/public-url",
                json={"public_base_url": "https://existing-link.trycloudflare.com"},
            )
            pairing_tok = self._get_pairing_token()
            now_iso = time.strftime("%Y-%m-%dT%H:%M:%S")
            self.client.post(
                "/api/mobile-location",
                headers={"X-Pairing-Token": pairing_tok},
                json={"latitude": 13.012345, "longitude": 80.245678, "accuracy_m": 8.0, "gps_timestamp": now_iso},
            )

            # Register Accident A + 2 images, Accident B + 1 image
            ra = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-01", "accel_g": 3.7})
            acc_a = ra.get_json()["accident_id"]
            inc_a = ra.get_json()["incident_id"]
            for _ in range(2):
                self.client.post(f"/upload?incident_id={inc_a}", data=SAMPLE_JPEG, content_type="image/jpeg")

            rb = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-02", "accel_g": 4.2})
            acc_b = rb.get_json()["accident_id"]
            inc_b = rb.get_json()["incident_id"]
            self.client.post(f"/upload?incident_id={inc_b}", data=SAMPLE_JPEG, content_type="image/jpeg")

            imgs_b = self.client.get(f"/api/accidents/{acc_b}").get_json()["accident"]["images"]
            img_b_id = imgs_b[0]["id"]

            # Generate secure link for existing Accident A WITHOUT creating a duplicate accident row
            pre_count = len(self.client.get("/api/accidents").get_json()["accidents"])
            link_res = self.client.post(f"/api/accidents/{acc_a}/share-link", json={})
            self.assertEqual(link_res.status_code, 201)
            post_count = len(self.client.get("/api/accidents").get_json()["accidents"])
            self.assertEqual(post_count, pre_count)

            link_json = link_res.get_json()
            self.assertTrue(link_json["share_url"].startswith("https://existing-link.trycloudflare.com/i/"))
            tok = link_json["share_path"].split("/i/", 1)[1]

            # Scoped payload includes Accident A's 2 images & Mobile GPS snapshot, rejects Accident B's image
            shared_inc = self.client.get(f"/api/shared-incidents/{tok}").get_json()["incident"]
            self.assertEqual(shared_inc["incident_id"], inc_a)
            self.assertEqual(shared_inc["images_count"], 2)
            self.assertEqual(shared_inc["location_source"], "MOBILE_GPS")
            self.assertEqual(self.client.get(f"/api/shared-incidents/{tok}/images/{img_b_id}").status_code, 404)

            # Reject CF-forwarded operator share-link requests (gateway defense-in-depth)
            cf_blk = self.client.post(
                f"/api/accidents/{acc_a}/share-link",
                headers={"CF-Connecting-IP": "1.2.3.4"},
                json={},
            )
            self.assertEqual(cf_blk.status_code, 403)

            # Cancel Accident B and confirm share-link creation is blocked (409)
            self.client.post(f"/api/accidents/{acc_a}/cancel", json={"reason": "cleanup"})
            self.client.post(f"/api/accidents/{acc_b}/cancel", json={"reason": "cancelled"})
            self.assertEqual(self.client.post(f"/api/accidents/{acc_b}/share-link", json={}).status_code, 409)
        finally:
            os.environ.pop("PUBLIC_BASE_URL", None)

    def test_34_hardware_evidence_test_mode_and_normal_mode_preservation(self):
        try:
            pairing_tok = self._get_pairing_token()
            now_iso = time.strftime("%Y-%m-%dT%H:%M:%S")
            self.client.post(
                "/api/mobile-location",
                headers={"X-Pairing-Token": pairing_tok},
                json={"latitude": 13.0798022, "longitude": 80.2317722, "accuracy_m": 11.4, "gps_timestamp": now_iso},
            )

            # 1. Enable explicit hardware evidence test mode
            server.app.config["HARDWARE_EVIDENCE_TEST"] = True
            self.assertTrue(self.client.get("/api/stats").get_json()["hardware_evidence_test_mode"])

            reg = self.client.post(
                "/api/accidents/register",
                json={
                    "device_id": "ESP32-CAM-01",
                    "vehicle_id": "TN-01-GP-2027",
                    "accel_g": 4.15,
                    "accel_ms2": 40.7,
                    "gyro_dps": 215.0,
                    "tilt_deg": 66.0,
                    "impact_delta_g": 3.15,
                    "trigger_reason": "PHYSICAL_SHAKE_TEST",
                },
            )
            self.assertEqual(reg.status_code, 201)
            acc_id = reg.get_json()["accident_id"]
            inc_id = reg.get_json()["incident_id"]

            # Upload 5 hardware images during 15s cancellation window
            for _ in range(5):
                up = self.client.post(f"/upload?incident_id={inc_id}", data=SAMPLE_JPEG, content_type="image/jpeg")
                self.assertEqual(up.status_code, 200)

            # Confirm cancellation window is active (PENDING) before expiry
            pre_detail = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]
            self.assertEqual(pre_detail["sms_status"], "PENDING")
            self.assertEqual(pre_detail["images_count"], 5)

            # Trigger expiry/SOS -> skips SMS AND skips SIM call, preserves evidence/GPS/share token
            sos = self.client.post(f"/api/accidents/{acc_id}/send-sos")
            self.assertEqual(sos.status_code, 200)
            self.mock_twilio.messages.create.assert_not_called()

            post_detail = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]
            self.assertEqual(post_detail["sms_status"], "SKIPPED_TEST_MODE")
            self.assertEqual(post_detail["call_status"], "SKIPPED_TEST_MODE")
            self.assertEqual(post_detail["location_source"], "MOBILE_GPS")
            self.assertAlmostEqual(float(post_detail["latitude"]), 13.0798022, places=5)
            self.assertEqual(post_detail["images_count"], 5)

            conn = database.get_db_connection(database.DB_FILE)
            try:
                self.assertEqual(conn.execute("SELECT COUNT(*) FROM call_requests").fetchone()[0], 0)
                tok_rows = conn.execute(
                    "SELECT * FROM incident_access_tokens WHERE accident_id = ? AND token_purpose = 'HARDWARE_EVIDENCE_TEST'",
                    (acc_id,),
                ).fetchall()
                self.assertEqual(len(tok_rows), 1)
            finally:
                conn.close()

            # Operator can retrieve a share link directly for this captured hardware test accident
            op_link = self.client.post(f"/api/accidents/{acc_id}/share-link", json={}).get_json()
            shared_tok = op_link["share_path"].split("/i/", 1)[1]
            shared_inc = self.client.get(f"/api/shared-incidents/{shared_tok}").get_json()["incident"]
            self.assertEqual(shared_inc["images_count"], 5)
            self.assertEqual(shared_inc["call_status"], "SKIPPED_TEST_MODE")
            self.assertEqual(shared_inc["location_source"], "MOBILE_GPS")

            # 2. Disable hardware evidence test mode -> normal emergency SMS + SIM calling MUST work normally!
            server.app.config["HARDWARE_EVIDENCE_TEST"] = False
            self.mock_twilio.messages.create.reset_mock()
            reg_normal = self.client.post(
                "/api/accidents/register",
                json={"device_id": "ESP32-CAM-02", "accel_g": 4.5, "accel_ms2": 44.1},
            )
            normal_id = reg_normal.get_json()["accident_id"]
            self.client.post(f"/api/accidents/{normal_id}/send-sos")
            self.mock_twilio.messages.create.assert_called_once()
            normal_detail = self.client.get(f"/api/accidents/{normal_id}").get_json()["accident"]
            self.assertEqual(normal_detail["sms_status"], "SUBMITTED")
            self.assertEqual(normal_detail["call_status"], "PENDING")
        finally:
            server.app.config["HARDWARE_EVIDENCE_TEST"] = False
            os.environ.pop("ENABLE_HARDWARE_EVIDENCE_TEST", None)

    def test_35_scope_b_account_setup_scrypt_hashing_and_login_rate_limiting(self):
        import logging

        # 1. Weak password / short password rejected cleanly
        weak = self.client.post("/api/auth/setup", json={"username": "rider01", "password": "short"})
        self.assertEqual(weak.status_code, 400)
        weak2 = self.client.post("/api/auth/setup", json={"username": "rider01", "password": "password123"})
        self.assertEqual(weak2.status_code, 400)

        # 2. Remote setup attempt is strictly forbidden (403)
        rem_setup = self.client.post(
            "/api/auth/setup",
            headers={"CF-Connecting-IP": "198.51.100.7"},
            json={"username": "rider01", "password": "StrongRider#2027!"},
        )
        self.assertEqual(rem_setup.status_code, 403)

        # 3. Initial local setup creates user with salted scrypt hash; repeat setup blocked (403)
        ok_setup = self.client.post(
            "/api/auth/setup",
            json={"username": "RiderOne", "password": "StrongRider#2027!"},
        )
        self.assertEqual(ok_setup.status_code, 201)
        self.assertEqual(ok_setup.get_json()["user"]["username"], "riderone")

        repeat_setup = self.client.post(
            "/api/auth/setup",
            json={"username": "attacker", "password": "AnotherStrong#2027!"},
        )
        self.assertEqual(repeat_setup.status_code, 403)

        conn = database.get_db_connection(database.DB_FILE)
        try:
            u_row = conn.execute("SELECT * FROM users WHERE username = 'riderone'").fetchone()
            self.assertIsNotNone(u_row)
            self.assertTrue(u_row["password_hash"].startswith("scrypt$"))
            self.assertNotIn("StrongRider#2027!", u_row["password_hash"])
            self.assertTrue(server._verify_password("StrongRider#2027!", u_row["password_hash"]))
            self.assertFalse(server._verify_password("WrongPassword#2027", u_row["password_hash"]))
        finally:
            conn.close()

        # 4. Wrong password & non-existent username return identical generic 401 message
        bad1 = self.client.post("/api/auth/login", json={"username": "riderone", "password": "WrongPassword#1"})
        bad2 = self.client.post("/api/auth/login", json={"username": "no_such_user", "password": "WrongPassword#1"})
        self.assertEqual(bad1.status_code, 401)
        self.assertEqual(bad2.status_code, 401)
        self.assertEqual(bad1.get_json()["error"], bad2.get_json()["error"])

        # 5. Repeated failed logins trigger account lockout / rate limit (429)
        for _ in range(4):
            self.client.post("/api/auth/login", json={"username": "riderone", "password": "WrongPassword#1"})
        locked = self.client.post("/api/auth/login", json={"username": "riderone", "password": "StrongRider#2027!"})
        self.assertEqual(locked.status_code, 429)
        self.assertIn("Retry-After", locked.headers)

        # Clear lockout cleanly and verify HTTPS login sets HttpOnly, SameSite=Lax, Secure cookie
        server._LOGIN_IP_FAILS.clear()
        conn = database.get_db_connection(database.DB_FILE)
        try:
            conn.execute("UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE username = 'riderone'")
            conn.commit()
        finally:
            conn.close()

        login_ok = self.client.post(
            "/api/auth/login",
            headers={"X-Forwarded-Proto": "https", "CF-Connecting-IP": "198.51.100.7"},
            json={"username": "riderone", "password": "StrongRider#2027!"},
        )
        self.assertEqual(login_ok.status_code, 200)
        set_cookie = login_ok.headers.get("Set-Cookie", "")
        self.assertIn("guardianpi_session=", set_cookie)
        self.assertIn("HttpOnly", set_cookie)
        self.assertIn("SameSite=Lax", set_cookie)
        self.assertIn("Secure", set_cookie)
        self.assertIn("no-store", login_ok.headers.get("Cache-Control", ""))

        # 6. Log filter scrubs session cookies / CSRF / password strings
        rec = logging.LogRecord(
            "werkzeug",
            logging.INFO,
            "",
            0,
            "Cookie guardianpi_session=secret_sess_123 csrf_token=tok999 password=mysecret",
            None,
            None,
        )
        server._TokenRedactingLogFilter().filter(rec)
        self.assertNotIn("secret_sess_123", rec.msg)
        self.assertNotIn("tok999", rec.msg)
        self.assertNotIn("mysecret", rec.msg)

    def test_36_scope_b_backend_auth_enforcement_csrf_logout_and_expiry(self):
        # Create operator account + 1 hardware incident with uploaded image
        self.client.post("/api/auth/setup", json={"username": "riderops", "password": "StrongRider#2027!"})
        pairing_tok = self._get_pairing_token()
        now_iso = time.strftime("%Y-%m-%dT%H:%M:%S")
        self.client.post(
            "/api/mobile-location",
            headers={"X-Pairing-Token": pairing_tok},
            json={"latitude": 13.0798, "longitude": 80.2317, "accuracy_m": 10.0, "gps_timestamp": now_iso},
        )
        reg = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-01", "accel_g": 3.85})
        acc_id = reg.get_json()["accident_id"]
        inc_id = reg.get_json()["incident_id"]
        up = self.client.post(f"/upload?incident_id={inc_id}", data=SAMPLE_JPEG, content_type="image/jpeg")
        self.assertEqual(up.status_code, 200)
        img_name = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]["images"][0]["filename"]

        # 1. Remote unauthenticated requests to Scope B APIs & protected images MUST return 401
        remote_hdrs = {"X-GuardianPi-Remote-Gateway": "1"}
        for path in ("/api/stats", "/api/accidents", f"/api/accidents/{acc_id}", "/api/device/status", "/api/logs", f"/images/{img_name}"):
            res = self.client.get(path, headers=remote_hdrs)
            self.assertEqual(res.status_code, 401, f"Expected 401 for unauthenticated remote {path}, got {res.status_code}")

        # 2. Authenticate remotely -> /api/stats returns sanitized Scope B payload WITHOUT pairing_token
        login_res = self.client.post(
            "/api/auth/login",
            headers=remote_hdrs,
            json={"username": "riderops", "password": "StrongRider#2027!"},
        )
        self.assertEqual(login_res.status_code, 200)
        csrf = login_res.get_json()["csrf_token"]
        cookie_val = login_res.headers.get("Set-Cookie").split("guardianpi_session=", 1)[1].split(";", 1)[0]
        auth_remote_hdrs = {"X-GuardianPi-Remote-Gateway": "1", "Cookie": f"guardianpi_session={cookie_val}"}

        stats_res = self.client.get("/api/stats", headers=auth_remote_hdrs)
        self.assertEqual(stats_res.status_code, 200)
        stats_json = stats_res.get_json()
        self.assertEqual(stats_json["access_scope"], "remote")
        self.assertNotIn("pairing_token", stats_json["mobile_location"])
        self.assertNotIn("companion_path", stats_json["mobile_location"])
        self.assertIn("no-store", stats_res.headers.get("Cache-Control", ""))

        # Image retrieval works with valid remote session and blocks path traversal
        img_ok = self.client.get(f"/images/{img_name}", headers=auth_remote_hdrs)
        try:
            self.assertEqual(img_ok.status_code, 200)
            self.assertEqual(img_ok.mimetype, "image/jpeg")
        finally:
            img_ok.close()
        self.assertIn(self.client.get("/images/..%2Fserver.py", headers=auth_remote_hdrs).status_code, (403, 404))

        # 3. CSRF enforcement on authenticated state-changing operator actions
        no_csrf = self.client.post(f"/api/accidents/{acc_id}/acknowledge", headers=auth_remote_hdrs, json={})
        self.assertEqual(no_csrf.status_code, 403)
        with_csrf = self.client.post(
            f"/api/accidents/{acc_id}/acknowledge",
            headers={**auth_remote_hdrs, "X-CSRF-Token": csrf},
            json={"notes": "Remote verified"},
        )
        self.assertEqual(with_csrf.status_code, 200)

        # 4. Logout invalidates server-side session immediately (even if old cookie is replayed)
        logout_no_csrf = self.client.post("/api/auth/logout", headers=auth_remote_hdrs)
        self.assertEqual(logout_no_csrf.status_code, 403)
        logout_ok = self.client.post("/api/auth/logout", headers={**auth_remote_hdrs, "X-CSRF-Token": csrf})
        self.assertEqual(logout_ok.status_code, 200)
        self.assertEqual(self.client.get("/api/stats", headers=auth_remote_hdrs).status_code, 401)
        self.assertEqual(self.client.get(f"/images/{img_name}", headers=auth_remote_hdrs).status_code, 401)

        # 5. Session expiration rejects expired sessions cleanly
        login2 = self.client.post(
            "/api/auth/login",
            headers=remote_hdrs,
            json={"username": "riderops", "password": "StrongRider#2027!"},
        )
        cookie2 = login2.headers.get("Set-Cookie").split("guardianpi_session=", 1)[1].split(";", 1)[0]
        conn = database.get_db_connection(database.DB_FILE)
        try:
            conn.execute("UPDATE user_sessions SET expires_at = '2020-01-01 00:00:00'")
            conn.commit()
        finally:
            conn.close()
        exp_res = self.client.get(
            "/api/stats",
            headers={"X-GuardianPi-Remote-Gateway": "1", "Cookie": f"guardianpi_session={cookie2}"},
        )
        self.assertEqual(exp_res.status_code, 401)
        self.assertEqual(exp_res.get_json()["reason"], "SESSION_EXPIRED")

        self.client.post(f"/api/accidents/{acc_id}/cancel", json={"reason": "cleanup"})

    def test_37_scope_b_gateway_allowlist_remote_admin_block_and_end_to_end_proxy(self):
        self.client.post("/api/auth/setup", json={"username": "ridergw", "password": "StrongRider#2027!"})
        reg = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-01", "accel_g": 4.1})
        acc_id = reg.get_json()["accident_id"]
        inc_id = reg.get_json()["incident_id"]
        up = self.client.post(f"/upload?incident_id={inc_id}", data=SAMPLE_JPEG, content_type="image/jpeg")
        self.assertEqual(up.status_code, 200)
        img_name = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]["images"][0]["filename"]

        gw_client = companion_gateway.gateway_app.test_client()

        class _FakeUpstreamResp:
            def __init__(self, flask_res):
                self.content = flask_res.get_data()
                self.status_code = flask_res.status_code
                self.headers = dict(flask_res.headers)
                sc_list = flask_res.headers.getlist("Set-Cookie")

                class _RawHeaders:
                    def getlist(self_inner, key):
                        return sc_list if key.lower() == "set-cookie" else []

                class _Raw:
                    headers = _RawHeaders()

                self.raw = _Raw()

        def _forward_scope_b(method, url, params=None, data=None, headers=None, timeout=10, allow_redirects=False):
            from urllib.parse import urlparse
            parsed = urlparse(url)
            return _FakeUpstreamResp(
                self.client.open(
                    parsed.path,
                    method=method,
                    query_string=params,
                    data=data,
                    headers=headers or {},
                )
            )

        with patch("companion_gateway.requests.request", side_effect=_forward_scope_b):
            # 1. Unauthenticated /api/stats & /images/<file> blocked at gateway (401)
            self.assertEqual(gw_client.get("/api/stats").status_code, 401)
            self.assertEqual(gw_client.get(f"/images/{img_name}").status_code, 401)

            # 2. Authenticate through gateway /api/auth/login (HTTPS CF headers simulated)
            login_res = gw_client.post(
                "/api/auth/login",
                headers={"CF-Connecting-IP": "198.51.100.8", "X-Forwarded-Proto": "https"},
                json={"username": "ridergw", "password": "StrongRider#2027!"},
            )
            self.assertEqual(login_res.status_code, 200)
            csrf = login_res.get_json()["csrf_token"]
            cookie_val = login_res.headers.get("Set-Cookie").split("guardianpi_session=", 1)[1].split(";", 1)[0]
            auth_hdrs = {"Cookie": f"guardianpi_session={cookie_val}"}

            # 3. Authenticated Scope B dashboard read endpoints succeed with no-store headers & no pairing token
            st = gw_client.get("/api/stats", headers=auth_hdrs)
            self.assertEqual(st.status_code, 200)
            self.assertNotIn("pairing_token", st.get_json()["mobile_location"])
            self.assertIn("no-store", st.headers.get("Cache-Control", ""))

            img_res = gw_client.get(f"/images/{img_name}", headers=auth_hdrs)
            self.assertEqual(img_res.status_code, 200)

            # Operator action works with CSRF, blocked without CSRF
            self.assertEqual(
                gw_client.post(f"/api/accidents/{acc_id}/acknowledge", headers=auth_hdrs, json={}).status_code,
                403,
            )
            self.assertEqual(
                gw_client.post(
                    f"/api/accidents/{acc_id}/acknowledge",
                    headers={**auth_hdrs, "X-CSRF-Token": csrf},
                    json={"notes": "Gateway ack"},
                ).status_code,
                200,
            )

            # 4. Local-only admin/test/simulation/setup/upload endpoints remain 403 EVEN WHILE AUTHENTICATED!
            for admin_method, admin_path in (
                ("POST", "/api/auth/setup"),
                ("POST", "/api/location/rotate-token"),
                ("POST", "/api/location/public-url"),
                ("POST", "/api/simulate-accident"),
                ("POST", f"/api/accidents/{acc_id}/share-link"),
                ("POST", f"/api/accidents/{acc_id}/revoke-share-tokens"),
                ("POST", "/api/test/incident-share-link"),
                ("POST", "/upload"),
                ("POST", "/api/accidents/register"),
                ("GET", "/api/images"),
            ):
                adm_res = gw_client.open(admin_path, method=admin_method, headers={**auth_hdrs, "X-CSRF-Token": csrf}, json={})
                self.assertEqual(adm_res.status_code, 403, f"Expected 403 for {admin_method} {admin_path}, got {adm_res.status_code}")

            # 5. Path traversal on /images blocked cleanly
            self.assertEqual(gw_client.get("/images/..%5Cserver.py", headers=auth_hdrs).status_code, 403)

            # 6. Logout via gateway revokes session
            out_res = gw_client.post("/api/auth/logout", headers={**auth_hdrs, "X-CSRF-Token": csrf})
            self.assertEqual(out_res.status_code, 200)
            self.assertEqual(gw_client.get("/api/stats", headers=auth_hdrs).status_code, 401)

        self.client.post(f"/api/accidents/{acc_id}/cancel", json={"reason": "cleanup"})

    def test_38_scope_a_vs_scope_b_isolation(self):
        self.client.post("/api/auth/setup", json={"username": "rideriso", "password": "StrongRider#2027!"})
        reg = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-01", "accel_g": 4.0})
        acc_id = reg.get_json()["accident_id"]
        inc_id = reg.get_json()["incident_id"]
        up = self.client.post(f"/upload?incident_id={inc_id}", data=SAMPLE_JPEG, content_type="image/jpeg")
        self.assertEqual(up.status_code, 200)
        img_name = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]["images"][0]["filename"]

        # Create Scope A share token for this accident
        link_json = self.client.post(f"/api/accidents/{acc_id}/share-link", json={}).get_json()
        scope_a_tok = link_json["share_path"].split("/i/", 1)[1]

        # 1. Scope A works WITHOUT any Scope B login
        self.assertEqual(self.client.get(f"/api/shared-incidents/{scope_a_tok}").status_code, 200)

        # 2. Scope A token CANNOT grant access to Scope B dashboard, logs, or raw image routes
        for protected_path in ("/api/stats", "/api/accidents", "/api/logs", f"/images/{img_name}"):
            res = self.client.get(
                protected_path,
                headers={"X-GuardianPi-Remote-Gateway": "1", "Cookie": f"guardianpi_session={scope_a_tok}"},
            )
            self.assertEqual(res.status_code, 401)

        self.client.post(f"/api/accidents/{acc_id}/cancel", json={"reason": "cleanup"})

    def test_39_phase_c_granular_call_ack_statuses_and_dedup(self):
        token = self._get_pairing_token()
        self.client.post(
            "/api/mobile-calls/settings",
            headers={"X-Pairing-Token": token},
            json={"auto_call_enabled": True, "call_permission": "granted", "sim_ready": True},
        )

        statuses_to_test = [
            ("USER_INTERACTION_REQUIRED", "Phone locked: actionable notification posted."),
            ("CALL_BLOCKED", "Android SecurityException blocked background call."),
            ("PERMISSION_UNAVAILABLE", "CALL_PHONE permission missing."),
        ]

        for idx, (ack_st, ack_reason) in enumerate(statuses_to_test):
            dev = f"ESP32-CAM-0{idx + 1}"
            reg = self.client.post("/api/accidents/register", json={"device_id": dev, "accel_g": 4.2 + idx * 0.1})
            acc_id = reg.get_json()["accident_id"]
            self.client.post(f"/api/accidents/{acc_id}/send-sos")

            # Claim & ack as paired device
            if idx == 0:
                pending = self.client.get("/api/mobile-calls/pending", headers={"X-Pairing-Token": token}).get_json()["call_request"]
                self.assertIsNotNone(pending)

            call_req_id = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]["call_request_id"]
            conn = database.get_db_connection(database.DB_FILE)
            try:
                # Re-bind call_requests.device_id to paired default device if device_id differed in dedup helper
                conn.execute("UPDATE call_requests SET device_id = ? WHERE call_request_id = ?", (server.DEFAULT_DEVICE_ID, call_req_id))
                conn.commit()
            finally:
                conn.close()

            self.assertEqual(
                self.client.post(f"/api/mobile-calls/{call_req_id}/claim", headers={"X-Pairing-Token": token}, json={}).status_code,
                200,
            )
            ack_res = self.client.post(
                f"/api/mobile-calls/{call_req_id}/ack",
                headers={"X-Pairing-Token": token},
                json={"status": ack_st, "reason": ack_reason},
            )
            self.assertEqual(ack_res.status_code, 200)

            detail = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]
            self.assertEqual(detail["call_status"], ack_st)
            self.assertEqual(detail["call_error"], ack_reason)

            # Duplicate ack or re-claim must fail with 409 (duplicate call prevention)
            dup_ack = self.client.post(
                f"/api/mobile-calls/{call_req_id}/ack",
                headers={"X-Pairing-Token": token},
                json={"status": "CALL_INITIATED"},
            )
            self.assertEqual(dup_ack.status_code, 409)

            # Scope A serializer preserves granular call status notes cleanly
            link_json = self.client.post(f"/api/accidents/{acc_id}/share-link", json={}).get_json()
            tok = link_json["share_path"].split("/i/", 1)[1]
            shared = self.client.get(f"/api/shared-incidents/{tok}").get_json()["incident"]
            self.assertEqual(shared["call_status"], ack_st)
            self.assertIn(ack_reason, shared["call_status_note"])

            self.client.post(f"/api/accidents/{acc_id}/cancel", json={"reason": "cleanup"})

    def test_40_notification_authorize_expiry_cancellation_and_dedup(self):
        token = self._get_pairing_token()
        self.client.post(
            "/api/mobile-calls/settings",
            headers={"X-Pairing-Token": token},
            json={"auto_call_enabled": True, "call_permission": "granted", "sim_ready": True},
        )

        # 1) Valid notification tap from USER_INTERACTION_REQUIRED -> NOTIFICATION_TAPPED -> CALL_INITIATED, then duplicate rejected
        reg1 = self.client.post("/api/accidents/register", json={"device_id": server.DEFAULT_DEVICE_ID, "accel_g": 4.4})
        acc1 = reg1.get_json()["accident_id"]
        self.client.post(f"/api/accidents/{acc1}/send-sos")
        call_req_1 = self.client.get(f"/api/accidents/{acc1}").get_json()["accident"]["call_request_id"]
        self.assertEqual(
            self.client.post(f"/api/mobile-calls/{call_req_1}/claim", headers={"X-Pairing-Token": token}, json={}).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/mobile-calls/{call_req_1}/ack",
                headers={"X-Pairing-Token": token},
                json={"status": "USER_INTERACTION_REQUIRED", "reason": "Screen locked."},
            ).status_code,
            200,
        )

        # Gateway allows POST /notification-authorize and proxies directly to backend while blocking GET
        def _forward_to_flask(method, url, params=None, data=None, headers=None, timeout=10, **_kwargs):
            path = "/" + url.split("://", 1)[1].split("/", 1)[1]
            r = self.client.open(path=path, method=method, data=data, headers=headers or {})
            mock_r = MagicMock()
            mock_r.status_code = r.status_code
            mock_r.content = r.get_data()
            mock_r.headers = {"Content-Type": r.headers.get("Content-Type", "application/json")}
            return mock_r

        with companion_gateway.gateway_app.test_client() as gw_client:
            self.assertIn(gw_client.get(f"/api/mobile-calls/{call_req_1}/notification-authorize").status_code, (403, 405))
            with patch("companion_gateway.requests.request", side_effect=_forward_to_flask):
                unauth = gw_client.post(
                    f"/api/mobile-calls/{call_req_1}/notification-authorize",
                    headers={"X-Pairing-Token": "INVALID_TOKEN_VALUE"},
                    json={},
                )
                self.assertEqual(unauth.status_code, 401)
                self.assertNotIn("INVALID_TOKEN_VALUE", unauth.get_data(as_text=True))

        # Valid authorization returns phone_number and transitions status to NOTIFICATION_TAPPED
        auth_ok = self.client.post(
            f"/api/mobile-calls/{call_req_1}/notification-authorize",
            headers={"X-Pairing-Token": token},
            json={"client_action": "NOTIFICATION_TAP"},
        )
        self.assertEqual(auth_ok.status_code, 200)
        auth_body = auth_ok.get_json()
        self.assertTrue(auth_body["success"])
        self.assertEqual(auth_body["status"], "NOTIFICATION_TAPPED")
        self.assertEqual(auth_body["phone_number"], os.environ["DESTINATION_PHONE_NUMBER"])

        # Repeated tap must fail cleanly with 409 ALREADY_HANDLED
        dup_tap = self.client.post(
            f"/api/mobile-calls/{call_req_1}/notification-authorize",
            headers={"X-Pairing-Token": token},
            json={},
        )
        self.assertEqual(dup_tap.status_code, 409)
        self.assertNotIn("phone_number", dup_tap.get_json())

        # Ack CALL_INITIATED succeeds from NOTIFICATION_TAPPED
        ack_done = self.client.post(
            f"/api/mobile-calls/{call_req_1}/ack",
            headers={"X-Pairing-Token": token},
            json={"status": "CALL_INITIATED", "reason": "Launched after tap."},
        )
        self.assertEqual(ack_done.status_code, 200)
        self.assertEqual(
            self.client.get(f"/api/accidents/{acc1}").get_json()["accident"]["call_status"],
            "CALL_INITIATED",
        )
        # Third tap after CALL_INITIATED also rejected
        self.assertEqual(
            self.client.post(
                f"/api/mobile-calls/{call_req_1}/notification-authorize",
                headers={"X-Pairing-Token": token},
                json={},
            ).status_code,
            409,
        )
        self.client.post(f"/api/accidents/{acc1}/cancel", json={"reason": "cleanup"})

        # 2) Expired USER_INTERACTION_REQUIRED notification must reject with 410 EXPIRED
        reg2 = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-02", "accel_g": 4.7})
        acc2 = reg2.get_json()["accident_id"]
        self.client.post(f"/api/accidents/{acc2}/send-sos")
        call_req_2 = self.client.get(f"/api/accidents/{acc2}").get_json()["accident"]["call_request_id"]
        conn = database.get_db_connection(database.DB_FILE)
        try:
            conn.execute("UPDATE call_requests SET device_id = ? WHERE call_request_id = ?", (server.DEFAULT_DEVICE_ID, call_req_2))
            conn.commit()
        finally:
            conn.close()
        self.assertEqual(
            self.client.post(f"/api/mobile-calls/{call_req_2}/claim", headers={"X-Pairing-Token": token}, json={}).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/mobile-calls/{call_req_2}/ack",
                headers={"X-Pairing-Token": token},
                json={"status": "USER_INTERACTION_REQUIRED"},
            ).status_code,
            200,
        )
        conn = database.get_db_connection(database.DB_FILE)
        try:
            conn.execute("UPDATE call_requests SET expires_at = '2020-01-01 00:00:00' WHERE call_request_id = ?", (call_req_2,))
            conn.commit()
        finally:
            conn.close()

        expired_tap = self.client.post(
            f"/api/mobile-calls/{call_req_2}/notification-authorize",
            headers={"X-Pairing-Token": token},
            json={},
        )
        self.assertEqual(expired_tap.status_code, 410)
        exp_json = expired_tap.get_json()
        self.assertEqual(exp_json["code"], "EXPIRED")
        self.assertNotIn("phone_number", exp_json)
        self.assertEqual(
            self.client.get(f"/api/accidents/{acc2}").get_json()["accident"]["call_status"],
            "EXPIRED",
        )
        self.client.post(f"/api/accidents/{acc2}/cancel", json={"reason": "cleanup"})

        # 3) Resolved accident notification must reject with 409 RESOLVED
        reg3 = self.client.post("/api/accidents/register", json={"device_id": "ESP32-CAM-03", "accel_g": 4.9})
        acc3 = reg3.get_json()["accident_id"]
        self.client.post(f"/api/accidents/{acc3}/send-sos")
        call_req_3 = self.client.get(f"/api/accidents/{acc3}").get_json()["accident"]["call_request_id"]
        conn = database.get_db_connection(database.DB_FILE)
        try:
            conn.execute("UPDATE call_requests SET device_id = ? WHERE call_request_id = ?", (server.DEFAULT_DEVICE_ID, call_req_3))
            conn.commit()
        finally:
            conn.close()
        self.assertEqual(
            self.client.post(f"/api/mobile-calls/{call_req_3}/claim", headers={"X-Pairing-Token": token}, json={}).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f"/api/mobile-calls/{call_req_3}/ack",
                headers={"X-Pairing-Token": token},
                json={"status": "USER_INTERACTION_REQUIRED"},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(f"/api/accidents/{acc3}/resolve", json={"notes": "rider confirmed safe"}).status_code,
            200,
        )

        resolved_tap = self.client.post(
            f"/api/mobile-calls/{call_req_3}/notification-authorize",
            headers={"X-Pairing-Token": token},
            json={},
        )
        self.assertEqual(resolved_tap.status_code, 409)
        self.assertEqual(resolved_tap.get_json()["code"], "RESOLVED")
        self.assertNotIn("phone_number", resolved_tap.get_json())

        # 4) Cancelled accident notification must also reject with 409 CANCELLED
        conn = database.get_db_connection(database.DB_FILE)
        try:
            conn.execute("UPDATE accidents SET status = 'CANCELLED' WHERE id = ?", (acc3,))
            conn.execute("UPDATE call_requests SET status = 'CANCELLED' WHERE call_request_id = ?", (call_req_3,))
            conn.commit()
        finally:
            conn.close()

        cancelled_tap = self.client.post(
            f"/api/mobile-calls/{call_req_3}/notification-authorize",
            headers={"X-Pairing-Token": token},
            json={},
        )
        self.assertEqual(cancelled_tap.status_code, 409)
        self.assertEqual(cancelled_tap.get_json()["code"], "CANCELLED")
        self.assertNotIn("phone_number", cancelled_tap.get_json())

        # Secret hygiene check: raw pairing token & Twilio token must never appear in logs
        logs_text = str(self.client.get("/api/logs?limit=100").get_json())
        self.assertNotIn(token, logs_text)
        self.assertNotIn("test_auth_token", logs_text)

    def test_41_severity_analyzer_normalization_sensor_floor_and_fail_safe(self):
        import severity_analyzer

        # 1) Markdown-fenced JSON parsing + stray LOW coerced safely to MEDIUM
        raw = '```json\n{"severity":"LOW","confidence":0.6,"summary":"minor bump","recommended_action":"POLICE_STATION"}\n```'
        parsed = severity_analyzer.extract_json_object(raw)
        norm = severity_analyzer.normalize_decision(parsed, sensor_data={"accel_g": 3.5})
        self.assertEqual(norm["severity_level"], "MEDIUM")
        self.assertEqual(norm["recommended_action"], "POLICE_STATION")
        self.assertEqual(norm["recommended_facility_type"], "police")
        self.assertFalse(norm["sensor_floor_applied"])

        # 2) Sensor safety floor forces MEDIUM -> HIGH when accel_g >= 8.0
        norm_floor = severity_analyzer.normalize_decision(
            {"severity": "MEDIUM", "confidence": 0.7, "summary": "bike upright"},
            sensor_data={"accel_g": 9.2},
        )
        self.assertEqual(norm_floor["severity_level"], "HIGH")
        self.assertEqual(norm_floor["recommended_action"], "EMERGENCY_HOSPITAL")
        self.assertEqual(norm_floor["recommended_facility_type"], "hospital")
        self.assertTrue(norm_floor["sensor_floor_applied"])

        # 3) Missing photos / API failure fails safe to FAILED_FALLBACK (effective HIGH)
        fallback = severity_analyzer.analyze_incident_severity(
            {"id": 1, "incident_id": "GPI-TEST-1", "accel_g": 4.0},
            [],
            database.IMAGES_DIR,
        )
        self.assertEqual(fallback["severity_level"], "FAILED_FALLBACK")
        self.assertEqual(fallback["effective_severity"], "HIGH")
        self.assertEqual(fallback["recommended_facility_type"], "hospital")
        self.assertTrue(fallback["is_fallback"])

    def test_42_severity_high_fast_track_skips_15s_window_and_cancel_race(self):
        from unittest import mock
        # Enable severity detection with instant mock provider
        with mock.patch.dict(
            os.environ,
            {
                "SEVERITY_ENABLED": "true",
                "SEVERITY_PROVIDER": "mock",
                "SEVERITY_HIGH_SKIPS_CANCEL_WINDOW": "true",
                "SEVERITY_DEBOUNCE_SECONDS": "60",
            },
        ):
            reg = self.client.post(
                "/api/accidents/register",
                json={"device_id": "ESP32-CAM-01", "accel_g": 7.5, "tilt_deg": 75.0},
            )
            self.assertEqual(reg.status_code, 201)
            acc_id = reg.get_json()["accident_id"]
            self.assertEqual(reg.get_json()["sms_status"], "PENDING")

            # Attach photo so mock analyzer inspects image & classifies HIGH
            up = self.client.post(
                f"/upload?accident_id={acc_id}",
                data=b"\xff\xd8\xff\xe0" + b"MOCKJPEGDATA" * 10,
                content_type="image/jpeg",
            )
            self.assertEqual(up.status_code, 200)
            server._cancel_severity_timer(acc_id)

            # Run severity analysis synchronously -> must fast-track skip 15s window
            an = self.client.post(f"/api/accidents/{acc_id}/analyze-severity", json={})
            self.assertEqual(an.status_code, 200)
            acc = an.get_json()["accident"]
            self.assertEqual(acc["severity_level"], "HIGH")
            self.assertEqual(acc["severity_policy_applied"], "HIGH_FAST_TRACK_SOS")
            self.assertEqual(acc["sms_status"], "SUBMITTED")
            self.assertEqual(acc["call_status"], "PENDING")
            sent_body = self.mock_twilio.messages.create.call_args.kwargs["body"]
            self.assertIn("[HIGH]", sent_body)

            # Uploading a later photo MUST re-analyze without sending a duplicate SMS
            sms_calls_before = self.mock_twilio.messages.create.call_count
            import io
            later = self.client.post(
                f"/api/accidents/{acc_id}/images?sync=1",
                data={"image": (io.BytesIO(b"\xff\xd8\xff\xe0" + b"LATERJPEG" * 10), "after.jpg")},
                content_type="multipart/form-data",
            )
            self.assertEqual(later.status_code, 201)
            self.assertEqual(self.mock_twilio.messages.create.call_count, sms_calls_before)
            self.assertEqual(len(later.get_json()["accident"]["severity_assessments"]), 2)
            self.assertEqual(later.get_json()["accident"]["images"][-1]["source"], "LATER_UPLOAD")

    def test_43_severity_medium_policy_override_and_facility_types(self):
        from unittest import mock
        with mock.patch.dict(
            os.environ,
            {
                "SEVERITY_ENABLED": "true",
                "SEVERITY_PROVIDER": "mock",
                "SEVERITY_MEDIUM_AUTO_CALL": "false",
                "SEVERITY_DEBOUNCE_SECONDS": "60",
            },
        ):
            reg = self.client.post(
                "/api/accidents/register",
                json={"device_id": "ESP32-CAM-01", "accel_g": 4.0, "tilt_deg": 20.0, "latitude": 12.871, "longitude": 80.223},
            )
            acc_id = reg.get_json()["accident_id"]
            self.client.post(
                f"/upload?accident_id={acc_id}",
                data=b"\xff\xd8\xff\xe0" + b"MOCKJPEGDATA" * 10,
                content_type="image/jpeg",
            )
            server._cancel_severity_timer(acc_id)

            # Mock analysis classifies MEDIUM -> keeps 15s window open (sms_status stays PENDING)
            an = self.client.post(f"/api/accidents/{acc_id}/analyze-severity", json={})
            self.assertEqual(an.status_code, 200)
            acc = an.get_json()["accident"]
            self.assertEqual(acc["severity_level"], "MEDIUM")
            self.assertEqual(acc["recommended_facility_type"], "clinic")
            self.assertEqual(acc["sms_status"], "PENDING")

            # Dispatch after timeout -> MEDIUM sends SMS but skips auto SIM call
            server._dispatch_sms_for_accident(acc_id, trigger_source="AUTO_TIMEOUT")
            detail = self.client.get(f"/api/accidents/{acc_id}").get_json()["accident"]
            self.assertEqual(detail["sms_status"], "SUBMITTED")
            self.assertEqual(detail["call_status"], "SKIPPED_SEVERITY")
            self.assertEqual(detail["severity_policy_applied"], "MEDIUM_SMS_NO_CALL")
            sent_body = self.mock_twilio.messages.create.call_args.kwargs["body"]
            self.assertIn("[MEDIUM]", sent_body)

            # Operator override rejects LOW with 400
            bad_ov = self.client.post(
                f"/api/accidents/{acc_id}/severity-override",
                json={"severity_level": "LOW"},
            )
            self.assertEqual(bad_ov.status_code, 400)

            # Operator override accepts MEDIUM -> POLICE_STATION
            good_ov = self.client.post(
                f"/api/accidents/{acc_id}/severity-override",
                json={"severity_level": "MEDIUM", "recommended_action": "POLICE_STATION", "note": "minor scrape"},
            )
            self.assertEqual(good_ov.status_code, 200)
            self.assertEqual(good_ov.get_json()["accident"]["recommended_facility_type"], "police")

            # Facility lookup isolates cache keys across hospital / clinic / police
            fake_overpass = mock.Mock()
            fake_overpass.status_code = 200
            fake_overpass.json.return_value = {
                "elements": [{"lat": 12.871, "lon": 80.223, "tags": {"name": "Test Station"}}]
            }
            with mock.patch("server.requests.post", return_value=fake_overpass) as mock_post:
                r_pol = self.client.get(f"/api/accidents/{acc_id}/hospitals?type=police")
                self.assertEqual(r_pol.status_code, 200)
                self.assertEqual(r_pol.get_json()["facility_type"], "police")
                self.assertIn('"amenity"="police"', mock_post.call_args.kwargs["data"]["data"])

                r_cli = self.client.get(f"/api/accidents/{acc_id}/hospitals?type=clinic")
                self.assertEqual(r_cli.status_code, 200)
                self.assertEqual(r_cli.get_json()["facility_type"], "clinic")
                self.assertIn('"amenity"="clinic"', mock_post.call_args.kwargs["data"]["data"])

            # Gateway Scope B rejects unauthenticated POST to new severity endpoints
            gw_client = companion_gateway.gateway_app.test_client()
            for ep in (f"/api/accidents/{acc_id}/analyze-severity", f"/api/accidents/{acc_id}/severity-override"):
                resp = gw_client.post(ep, json={})
                self.assertEqual(resp.status_code, 401)


if __name__ == "__main__":
    unittest.main(verbosity=2)
