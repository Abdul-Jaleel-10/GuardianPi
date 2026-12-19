import sqlite3
import os
import secrets
from datetime import datetime

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_FILE = os.environ.get("GUARDIANPI_DB_FILE", os.path.join(BASE_DIR, "guardianpi.db"))
IMAGES_DIR = os.environ.get("GUARDIANPI_IMAGES_DIR", os.path.join(BASE_DIR, "images"))


def get_db_connection(db_file=None):
    target_db = db_file or DB_FILE
    conn = sqlite3.connect(target_db, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def _get_existing_columns(cursor, table_name):
    cursor.execute(f"PRAGMA table_info({table_name})")
    return {row["name"] for row in cursor.fetchall()}


def _add_column_if_missing(cursor, table_name, existing_cols, col_name, col_def):
    if col_name not in existing_cols:
        cursor.execute(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}")
        existing_cols.add(col_name)


def generate_incident_id(accident_id, timestamp_str=None, is_simulated=False):
    """Generate a deterministic, unique human-readable Incident ID."""
    date_part = datetime.now().strftime("%Y%m%d")
    if timestamp_str:
        try:
            dt = datetime.strptime(timestamp_str.split(".")[0], "%Y-%m-%d %H:%M:%S")
            date_part = dt.strftime("%Y%m%d")
        except Exception:
            pass
    prefix = "GPI-SIM" if is_simulated else "GPI"
    return f"{prefix}-{date_part}-{int(accident_id):04d}"


def _migrate_schema(conn):
    """Non-destructive schema migration for existing GuardianPi databases."""
    cursor = conn.cursor()

    # Migrate accidents table
    acc_cols = _get_existing_columns(cursor, "accidents")
    acc_migrations = [
        ("incident_id", "TEXT"),
        ("device_id", "TEXT DEFAULT 'ESP32-CAM-01'"),
        ("vehicle_id", "TEXT DEFAULT 'GUARDIANPI-BIKE-01'"),
        ("accel_g", "REAL"),
        ("accel_ms2", "REAL"),
        ("gyro_dps", "REAL"),
        ("tilt_deg", "REAL"),
        ("impact_delta_g", "REAL"),
        ("trigger_reason", "TEXT"),
        ("sensor_data_source", "TEXT DEFAULT 'LEGACY_UPLOAD'"),
        ("is_simulated", "INTEGER NOT NULL DEFAULT 0"),
        ("sms_sid", "TEXT"),
        ("twilio_raw_status", "TEXT"),
        ("sms_error", "TEXT"),
        ("cancel_deadline", "TEXT"),
        ("cancelled_at", "TEXT"),
        ("sms_dispatched_at", "TEXT"),
        ("response_status", "TEXT NOT NULL DEFAULT 'UNACKNOWLEDGED'"),
        ("acknowledged_at", "TEXT"),
        ("assistance_arranged_at", "TEXT"),
        ("resolved_at", "TEXT"),
        ("operator_notes", "TEXT"),
        ("location_source", "TEXT DEFAULT 'STATIC_DEMO_FALLBACK'"),
        ("location_accuracy_m", "REAL"),
        ("location_timestamp", "TEXT"),
        ("location_received_at", "TEXT"),
        ("location_age_seconds", "REAL"),
        ("location_fallback_reason", "TEXT"),
        ("call_status", "TEXT DEFAULT 'UNKNOWN'"),
        ("call_request_id", "TEXT"),
        ("call_recipient_masked", "TEXT"),
        ("call_requested_at", "TEXT"),
        ("call_claimed_at", "TEXT"),
        ("call_initiated_at", "TEXT"),
        ("call_error", "TEXT"),
        ("severity_level", "TEXT NOT NULL DEFAULT 'UNASSESSED'"),
        ("severity_source", "TEXT"),
        ("severity_confidence", "REAL"),
        ("severity_summary", "TEXT"),
        ("recommended_action", "TEXT"),
        ("recommended_facility_type", "TEXT"),
        ("severity_model", "TEXT"),
        ("severity_analyzed_at", "TEXT"),
        ("severity_error", "TEXT"),
        ("severity_images_count", "INTEGER NOT NULL DEFAULT 0"),
        ("severity_policy_applied", "TEXT"),
        ("severity_sensor_floor_applied", "INTEGER NOT NULL DEFAULT 0"),
    ]
    for col_name, col_def in acc_migrations:
        _add_column_if_missing(cursor, "accidents", acc_cols, col_name, col_def)

    # Migrate images table
    img_cols = _get_existing_columns(cursor, "images")
    _add_column_if_missing(cursor, "images", img_cols, "source", "TEXT NOT NULL DEFAULT 'ESP32_CAM'")

    # Migrate event_logs table
    log_cols = _get_existing_columns(cursor, "event_logs")
    _add_column_if_missing(cursor, "event_logs", log_cols, "source", "TEXT DEFAULT 'SYSTEM'")

    # Device heartbeats table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS device_heartbeats (
        device_id TEXT PRIMARY KEY,
        vehicle_id TEXT,
        last_seen TEXT NOT NULL,
        last_upload TEXT,
        camera_available INTEGER,
        mpu_available INTEGER,
        buzzer_pin_ready INTEGER,
        wifi_rssi INTEGER,
        ip_address TEXT,
        firmware_version TEXT,
        uptime_ms INTEGER,
        accel_g REAL,
        tilt_deg REAL
    )
    """)

    # Latest mobile GPS location per device (no continuous location history)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS mobile_locations (
        device_id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        accuracy_m REAL,
        location_source TEXT NOT NULL DEFAULT 'MOBILE_GPS',
        gps_timestamp TEXT NOT NULL,
        received_at TEXT NOT NULL,
        sharing_active INTEGER NOT NULL DEFAULT 1
    )
    """)

    # Device pairing tokens for restricted mobile location companion access
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS device_pairings (
        device_id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL,
        pairing_token TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
    )
    """)

    pair_cols = _get_existing_columns(cursor, "device_pairings")
    pair_migrations = [
        ("auto_call_enabled", "INTEGER NOT NULL DEFAULT 1"),
        ("last_call_poll_at", "TEXT"),
        ("android_call_permission", "TEXT DEFAULT 'unknown'"),
        ("android_sim_ready", "INTEGER"),
    ]
    for col_name, col_def in pair_migrations:
        _add_column_if_missing(cursor, "device_pairings", pair_cols, col_name, col_def)

    # Automatic SIM emergency call requests (one unique request per eligible accident)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS call_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        call_request_id TEXT NOT NULL UNIQUE,
        accident_id INTEGER NOT NULL UNIQUE,
        incident_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        vehicle_id TEXT NOT NULL,
        recipient_masked TEXT,
        status TEXT NOT NULL DEFAULT 'PENDING',
        trigger_source TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        claimed_at TEXT,
        claimed_by_device TEXT,
        initiated_at TEXT,
        completed_at TEXT,
        failure_reason TEXT,
        FOREIGN KEY (accident_id) REFERENCES accidents (id) ON DELETE CASCADE
    )
    """)
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_call_requests_device_status ON call_requests(device_id, status, expires_at)"
    )

    # Scoped read-only incident share tokens (hashed at rest with SHA-256)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS incident_access_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        token_hash TEXT NOT NULL UNIQUE,
        accident_id INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        revoked_at TEXT,
        token_purpose TEXT NOT NULL DEFAULT 'SMS_EMERGENCY',
        FOREIGN KEY (accident_id) REFERENCES accidents (id) ON DELETE CASCADE
    )
    """)
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_incident_tokens_accident ON incident_access_tokens(accident_id, revoked, expires_at)"
    )

    # Operator-managed runtime configuration (e.g. trusted PUBLIC_BASE_URL)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS system_runtime_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
    )
    """)

    # Scope B authenticated rider/operator accounts (single-owner or role-scoped users; scrypt hashed passwords)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'RIDER_OPERATOR',
        is_active INTEGER NOT NULL DEFAULT 1,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_login_at TEXT
    )
    """)

    # Server-side sessions for Scope B remote dashboard (SHA-256 session_hash; raw cookie value never stored)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS user_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_hash TEXT NOT NULL UNIQUE,
        user_id INTEGER NOT NULL,
        csrf_token TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        revoked_at TEXT,
        client_hint TEXT,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    """)
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, revoked, expires_at)"
    )

    # Ensure pairing token exists for default device & vehicle
    default_dev = os.getenv("DEFAULT_DEVICE_ID", "ESP32-CAM-01")
    default_veh = os.getenv("VEHICLE_ID", "TN-01-GP-2027")
    env_token = os.getenv("MOBILE_LOCATION_TOKEN", "").strip()
    cursor.execute("SELECT pairing_token FROM device_pairings WHERE device_id = ?", (default_dev,))
    existing_pair = cursor.fetchone()
    if not existing_pair:
        token_val = env_token or secrets.token_urlsafe(24)
        cursor.execute(
            """
            INSERT INTO device_pairings (device_id, vehicle_id, pairing_token, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (default_dev, default_veh, token_val, datetime.now().strftime("%Y-%m-%d %H:%M:%S")),
        )
    elif env_token and existing_pair["pairing_token"] != env_token:
        cursor.execute(
            "UPDATE device_pairings SET pairing_token = ? WHERE device_id = ?",
            (env_token, default_dev),
        )

    # Hospital / clinic / police Overpass cache table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS hospital_cache (
        coord_key TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        fetched_at TEXT NOT NULL
    )
    """)

    # Append-only audit history of AI severity assessments & operator overrides
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS severity_assessments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        accident_id INTEGER NOT NULL,
        incident_id TEXT NOT NULL,
        severity_level TEXT NOT NULL,
        recommended_action TEXT NOT NULL,
        recommended_facility_type TEXT NOT NULL,
        confidence REAL,
        summary TEXT,
        findings_json TEXT,
        sensor_floor_applied INTEGER NOT NULL DEFAULT 0,
        model_name TEXT,
        provider TEXT,
        source TEXT NOT NULL,
        trigger_reason TEXT,
        image_ids_json TEXT,
        latency_ms INTEGER,
        error_message TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (accident_id) REFERENCES accidents (id) ON DELETE CASCADE
    )
    """)
    cursor.execute(
        "CREATE INDEX IF NOT EXISTS idx_severity_assessments_accident ON severity_assessments(accident_id, id DESC)"
    )

    # Backfill incident_id, location_source, and historical call_status safely
    cursor.execute("SELECT id, timestamp, is_simulated, status, sms_status, response_status, location_source, call_status, call_request_id FROM accidents")
    rows = cursor.fetchall()
    for row in rows:
        cursor.execute("SELECT incident_id FROM accidents WHERE id = ?", (row["id"],))
        inc_row = cursor.fetchone()
        if not inc_row["incident_id"]:
            inc_id = generate_incident_id(
                row["id"],
                row["timestamp"],
                bool(row["is_simulated"]) if "is_simulated" in row.keys() else False,
            )
            cursor.execute("UPDATE accidents SET incident_id = ? WHERE id = ?", (inc_id, row["id"]))

        if row["status"] == "RESOLVED" and row["response_status"] == "UNACKNOWLEDGED":
            cursor.execute(
                "UPDATE accidents SET response_status = 'RESOLVED' WHERE id = ?",
                (row["id"],),
            )

        is_sim = bool(row["is_simulated"]) if "is_simulated" in row.keys() else False
        if not row["location_source"]:
            src = "SIMULATION_STATIC_DEMO" if is_sim else "STATIC_DEMO_FALLBACK"
            reason = "Simulated demo coordinates" if is_sim else "Historical record prior to Mobile GPS integration"
            cursor.execute(
                "UPDATE accidents SET location_source = ?, location_fallback_reason = COALESCE(location_fallback_reason, ?) WHERE id = ?",
                (src, reason, row["id"]),
            )

        cur_call_status = row["call_status"]
        if not row["call_request_id"] and (not cur_call_status or cur_call_status == "UNKNOWN"):
            if is_sim:
                cursor.execute("UPDATE accidents SET call_status = 'SKIPPED_SIMULATION' WHERE id = ?", (row["id"],))
            elif row["status"] == "CANCELLED" or row["sms_status"] == "CANCELLED":
                cursor.execute("UPDATE accidents SET call_status = 'CANCELLED' WHERE id = ?", (row["id"],))
            elif not cur_call_status:
                cursor.execute("UPDATE accidents SET call_status = 'UNKNOWN' WHERE id = ?", (row["id"],))

    cursor.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_accidents_incident_id ON accidents(incident_id)"
    )
    conn.commit()


def init_db(db_file=None, images_dir=None):
    target_db = db_file or DB_FILE
    target_images = images_dir or IMAGES_DIR

    conn = get_db_connection(target_db)
    cursor = conn.cursor()

    # Accidents table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS accidents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        incident_id TEXT,
        timestamp TEXT NOT NULL,
        latitude TEXT NOT NULL,
        longitude TEXT NOT NULL,
        location_name TEXT DEFAULT "St. Paul's Block",
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        buzzer_status TEXT NOT NULL DEFAULT 'LOCAL_PULSE_TRIGGERED',
        sms_status TEXT NOT NULL DEFAULT 'PENDING',
        images_count INTEGER NOT NULL DEFAULT 0
    )
    """)

    # Images table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS images (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        accident_id INTEGER NOT NULL,
        filename TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        FOREIGN KEY (accident_id) REFERENCES accidents (id) ON DELETE CASCADE
    )
    """)

    # Event logs table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS event_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        accident_id INTEGER,
        timestamp TEXT NOT NULL,
        event_type TEXT NOT NULL,
        description TEXT NOT NULL,
        status TEXT NOT NULL,
        source TEXT DEFAULT 'SYSTEM',
        FOREIGN KEY (accident_id) REFERENCES accidents (id) ON DELETE SET NULL
    )
    """)

    conn.commit()
    _migrate_schema(conn)

    # Check if we should seed with existing images if db is fresh
    cursor.execute("SELECT COUNT(*) as cnt FROM accidents")
    row = cursor.fetchone()
    if row["cnt"] == 0 and target_images and os.path.exists(target_images):
        seed_existing_images(conn, target_images)

    conn.close()


def seed_existing_images(conn, images_dir=None):
    """
    If existing images are in images/ folder and DB is empty,
    cluster them chronologically into accidents (e.g. 5 images per accident).
    """
    target_images = images_dir or IMAGES_DIR
    files = [f for f in os.listdir(target_images) if f.lower().endswith(('.jpg', '.jpeg', '.png'))]
    if not files:
        cursor = conn.cursor()
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        cursor.execute(
            "INSERT INTO event_logs (accident_id, timestamp, event_type, description, status, source) VALUES (?, ?, ?, ?, ?, ?)",
            (None, now_str, "SYSTEM_ONLINE", "GuardianPi System Initialized and Ready", "success", "SYSTEM")
        )
        conn.commit()
        return

    files.sort()
    cursor = conn.cursor()

    batch_size = 5
    for i in range(0, len(files), batch_size):
        batch = files[i:i + batch_size]
        first_file = batch[0]
        try:
            parts = first_file.split(".")[0].split("_")
            dt_obj = datetime.strptime(f"{parts[0]}_{parts[1]}", "%Y%m%d_%H%M%S")
            accident_time = dt_obj.strftime("%Y-%m-%d %H:%M:%S")
        except Exception:
            accident_time = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

        cursor.execute(
            """
            INSERT INTO accidents (timestamp, latitude, longitude, location_name, status, buzzer_status, sms_status, images_count, sensor_data_source)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (accident_time, "12.8707391", "80.2221586", "St. Paul's Block", "ACTIVE", "LOCAL_PULSE_TRIGGERED", "SENT", len(batch), "LEGACY_UPLOAD")
        )
        accident_id = cursor.lastrowid
        inc_id = generate_incident_id(accident_id, accident_time, is_simulated=False)
        cursor.execute("UPDATE accidents SET incident_id = ? WHERE id = ?", (inc_id, accident_id))

        cursor.execute(
            "INSERT INTO event_logs (accident_id, timestamp, event_type, description, status, source) VALUES (?, ?, ?, ?, ?, ?)",
            (accident_id, accident_time, "ACCIDENT_DETECTED", f"Impact threshold exceeded. Incident {inc_id} detected.", "danger", "AUTOMATIC_SENSOR")
        )
        cursor.execute(
            "INSERT INTO event_logs (accident_id, timestamp, event_type, description, status, source) VALUES (?, ?, ?, ?, ?, ?)",
            (accident_id, accident_time, "BUZZER_ACTIVATED", "Local vehicle buzzer pulse triggered on GPIO 12.", "warning", "AUTOMATIC_SENSOR")
        )

        for idx, img_filename in enumerate(batch):
            try:
                parts = img_filename.split(".")[0].split("_")
                img_dt = datetime.strptime(f"{parts[0]}_{parts[1]}", "%Y%m%d_%H%M%S")
                img_time = img_dt.strftime("%Y-%m-%d %H:%M:%S")
            except Exception:
                img_time = accident_time

            cursor.execute(
                "INSERT INTO images (accident_id, filename, timestamp) VALUES (?, ?, ?)",
                (accident_id, img_filename, img_time)
            )
            cursor.execute(
                "INSERT INTO event_logs (accident_id, timestamp, event_type, description, status, source) VALUES (?, ?, ?, ?, ?, ?)",
                (accident_id, img_time, "IMAGE_UPLOADED", f"Image #{idx+1} captured and uploaded ({img_filename})", "info", "AUTOMATIC_SENSOR")
            )

        cursor.execute(
            "INSERT INTO event_logs (accident_id, timestamp, event_type, description, status, source) VALUES (?, ?, ?, ?, ?, ?)",
            (accident_id, accident_time, "SMS_SENT", "Legacy Twilio emergency SMS record.", "success", "AUTOMATIC_TWILIO")
        )

    conn.commit()
