"""
GuardianPi - AI Powered Smart Motorcycle Safety System
Flask Server Backend (Upgraded for IIT Madras Road Safety Hackathon 2027)
"""

import argparse
import base64
import getpass
import hashlib
import hmac
import ipaddress
import json
import logging
import math
import os
import re
import secrets
import sys
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse

# Configure UTF-8 encoding for Windows terminals safely
try:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # type: ignore
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")  # type: ignore
except Exception:
    pass

import requests
from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS
from twilio.rest import Client

import database
from database import generate_incident_id, get_db_connection, init_db
import severity_analyzer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def _load_env_file(env_path):
    """Load key=value pairs from .env without requiring external dependencies."""
    if os.environ.get("GUARDIANPI_SKIP_DOTENV", "").lower() == "true":
        return
    if not os.path.exists(env_path):
        return
    try:
        with open(env_path, "r", encoding="utf-8") as fh:
            for raw_line in fh:
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, value = line.split("=", 1)
                key = key.strip()
                value = value.strip().strip('"').strip("'")
                if key:
                    os.environ.setdefault(key, value)
    except Exception as exc:
        print(f"[Config] Warning reading .env: {exc}")


_load_env_file(os.path.join(BASE_DIR, ".env"))

app = Flask(__name__)
CORS(app)


class _TokenRedactingLogFilter(logging.Filter):
    """Redact shared incident tokens, pairing params, session cookies, and auth secrets from logs."""

    _SHARED_RE = re.compile(r"(/i/|/api/shared-incidents/)([A-Za-z0-9_-]{8,})")
    _QUERY_TOK_RE = re.compile(r"(token=|csrf_token=|password=|guardianpi_session=)([^&\s\"';]+)", re.IGNORECASE)

    def filter(self, record):
        if isinstance(record.msg, str):
            record.msg = self._scrub(record.msg)
        if record.args:
            if isinstance(record.args, tuple):
                record.args = tuple(self._scrub(a) if isinstance(a, str) else a for a in record.args)
            elif isinstance(record.args, dict):
                record.args = {
                    k: (self._scrub(v) if isinstance(v, str) else v) for k, v in record.args.items()
                }
        return True

    @classmethod
    def _scrub(cls, val):
        out = cls._SHARED_RE.sub(r"\1<REDACTED>", val)
        out = cls._QUERY_TOK_RE.sub(r"\1<REDACTED>", out)
        return out


logging.getLogger("werkzeug").addFilter(_TokenRedactingLogFilter())

SAVE_FOLDER = os.environ.get("GUARDIANPI_IMAGES_DIR", os.path.join(BASE_DIR, "images"))
if not os.path.exists(SAVE_FOLDER):
    os.makedirs(SAVE_FOLDER, exist_ok=True)

# ==========================================
# CONFIGURATION (Environment-Driven)
# ==========================================
VEHICLE_ID = os.getenv("VEHICLE_ID", "TN-01-GP-2027")
DEFAULT_DEVICE_ID = os.getenv("DEFAULT_DEVICE_ID", "ESP32-CAM-01")
LATITUDE = os.getenv("DEMO_LATITUDE", "12.8707391")
LONGITUDE = os.getenv("DEMO_LONGITUDE", "80.2221586")
LOCATION_NAME = os.getenv("DEMO_LOCATION_NAME", "St. Paul's Block")

OVERPASS_URL = os.getenv("OVERPASS_API_URL", "https://overpass-api.de/api/interpreter")
OVERPASS_FALLBACK_URLS = [
    u.strip()
    for u in os.getenv(
        "OVERPASS_FALLBACK_URLS",
        "https://overpass.private.coffee/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter,https://overpass.kumi.systems/api/interpreter",
    ).split(",")
    if u.strip()
]
OVERPASS_USER_AGENT = os.getenv("OVERPASS_USER_AGENT", "GuardianPi/2.0")
OVERPASS_HTTP_TIMEOUT_SECONDS = int(os.getenv("OVERPASS_HTTP_TIMEOUT_SECONDS", "45"))
OVERPASS_QUERY_TIMEOUT_SECONDS = int(os.getenv("OVERPASS_QUERY_TIMEOUT_SECONDS", "25"))
HOSPITAL_CACHE_TTL_SECONDS = int(os.getenv("HOSPITAL_CACHE_TTL_SECONDS", "900"))

# Synchronization primitives for countdown, legacy upload grouping & SMS dispatch
sms_dispatch_lock = threading.Lock()
upload_grouping_lock = threading.Lock()
active_timers = {}
_watchdog_started = False
_watchdog_lock = threading.Lock()


def _get_cancel_window_seconds():
    try:
        return max(1, int(os.getenv("SMS_CANCEL_WINDOW_SECONDS", "15")))
    except ValueError:
        return 15


def _get_device_offline_threshold():
    try:
        return max(5, int(os.getenv("DEVICE_OFFLINE_THRESHOLD_SECONDS", "25")))
    except ValueError:
        return 25


def _get_mobile_gps_max_age_seconds():
    try:
        return max(5, int(os.getenv("MOBILE_GPS_MAX_AGE_SECONDS", "30")))
    except ValueError:
        return 30


def _get_mobile_gps_max_accuracy_meters():
    try:
        return max(1.0, float(os.getenv("MOBILE_GPS_MAX_ACCURACY_METERS", "100")))
    except ValueError:
        return 100.0


def _get_emergency_call_expiry_seconds():
    try:
        return max(15, int(os.getenv("EMERGENCY_CALL_EXPIRY_SECONDS", "120")))
    except ValueError:
        return 120


def _get_emergency_call_claim_timeout_seconds():
    try:
        return max(15, int(os.getenv("EMERGENCY_CALL_CLAIM_TIMEOUT_SECONDS", "45")))
    except ValueError:
        return 45


def _get_incident_token_expiry_hours():
    try:
        return max(1, int(os.getenv("INCIDENT_TOKEN_EXPIRY_HOURS", "48")))
    except ValueError:
        return 48


def _is_hardware_evidence_test_enabled():
    return (
        os.getenv("ENABLE_HARDWARE_EVIDENCE_TEST", "false").strip().lower() == "true"
        or bool(app.config.get("HARDWARE_EVIDENCE_TEST"))
    )


def _is_share_link_test_enabled():
    return (
        os.getenv("ENABLE_SHARE_LINK_TEST", "false").strip().lower() == "true"
        or os.getenv("ENABLE_CALL_WORKFLOW_TEST", "false").strip().lower() == "true"
        or _is_hardware_evidence_test_enabled()
        or bool(app.config.get("ENABLE_SHARE_LINK_TEST"))
        or bool(app.config.get("SKIP_SMS_FOR_CALL_TEST"))
    )


def _has_valid_coords(lat, lon):
    if lat is None or lon is None:
        return False
    s_lat = str(lat).strip()
    s_lon = str(lon).strip()
    if not s_lat or not s_lon:
        return False
    try:
        f_lat = float(s_lat)
        f_lon = float(s_lon)
    except (TypeError, ValueError):
        return False
    return math.isfinite(f_lat) and math.isfinite(f_lon) and (-90.0 <= f_lat <= 90.0) and (-180.0 <= f_lon <= 180.0)


def _validate_public_base_url(raw_url):
    if raw_url is None:
        return None, None
    cleaned = str(raw_url).strip().rstrip("/")
    if not cleaned:
        return None, None
    if any(ch.isspace() for ch in cleaned):
        return None, "Public base URL must not contain whitespace."
    try:
        parsed = urlparse(cleaned)
    except Exception:
        return None, "Invalid URL syntax."
    if parsed.scheme.lower() != "https":
        return None, "Public base URL must use HTTPS (https://...)."
    if not parsed.netloc or parsed.username or parsed.password:
        return None, "Invalid HTTPS host in public base URL."
    if parsed.path not in ("", "/") or parsed.query or parsed.fragment or parsed.params:
        return None, "Enter only the base HTTPS origin (e.g. https://xxxx.trycloudflare.com) without paths or query strings."
    host = (parsed.hostname or "").lower()
    if not host or host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
        return None, "Public base URL cannot point to a local hostname."
    try:
        ip_obj = ipaddress.ip_address(host)
        if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_reserved:
            return None, "Public base URL cannot use a private or loopback IP address."
    except ValueError:
        pass
    normalized = f"https://{parsed.netloc.lower()}"
    return normalized, None


# ==========================================
# SCOPE B AUTHENTICATION, SESSIONS & CSRF
# ==========================================
SESSION_COOKIE_NAME = "guardianpi_session"
_LOGIN_RATE_LOCK = threading.Lock()
_LOGIN_IP_FAILS = defaultdict(deque)


def _get_session_expiry_hours():
    try:
        return max(1, min(168, int(os.getenv("SESSION_EXPIRY_HOURS", "12"))))
    except ValueError:
        return 12


def _get_login_rate_limits():
    try:
        max_ip = max(3, int(os.getenv("LOGIN_RATE_LIMIT_MAX_ATTEMPTS", "10")))
    except ValueError:
        max_ip = 10
    try:
        window_s = max(60, int(os.getenv("LOGIN_RATE_LIMIT_WINDOW_SECONDS", "300")))
    except ValueError:
        window_s = 300
    return max_ip, window_s


def _is_local_auth_required():
    return (
        os.getenv("REQUIRE_LOCAL_AUTH", "false").strip().lower() == "true"
        or bool(app.config.get("REQUIRE_LOCAL_AUTH"))
    )


def _is_remote_request():
    """Return True if request arrived via gateway, Cloudflare/reverse proxy, or non-loopback host."""
    if request.headers.get("X-GuardianPi-Remote-Gateway") == "1":
        return True
    for hdr in ("CF-Connecting-IP", "CF-Ray", "X-Forwarded-For", "Forwarded"):
        if request.headers.get(hdr):
            return True
    remote_ip = (request.remote_addr or "").strip()
    if remote_ip and remote_ip not in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
        return True
    return False


def _is_https_context():
    if os.getenv("SESSION_COOKIE_SECURE", "").strip().lower() == "true":
        return True
    if request.is_secure:
        return True
    if request.headers.get("X-Forwarded-Proto", "").strip().lower() == "https":
        return True
    if request.headers.get("CF-Connecting-IP") or request.headers.get("CF-Ray"):
        return True
    return False


def _hash_password(password):
    salt = secrets.token_bytes(16)
    n, r, p = 16384, 8, 1
    dk = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=32)
    return f"scrypt${n}${r}${p}${salt.hex()}${dk.hex()}"


def _verify_password(password, stored_hash):
    if not password or not stored_hash or "$" not in stored_hash:
        return False
    try:
        parts = stored_hash.split("$")
        if len(parts) != 6 or parts[0] != "scrypt":
            return False
        n = int(parts[1])
        r = int(parts[2])
        p = int(parts[3])
        salt = bytes.fromhex(parts[4])
        expected = bytes.fromhex(parts[5])
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=len(expected))
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def _validate_username(raw_username):
    cleaned = str(raw_username or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_.-]{3,32}", cleaned):
        return None, "Username must be 3-32 characters (letters, digits, underscore, dot, hyphen)."
    return cleaned.lower(), None


def _validate_password_policy(password):
    if not isinstance(password, str):
        return "Password is required."
    if len(password) < 10 or len(password) > 128:
        return "Password must be between 10 and 128 characters."
    if password.strip() != password or not password.strip():
        return "Password cannot begin or end with whitespace."
    classes = sum([
        any(c.islower() for c in password),
        any(c.isupper() for c in password),
        any(c.isdigit() for c in password),
        any(not c.isalnum() for c in password),
    ])
    if classes < 2:
        return "Password must include at least two character types (letters, numbers, or symbols)."
    weak_words = ("password123", "1234567890", "guardianpi", "qwerty1234", "admin12345")
    if password.lower() in weak_words:
        return "Choose a stronger, non-default password."
    return None


def _hash_session_token(raw_token):
    return hashlib.sha256(str(raw_token).encode("utf-8")).hexdigest()


def _create_user_account(conn, username, password, role="RIDER_OPERATOR"):
    clean_user, u_err = _validate_username(username)
    if u_err:
        return None, u_err
    p_err = _validate_password_policy(password)
    if p_err:
        return None, p_err

    now_str = _now_str()
    pw_hash = _hash_password(password)
    existing = conn.execute("SELECT id FROM users WHERE LOWER(username) = ?", (clean_user,)).fetchone()
    if existing:
        return None, "An account with that username already exists."

    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO users (username, password_hash, role, is_active, failed_attempts, locked_until, created_at, updated_at)
        VALUES (?, ?, ?, 1, 0, NULL, ?, ?)
        """,
        (clean_user, pw_hash, role, now_str, now_str),
    )
    user_id = cursor.lastrowid
    _log_event(
        conn,
        None,
        "AUTH_USER_CREATED",
        f"Scope B operator account '{clean_user}' created.",
        status="info",
        source="SYSTEM",
        timestamp=now_str,
    )
    return {"id": user_id, "username": clean_user, "role": role}, None


def _get_login_client_ip():
    return (
        (request.headers.get("CF-Connecting-IP") or "").strip()
        or (request.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
        or (request.remote_addr or "unknown").strip()
    )


def _is_login_ip_rate_limited(client_ip):
    max_attempts, window_s = _get_login_rate_limits()
    now_mono = time.monotonic()
    with _LOGIN_RATE_LOCK:
        bucket = _LOGIN_IP_FAILS[client_ip]
        while bucket and now_mono - bucket[0] > window_s:
            bucket.popleft()
        return len(bucket) >= max_attempts


def _record_login_ip_failure(client_ip):
    _, window_s = _get_login_rate_limits()
    now_mono = time.monotonic()
    with _LOGIN_RATE_LOCK:
        bucket = _LOGIN_IP_FAILS[client_ip]
        while bucket and now_mono - bucket[0] > window_s:
            bucket.popleft()
        bucket.append(now_mono)


def _clear_login_ip_failures(client_ip):
    with _LOGIN_RATE_LOCK:
        _LOGIN_IP_FAILS.pop(client_ip, None)


def _resolve_auth_session(conn):
    """
    Validate cookie session against user_sessions & users tables.
    Returns (session_dict, reason_code) where reason_code in
    ('VALID', 'NO_SESSION', 'INVALID_SESSION', 'LOGGED_OUT', 'SESSION_EXPIRED', 'USER_DISABLED').
    """
    raw_cookie = (request.cookies.get(SESSION_COOKIE_NAME) or "").strip()
    if not raw_cookie or len(raw_cookie) < 20:
        return None, "NO_SESSION"

    sess_hash = _hash_session_token(raw_cookie)
    row = conn.execute(
        """
        SELECT s.*, u.username, u.role, u.is_active
        FROM user_sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.session_hash = ?
        """,
        (sess_hash,),
    ).fetchone()
    if not row:
        return None, "INVALID_SESSION"

    sess = dict(row)
    if not sess.get("is_active"):
        return None, "USER_DISABLED"
    if int(sess.get("revoked") or 0) != 0:
        return None, "LOGGED_OUT"

    exp_dt = _parse_dt(sess.get("expires_at"))
    if not exp_dt or exp_dt <= _now():
        return None, "SESSION_EXPIRED"

    conn.execute("UPDATE user_sessions SET last_seen_at = ? WHERE id = ?", (_now_str(), sess["id"]))
    conn.commit()
    return sess, "VALID"


def _set_session_cookie(resp, raw_session, max_age_seconds):
    resp.set_cookie(
        SESSION_COOKIE_NAME,
        raw_session,
        max_age=max_age_seconds,
        httponly=True,
        secure=_is_https_context(),
        samesite="Lax",
        path="/",
    )


def _clear_session_cookie(resp):
    resp.set_cookie(
        SESSION_COOKIE_NAME,
        "",
        max_age=0,
        expires=0,
        httponly=True,
        secure=_is_https_context(),
        samesite="Lax",
        path="/",
    )


_LOCAL_ONLY_EXACT_PATHS = {
    "/api/auth/setup",
    "/api/simulate-accident",
    "/api/location/status",
    "/api/location/rotate-token",
    "/api/location/public-url",
    "/api/location/public-url/check",
    "/api/test/incident-share-link",
    "/api/test/call-workflow",
    "/api/images",
    "/api/hospitals",
}

_HARDWARE_LAN_PATHS = {
    "/api/accidents/register",
    "/upload",
    "/api/device/heartbeat",
}

_PUBLIC_TUNNEL_BLOCKED_PATTERNS = (
    re.compile(r"^/api/accidents/\d+/share-link$"),
    re.compile(r"^/api/accidents/\d+/revoke-share-tokens$"),
    re.compile(r"^/api/accidents/\d+/silence-buzzer$"),
)

_SCOPE_B_OPERATOR_POST_PATTERNS = (
    re.compile(r"^/api/accidents/\d+/acknowledge$"),
    re.compile(r"^/api/accidents/\d+/assistance-arranged$"),
    re.compile(r"^/api/accidents/\d+/resolve$"),
    re.compile(r"^/api/accidents/\d+/verify-sms$"),
    re.compile(r"^/api/accidents/\d+/cancel$"),
    re.compile(r"^/api/accidents/\d+/send-sos$"),
    re.compile(r"^/api/accidents/\d+/images$"),
    re.compile(r"^/api/accidents/\d+/analyze-severity$"),
    re.compile(r"^/api/accidents/\d+/severity-override$"),
)


def _is_scope_b_protected_path(path):
    if path in ("/api/stats", "/api/accidents", "/api/device/status", "/api/logs"):
        return True
    if path.startswith("/images/"):
        return True
    if re.fullmatch(r"/api/accidents/\d+(/hospitals)?", path):
        return True
    if any(p.fullmatch(path) for p in _SCOPE_B_OPERATOR_POST_PATTERNS):
        return True
    return False


@app.before_request
def _enforce_access_scopes_and_csrf():
    if request.method == "OPTIONS":
        return None

    path = request.path
    is_remote = _is_remote_request()
    via_tunnel_or_gw = bool(
        request.headers.get("X-GuardianPi-Remote-Gateway") == "1"
        or request.headers.get("CF-Connecting-IP")
        or request.headers.get("CF-Ray")
    )

    # 1. Hardware LAN endpoints cannot be called over public tunnel/gateway
    if path in _HARDWARE_LAN_PATHS and via_tunnel_or_gw:
        return jsonify({"success": False, "error": "Forbidden: hardware endpoint is restricted to local LAN."}), 403

    # 2. Local-only admin/setup/test/simulation endpoints are never available remotely
    if is_remote and (
        path in _LOCAL_ONLY_EXACT_PATHS or any(p.fullmatch(path) for p in _PUBLIC_TUNNEL_BLOCKED_PATTERNS)
    ):
        return jsonify({"success": False, "error": "Forbidden: administrative action restricted to local operator access."}), 403

    # 3. Protected Scope B dashboard endpoints require authenticated server-side session when remote (or REQUIRE_LOCAL_AUTH)
    requires_session = (is_remote or _is_local_auth_required()) and _is_scope_b_protected_path(path)
    is_state_changing_auth_action = request.method in ("POST", "PUT", "PATCH", "DELETE") and (
        path == "/api/auth/logout" or any(p.fullmatch(path) for p in _SCOPE_B_OPERATOR_POST_PATTERNS)
    )

    if not requires_session and not (is_state_changing_auth_action and request.cookies.get(SESSION_COOKIE_NAME)):
        return None

    conn = get_db_connection(database.DB_FILE)
    try:
        sess, reason = _resolve_auth_session(conn)
    finally:
        conn.close()

    if not sess:
        if requires_session:
            msg = "Session expired. Please sign in again." if reason == "SESSION_EXPIRED" else "Authentication required."
            resp = jsonify({"success": False, "authenticated": False, "reason": reason, "error": msg})
            resp.status_code = 401
            if reason in ("LOGGED_OUT", "SESSION_EXPIRED", "INVALID_SESSION", "USER_DISABLED"):
                _clear_session_cookie(resp)
            return resp
        return None

    # Enforce CSRF token for authenticated state-changing requests (logout & operator actions)
    if is_state_changing_auth_action:
        supplied_csrf = (request.headers.get("X-CSRF-Token") or "").strip()
        if not supplied_csrf or not hmac.compare_digest(supplied_csrf, sess.get("csrf_token") or ""):
            return jsonify({"success": False, "error": "CSRF validation failed or missing X-CSRF-Token header."}), 403

    return None


def _get_trusted_public_base_url(conn=None):
    close_conn = False
    raw_val = ""
    if conn is None:
        conn = get_db_connection(database.DB_FILE)
        close_conn = True
    try:
        row = conn.execute(
            "SELECT value FROM system_runtime_config WHERE key = 'PUBLIC_BASE_URL'"
        ).fetchone()
        if row and row["value"]:
            raw_val = row["value"]
    finally:
        if close_conn:
            conn.close()

    if not raw_val:
        raw_val = os.getenv("PUBLIC_BASE_URL", "").strip()
    valid_url, _ = _validate_public_base_url(raw_val)
    return valid_url


def _probe_public_base_url_reachability(public_url):
    if not public_url:
        return {"reachable": False, "status_code": None, "error": "Public HTTPS URL is not configured."}
    try:
        resp = requests.get(
            f"{public_url}/api/gateway/health",
            headers={"User-Agent": "GuardianPi/2.0", "Accept": "application/json"},
            timeout=5,
        )
        if resp.status_code == 200:
            data = resp.json() if "application/json" in resp.headers.get("Content-Type", "") else {}
            if data.get("gateway") == "restricted":
                return {"reachable": True, "status_code": 200, "error": None}
        return {
            "reachable": False,
            "status_code": resp.status_code,
            "error": f"Gateway health probe returned HTTP {resp.status_code}.",
        }
    except requests.RequestException as exc:
        return {"reachable": False, "status_code": None, "error": f"Public tunnel unreachable: {exc}"}


def _hash_incident_token(raw_token):
    return hashlib.sha256(str(raw_token).encode("utf-8")).hexdigest()


def _is_server_auto_call_enabled():
    return os.getenv("AUTO_EMERGENCY_CALL_ENABLED", "true").strip().lower() == "true"


_FORBIDDEN_PUBLIC_EMERGENCY_NUMBERS = {"100", "101", "102", "108", "112", "911", "999", "000"}


def _validate_emergency_phone_number(raw_number):
    if not raw_number or not isinstance(raw_number, str):
        return None, "Emergency contact number is not configured."
    cleaned = re.sub(r"[\s\-().]", "", raw_number.strip())
    if not re.match(r"^\+?\d{7,15}$", cleaned):
        return None, "Configured emergency contact number has an invalid dialable format."
    digits_only = cleaned.lstrip("+")
    if digits_only in _FORBIDDEN_PUBLIC_EMERGENCY_NUMBERS:
        return None, "Automatic calling to public emergency short codes is prohibited."
    return cleaned, None


def _get_twilio_config():
    return {
        "account_sid": os.getenv("TWILIO_ACCOUNT_SID", "").strip(),
        "auth_token": os.getenv("TWILIO_AUTH_TOKEN", "").strip(),
        "from_number": os.getenv("TWILIO_PHONE_NUMBER", "").strip(),
        "to_number": os.getenv("DESTINATION_PHONE_NUMBER", "").strip(),
    }


def _create_twilio_client():
    cfg = _get_twilio_config()
    if not cfg["account_sid"] or not cfg["auth_token"]:
        return None
    try:
        return Client(cfg["account_sid"], cfg["auth_token"])
    except Exception as exc:
        print(f"[Twilio] Warning: Could not initialize Twilio client: {exc}")
        return None


twilio_client = _create_twilio_client()


def get_twilio_client():
    """Return active Twilio client (re-initializing if env vars were set later)."""
    global twilio_client
    if twilio_client is not None:
        return twilio_client
    twilio_client = _create_twilio_client()
    return twilio_client


# Initialize SQLite database (non-destructive migration)
init_db(database.DB_FILE, SAVE_FOLDER)


# ==========================================
# HELPER FUNCTIONS
# ==========================================
def _now():
    return datetime.now()


def _now_str():
    return _now().strftime("%Y-%m-%d %H:%M:%S")


def _parse_dt(ts_str):
    if not ts_str:
        return None
    try:
        return datetime.strptime(ts_str.split(".")[0], "%Y-%m-%d %H:%M:%S")
    except Exception:
        return None


def _safe_float(val):
    if val is None or val == "":
        return None
    try:
        num = float(val)
        if math.isnan(num) or math.isinf(num):
            return None
        return round(num, 3)
    except (TypeError, ValueError):
        return None


def _safe_coord(val):
    if val is None or val == "":
        return None
    try:
        num = float(val)
        if math.isnan(num) or math.isinf(num):
            return None
        return round(num, 7)
    except (TypeError, ValueError):
        return None


def _safe_int(val):
    if val is None or val == "":
        return None
    try:
        return int(val)
    except (TypeError, ValueError):
        return None


_PHONE_PATTERN = re.compile(r"(?<!\w)(\+?\d[\d\-\s]{6,}\d)(?!\w)")
_SID_PATTERN = re.compile(r"\b(SM[0-9a-zA-Z_]{8,}|AC[0-9a-zA-Z_]{8,})\b")


def _mask_phone_number(num_str):
    digits = re.sub(r"[\s\-]", "", num_str or "")
    if len(digits) <= 4:
        return "****"
    prefix = digits[:3] if digits.startswith("+") else digits[:2]
    masked_len = max(2, len(digits) - len(prefix) - 4)
    return f"{prefix}{'*' * masked_len}{digits[-4:]}"


def _mask_sensitive_text(text):
    if not text:
        return text
    masked = _PHONE_PATTERN.sub(lambda m: _mask_phone_number(m.group(1)), text)
    masked = _SID_PATTERN.sub(lambda m: f"{m.group(1)[:4]}****{m.group(1)[-4:]}", masked)
    return masked


def _serialize_log(row):
    item = dict(row)
    item["description"] = _mask_sensitive_text(item.get("description", ""))
    return item


def _log_event(conn, accident_id, event_type, description, status="info", source="SYSTEM", timestamp=None):
    ts = timestamp or _now_str()
    conn.execute(
        "INSERT INTO event_logs (accident_id, timestamp, event_type, description, status, source) VALUES (?, ?, ?, ?, ?, ?)",
        (accident_id, ts, event_type, _mask_sensitive_text(description), status, source),
    )


def _fetch_accident_images(cursor, accident_id):
    cursor.execute(
        "SELECT id, filename, timestamp, source FROM images WHERE accident_id = ? ORDER BY id ASC",
        (accident_id,),
    )
    return [
        {
            "id": r["id"],
            "filename": r["filename"],
            "timestamp": r["timestamp"],
            "source": r["source"] if "source" in r.keys() and r["source"] else "ESP32_CAM",
            "url": f"/images/{r['filename']}",
        }
        for r in cursor.fetchall()
    ]


def _serialize_severity_assessment(row):
    findings = {}
    image_ids = []
    try:
        if row["findings_json"]:
            findings = json.loads(row["findings_json"])
    except Exception:
        findings = {}
    try:
        if row["image_ids_json"]:
            image_ids = json.loads(row["image_ids_json"])
    except Exception:
        image_ids = []
    return {
        "id": row["id"],
        "accident_id": row["accident_id"],
        "incident_id": row["incident_id"],
        "severity_level": row["severity_level"],
        "recommended_action": row["recommended_action"],
        "recommended_facility_type": row["recommended_facility_type"],
        "confidence": row["confidence"],
        "summary": row["summary"],
        "findings": findings,
        "sensor_floor_applied": bool(row["sensor_floor_applied"]),
        "model_name": row["model_name"],
        "provider": row["provider"],
        "source": row["source"],
        "trigger_reason": row["trigger_reason"],
        "image_ids": image_ids,
        "latency_ms": row["latency_ms"],
        "error_message": row["error_message"],
        "created_at": row["created_at"],
    }


def _fetch_severity_assessments(cursor, accident_id):
    cursor.execute(
        "SELECT * FROM severity_assessments WHERE accident_id = ? ORDER BY id DESC LIMIT 20",
        (accident_id,),
    )
    return [_serialize_severity_assessment(r) for r in cursor.fetchall()]


def _serialize_accident(acc_row, images=None, timeline=None, call_request=None, severity_assessments=None):
    acc = dict(acc_row)
    acc["is_simulated"] = bool(acc.get("is_simulated", 0))
    if _has_valid_coords(acc.get("latitude"), acc.get("longitude")):
        acc["maps_url"] = f"https://www.google.com/maps?q={acc['latitude']},{acc['longitude']}"
    else:
        acc["latitude"] = None
        acc["longitude"] = None
        acc["maps_url"] = None
    acc["server_time"] = _now_str()

    if not acc.get("call_status"):
        acc["call_status"] = "SKIPPED_SIMULATION" if acc["is_simulated"] else "UNKNOWN"

    sev_level = acc.get("severity_level") or "UNASSESSED"
    acc["severity_level"] = sev_level
    acc["severity_sensor_floor_applied"] = bool(acc.get("severity_sensor_floor_applied", 0))
    acc["severity_is_fallback"] = sev_level == "FAILED_FALLBACK"
    img_count = len(images) if images is not None else int(acc.get("images_count") or 0)
    sev_img_count = int(acc.get("severity_images_count") or 0)
    acc["severity_stale"] = bool(
        sev_level in ("MEDIUM", "HIGH", "FAILED_FALLBACK") and img_count > sev_img_count
    )

    remaining_seconds = 0
    if acc.get("sms_status") == "PENDING" and acc.get("status") == "ACTIVE":
        deadline_dt = _parse_dt(acc.get("cancel_deadline"))
        if deadline_dt:
            diff = (deadline_dt - _now()).total_seconds()
            remaining_seconds = max(0, int(math.ceil(diff)))
    acc["remaining_cancel_seconds"] = remaining_seconds

    if call_request is not None:
        acc["call_request"] = call_request
    if images is not None:
        acc["images"] = images
    if timeline is not None:
        acc["timeline"] = timeline
    if severity_assessments is not None:
        acc["severity_assessments"] = severity_assessments
    return acc


def _map_twilio_status(raw_status):
    status_lower = (raw_status or "").strip().lower()
    if status_lower == "delivered":
        return "DELIVERED"
    if status_lower in ("failed", "undelivered", "canceled"):
        return "FAILED"
    if status_lower in ("queued", "accepted", "sending", "sent", "scheduled"):
        return "SUBMITTED"
    return "SUBMITTED"


_GSM7_BASIC_AND_EXT = set(
    "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?"
    "¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"
    "^{}\\[~]|€"
)
_TWILIO_TRIAL_PREFIX_LEN = 38


def _sanitize_gsm7(text):
    """Ensure text contains only GSM-7 compatible ASCII characters."""
    if not text:
        return ""
    cleaned = []
    for ch in str(text):
        if ch in _GSM7_BASIC_AND_EXT and ord(ch) < 128:
            cleaned.append(ch)
        elif ch in ("—", "–"):
            cleaned.append("-")
        elif ch in ("’", "‘"):
            cleaned.append("'")
        elif ch in ("“", "”"):
            cleaned.append('"')
    return "".join(cleaned)


def _estimate_sms_segments(body, include_trial_prefix=True):
    """Estimate GSM-7 character length and SMS segment count."""
    text = body or ""
    is_gsm7 = all(ch in _GSM7_BASIC_AND_EXT for ch in text)
    total_len = len(text) + (_TWILIO_TRIAL_PREFIX_LEN if include_trial_prefix else 0)
    if is_gsm7:
        single_limit, multi_limit = 160, 153
    else:
        single_limit, multi_limit = 70, 67
    segments = 1 if total_len <= single_limit else math.ceil(total_len / multi_limit)
    return {
        "body_length": len(text),
        "trial_total_length": total_len,
        "estimated_segments": segments,
        "is_gsm7": is_gsm7,
    }


def _build_emergency_sms(acc, share_url=None):
    vehicle_id = _sanitize_gsm7(acc.get("vehicle_id") or VEHICLE_ID).strip() or VEHICLE_ID
    has_coords = _has_valid_coords(acc.get("latitude"), acc.get("longitude"))
    lat = _sanitize_gsm7(acc.get("latitude") or "").strip() if has_coords else ""
    lon = _sanitize_gsm7(acc.get("longitude") or "").strip() if has_coords else ""
    loc_source = acc.get("location_source") or "LOCATION_UNAVAILABLE"

    accel_g = acc.get("accel_g")
    impact_str = f"{float(accel_g):.2f} g" if accel_g is not None else "N/A"

    if has_coords:
        maps_link = f"https://maps.google.com/?q={lat},{lon}"
        if loc_source in ("MOBILE_GPS", "EXPLICIT_COORDINATES"):
            location_line = f"Location: {maps_link}"
        elif loc_source == "LAST_KNOWN_GPS":
            raw_ts = str(acc.get("location_timestamp") or acc.get("location_received_at") or "").strip()
            ts_short = _sanitize_gsm7(raw_ts[5:16] if len(raw_ts) >= 16 else raw_ts).strip()
            if ts_short:
                location_line = f"Last Known ({ts_short}): {maps_link}"
            else:
                location_line = f"Last Known Loc: {maps_link}"
        else:
            location_line = f"Demo Location (Approx): {maps_link}"
    else:
        location_line = "Location: Unavailable (No GPS fix)"

    sim_prefix = "[SIM] " if acc.get("is_simulated") else ""
    sev_level = str(acc.get("severity_level") or "").upper()
    rec_action = str(acc.get("recommended_action") or "").upper()
    if sev_level == "HIGH":
        header_line = f"{sim_prefix}GuardianPi SOS [HIGH]: Severe crash detected."
        severity_line = "Severity: HIGH - ER/Ambulance"
    elif sev_level == "MEDIUM":
        header_line = f"{sim_prefix}GuardianPi Alert [MEDIUM]: Crash detected."
        action_txt = "Police/Check" if rec_action == "POLICE_STATION" else "Trauma Clinic"
        severity_line = f"Severity: MEDIUM - {action_txt}"
    elif sev_level == "FAILED_FALLBACK":
        header_line = f"{sim_prefix}GuardianPi SOS [HIGH*]: Possible crash detected."
        severity_line = "Severity: HIGH (fail-safe)"
    else:
        header_line = f"{sim_prefix}GuardianPi SOS: Possible accident detected."
        severity_line = None

    vehicle_line = f"Vehicle: {vehicle_id}"
    impact_line = f"Impact: {impact_str}"
    footer_line = "Please contact the rider immediately."

    safe_share_url = _sanitize_gsm7(share_url).strip() if share_url else ""
    base_lines = [header_line]
    if severity_line:
        base_lines.append(severity_line)
    base_lines.extend([vehicle_line, impact_line, location_line])

    if safe_share_url:
        share_line = f"Incident: {safe_share_url}"
        candidates = [
            "\n".join(base_lines + [share_line, footer_line]),
            "\n".join(base_lines + [share_line, "Contact rider immediately."]),
            "\n".join([header_line, vehicle_line, impact_line, location_line, share_line, "Contact rider immediately."]),
            "\n".join([f"{sim_prefix}GuardianPi SOS: Accident alert.", vehicle_line, impact_line, location_line, share_line, "Contact rider immediately."]),
        ]
        for cand in candidates:
            body = _sanitize_gsm7(cand)
            if _estimate_sms_segments(body, include_trial_prefix=True)["estimated_segments"] <= 3:
                return body
        # Fallback without share URL if an unusually long custom domain would push over 3 segments

    body = _sanitize_gsm7("\n".join(base_lines + [footer_line]))

    # Enforce <= 200-char baseline target without ever truncating Google Maps URL
    if len(body) > 200:
        body = _sanitize_gsm7("\n".join(base_lines + ["Contact rider immediately."]))

    if len(body) > 200:
        short_header = f"{sim_prefix}GuardianPi SOS: Accident alert."
        body = _sanitize_gsm7("\n".join([short_header, vehicle_line, impact_line, location_line, "Contact rider immediately."]))

    return body


def _create_incident_access_token(
    conn,
    acc,
    token_purpose="SMS_EMERGENCY",
    now_str=None,
    expiry_hours=None,
):
    """
    Generate a 128-bit random read-only token scoped to a single non-cancelled accident.
    Stores ONLY the SHA-256 token_hash in SQLite and never logs the raw token.
    """
    if acc.get("status") == "CANCELLED" or acc.get("sms_status") == "CANCELLED":
        return None, None
    now_dt = _now()
    ts = now_str or now_dt.strftime("%Y-%m-%d %H:%M:%S")
    ttl_hours = expiry_hours if expiry_hours is not None else _get_incident_token_expiry_hours()
    expires_at = (now_dt + timedelta(hours=ttl_hours)).strftime("%Y-%m-%d %H:%M:%S")

    raw_token = secrets.token_urlsafe(16)  # 128 bits entropy (22 URL-safe chars)
    token_hash = _hash_incident_token(raw_token)
    conn.execute(
        """
        INSERT INTO incident_access_tokens (
            token_hash, accident_id, created_at, expires_at, revoked, token_purpose
        )
        VALUES (?, ?, ?, ?, 0, ?)
        """,
        (token_hash, acc["id"], ts, expires_at, token_purpose),
    )
    _log_event(
        conn,
        acc["id"],
        "INCIDENT_SHARE_TOKEN_ISSUED",
        f"Scoped read-only incident share token issued for {acc['incident_id']} ({token_purpose}, expires {expires_at}).",
        status="info",
        source="SYSTEM",
        timestamp=ts,
    )
    return raw_token, expires_at


def _revoke_incident_tokens(conn, accident_id, reason="Operator revoked shared links", now_str=None):
    ts = now_str or _now_str()
    cursor = conn.cursor()
    cursor.execute(
        """
        UPDATE incident_access_tokens
        SET revoked = 1, revoked_at = ?
        WHERE accident_id = ? AND revoked = 0
        """,
        (ts, accident_id),
    )
    return cursor.rowcount


def _resolve_valid_shared_token(conn, raw_token):
    if not raw_token or not re.fullmatch(r"[A-Za-z0-9_-]{16,64}", str(raw_token)):
        return None, None, "Invalid or malformed incident access link.", 404

    token_hash = _hash_incident_token(raw_token)
    cursor = conn.cursor()
    cursor.execute(
        """
        SELECT t.*, a.id AS acc_pk
        FROM incident_access_tokens t
        JOIN accidents a ON a.id = t.accident_id
        WHERE t.token_hash = ?
        """,
        (token_hash,),
    )
    tok_row = cursor.fetchone()
    if not tok_row:
        return None, None, "Incident link is invalid or does not exist.", 404
    if tok_row["revoked"]:
        return None, None, "This incident access link has been revoked.", 403
    if tok_row["expires_at"] <= _now_str():
        return None, None, "This incident access link has expired.", 410

    cursor.execute("SELECT * FROM accidents WHERE id = ?", (tok_row["accident_id"],))
    acc_row = cursor.fetchone()
    if not acc_row:
        return None, None, "Associated incident record was not found.", 404
    if acc_row["status"] == "CANCELLED":
        return None, None, "This emergency alert was cancelled.", 403

    return dict(acc_row), dict(tok_row), None, 200


def _serialize_shared_incident(acc, images, raw_token, tok_row):
    sms_st = acc.get("sms_status") or "UNKNOWN"
    if sms_st == "DELIVERED":
        sms_note = "Emergency SMS delivery confirmed by Twilio."
    elif sms_st == "SUBMITTED":
        sms_note = "Emergency SMS submitted to Twilio carrier queue; handset delivery not yet verified."
    elif sms_st == "SKIPPED_TEST_MODE":
        sms_note = "SMS suppressed in isolated credit-free test mode."
    elif sms_st == "SKIPPED_SIMULATION":
        sms_note = "SMS skipped for simulated incident."
    elif sms_st == "FAILED":
        sms_note = "Emergency SMS dispatch failed."
    else:
        sms_note = f"SMS status: {sms_st}."

    call_st = acc.get("call_status") or "UNKNOWN"
    if call_st == "CALL_INITIATED":
        call_note = "SIM call intent launched from companion phone; recipient pickup/answer is not verified."
    elif call_st == "CLAIMED":
        call_note = "Companion phone claimed call request and is initiating the SIM dialer."
    elif call_st == "PENDING":
        call_note = "SIM call request queued for paired Android companion."
    elif call_st == "FAILED":
        call_note = acc.get("call_error") or "Automatic SIM call failed."
    elif call_st == "USER_INTERACTION_REQUIRED":
        call_note = acc.get("call_error") or "User tap required on emergency notification (Android restricted background/locked call launch)."
    elif call_st == "NOTIFICATION_TAPPED":
        call_note = "User tapped the emergency notification; revalidating call request with backend."
    elif call_st == "CALL_BLOCKED":
        call_note = acc.get("call_error") or "Automatic call launch was blocked by Android background policy."
    elif call_st == "PERMISSION_UNAVAILABLE":
        call_note = acc.get("call_error") or "CALL_PHONE permission missing on companion phone."
    elif call_st == "EXPIRED":
        call_note = "Call request expired before an active companion phone claimed it."
    elif call_st == "DISABLED":
        call_note = "Automatic SIM calling was disabled in companion or server settings."
    elif call_st == "SKIPPED_TEST_MODE":
        call_note = acc.get("call_error") or "Skipped - Test Mode: automatic SIM calling was intentionally suppressed."
    elif call_st == "SKIPPED_SIMULATION":
        call_note = "SIM calling skipped for simulated incident."
    else:
        call_note = "SIM call status unavailable."

    has_coords = _has_valid_coords(acc.get("latitude"), acc.get("longitude"))
    lat_out = acc.get("latitude") if has_coords else None
    lon_out = acc.get("longitude") if has_coords else None
    maps_out = f"https://www.google.com/maps?q={lat_out},{lon_out}" if has_coords else None

    return {
        "incident_id": acc.get("incident_id"),
        "timestamp": acc.get("timestamp"),
        "vehicle_id": acc.get("vehicle_id"),
        "status": acc.get("status"),
        "is_simulated": bool(acc.get("is_simulated", 0)),
        "latitude": lat_out,
        "longitude": lon_out,
        "location_name": acc.get("location_name"),
        "location_source": acc.get("location_source") or ("STATIC_DEMO_FALLBACK" if has_coords else "LOCATION_UNAVAILABLE"),
        "location_accuracy_m": acc.get("location_accuracy_m"),
        "location_timestamp": acc.get("location_timestamp"),
        "location_fallback_reason": acc.get("location_fallback_reason"),
        "maps_url": maps_out,
        "accel_g": acc.get("accel_g"),
        "accel_ms2": acc.get("accel_ms2"),
        "gyro_dps": acc.get("gyro_dps"),
        "tilt_deg": acc.get("tilt_deg"),
        "impact_delta_g": acc.get("impact_delta_g"),
        "trigger_reason": acc.get("trigger_reason"),
        "sensor_data_source": acc.get("sensor_data_source"),
        "sms_status": sms_st,
        "sms_status_note": sms_note,
        "call_status": call_st,
        "call_recipient_masked": acc.get("call_recipient_masked"),
        "call_initiated_at": acc.get("call_initiated_at"),
        "call_status_note": call_note,
        "severity_level": acc.get("severity_level") or "UNASSESSED",
        "severity_summary": acc.get("severity_summary"),
        "recommended_action": acc.get("recommended_action"),
        "recommended_facility_type": acc.get("recommended_facility_type") or "hospital",
        "severity_analyzed_at": acc.get("severity_analyzed_at"),
        "severity_is_fallback": (acc.get("severity_level") or "") == "FAILED_FALLBACK",
        "images_count": len(images),
        "images": [
            {
                "id": img["id"],
                "timestamp": img["timestamp"],
                "url": f"/api/shared-incidents/{raw_token}/images/{img['id']}",
            }
            for img in images
        ],
        "expires_at": tok_row.get("expires_at"),
        "server_time": _now_str(),
        "read_only": True,
    }


def _schedule_sms_timer(accident_id, delay_seconds):
    with sms_dispatch_lock:
        old_timer = active_timers.pop(accident_id, None)
        if old_timer:
            old_timer.cancel()

        timer = threading.Timer(delay_seconds, _auto_dispatch_sms_if_pending, args=[accident_id])
        timer.daemon = True
        active_timers[accident_id] = timer
        timer.start()


def _cancel_active_timer(accident_id):
    timer = active_timers.pop(accident_id, None)
    if timer:
        timer.cancel()


_severity_lock = threading.Lock()
_severity_timers = {}
_severity_running = set()


def _persist_severity_result(accident_id, result, trigger_reason="AUTO_UPLOAD", is_override=False):
    """Save a severity assessment row and update the parent accident record atomically."""
    now_str = _now_str()
    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        acc_row = cursor.fetchone()
        if not acc_row:
            return None, False
        acc = dict(acc_row)
        incident_id = acc["incident_id"]
        images_count = int(acc.get("images_count") or 0)
        image_ids = result.get("image_ids") or []
        analyzed_count = len(image_ids) if image_ids else images_count

        sev_level = result["severity_level"]
        rec_action = result["recommended_action"]
        rec_fac = result["recommended_facility_type"]
        conf = result.get("confidence")
        summary = result.get("summary")
        findings_json = json.dumps(result.get("findings") or {})
        floor_applied = 1 if result.get("sensor_floor_applied") else 0
        model_name = result.get("model_name")
        provider = result.get("provider")
        source = result.get("source") or ("OPERATOR_OVERRIDE" if is_override else "AI_VISION")
        latency_ms = int(result.get("latency_ms") or 0)
        err_msg = result.get("error_message")

        cursor.execute(
            """
            INSERT INTO severity_assessments (
                accident_id, incident_id, severity_level, recommended_action,
                recommended_facility_type, confidence, summary, findings_json,
                sensor_floor_applied, model_name, provider, source,
                trigger_reason, image_ids_json, latency_ms, error_message, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                accident_id,
                incident_id,
                sev_level,
                rec_action,
                rec_fac,
                conf,
                summary,
                findings_json,
                floor_applied,
                model_name,
                provider,
                source,
                trigger_reason,
                json.dumps(image_ids),
                latency_ms,
                err_msg,
                now_str,
            ),
        )
        cursor.execute(
            """
            UPDATE accidents
            SET severity_level = ?,
                severity_source = ?,
                severity_confidence = ?,
                severity_summary = ?,
                recommended_action = ?,
                recommended_facility_type = ?,
                severity_model = ?,
                severity_analyzed_at = ?,
                severity_error = ?,
                severity_images_count = ?,
                severity_sensor_floor_applied = ?
            WHERE id = ?
            """,
            (
                sev_level,
                source,
                conf,
                summary,
                rec_action,
                rec_fac,
                model_name,
                now_str,
                err_msg,
                analyzed_count if not is_override else int(acc.get("severity_images_count") or images_count),
                floor_applied,
                accident_id,
            ),
        )

        if is_override:
            _log_event(
                conn,
                accident_id,
                "SEVERITY_OVERRIDDEN",
                f"Operator overrode severity for {incident_id} to {sev_level} ({rec_action}). {summary or ''}".strip(),
                status="warning" if sev_level == "MEDIUM" else "danger",
                source="OPERATOR_MANUAL",
                timestamp=now_str,
            )
        elif result.get("is_fallback"):
            _log_event(
                conn,
                accident_id,
                "SEVERITY_FAILED_FALLBACK",
                f"Severity check failed for {incident_id} ({err_msg}). Failing safe to HIGH / EMERGENCY_HOSPITAL.",
                status="warning",
                source="SYSTEM",
                timestamp=now_str,
            )
        else:
            ev_status = "danger" if sev_level == "HIGH" else "warning"
            _log_event(
                conn,
                accident_id,
                "SEVERITY_CLASSIFIED",
                f"Severity assessed as {sev_level} ({rec_action}) for {incident_id} using {len(image_ids)} photo(s) [{provider}/{model_name}]. {summary or ''}".strip(),
                status=ev_status,
                source="AI_SEVERITY",
                timestamp=now_str,
            )
            if floor_applied and result.get("sensor_floor_reason"):
                _log_event(
                    conn,
                    accident_id,
                    "SEVERITY_SENSOR_FLOOR_APPLIED",
                    f"Sensor safety floor applied for {incident_id}: {result['sensor_floor_reason']}",
                    status="danger",
                    source="SYSTEM",
                    timestamp=now_str,
                )

        should_fast_track = (
            not bool(acc.get("is_simulated"))
            and acc.get("status") == "ACTIVE"
            and acc.get("sms_status") == "PENDING"
            and not result.get("is_fallback")
            and sev_level == "HIGH"
            and severity_analyzer.is_high_skips_cancel_window()
        )
        conn.commit()
        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        updated_acc = dict(cursor.fetchone())
        return updated_acc, should_fast_track
    finally:
        conn.close()


def run_severity_analysis_sync(accident_id, trigger_reason="AUTO_UPLOAD"):
    """Run photo + sensor severity analysis synchronously and fast-track HIGH incidents."""
    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        acc_row = cursor.fetchone()
        if not acc_row:
            return None
        acc = dict(acc_row)
        images = _fetch_accident_images(cursor, accident_id)
        now_str = _now_str()
        cursor.execute(
            "UPDATE accidents SET severity_level = 'PENDING', severity_error = NULL WHERE id = ?",
            (accident_id,),
        )
        _log_event(
            conn,
            accident_id,
            "SEVERITY_ANALYSIS_STARTED",
            f"Running severity check on {len(images)} photo(s) for {acc['incident_id']} ({trigger_reason}).",
            status="info",
            source="AI_SEVERITY",
            timestamp=now_str,
        )
        conn.commit()
    finally:
        conn.close()

    result = severity_analyzer.analyze_incident_severity(
        acc, images, SAVE_FOLDER, trigger_reason=trigger_reason
    )
    updated_acc, should_fast_track = _persist_severity_result(
        accident_id, result, trigger_reason=trigger_reason, is_override=False
    )
    if should_fast_track:
        _dispatch_sms_for_accident(accident_id, trigger_source="SEVERITY_HIGH_FAST_TRACK")
    return updated_acc


def _run_severity_worker(accident_id, trigger_reason="AUTO_UPLOAD"):
    with _severity_lock:
        _severity_timers.pop(accident_id, None)
        if accident_id in _severity_running:
            return
        _severity_running.add(accident_id)
    try:
        run_severity_analysis_sync(accident_id, trigger_reason=trigger_reason)
    except Exception as exc:
        print(f"[Severity] Background worker error for #{accident_id}: {exc}")
    finally:
        with _severity_lock:
            _severity_running.discard(accident_id)


def _schedule_severity_analysis(accident_id, trigger_reason="AUTO_UPLOAD", delay_seconds=None):
    if not severity_analyzer.is_severity_enabled():
        return False
    wait_sec = (
        severity_analyzer.get_debounce_seconds()
        if delay_seconds is None
        else max(0.0, float(delay_seconds))
    )
    with _severity_lock:
        old_timer = _severity_timers.pop(accident_id, None)
        if old_timer:
            old_timer.cancel()
        if wait_sec <= 0:
            t = threading.Thread(
                target=_run_severity_worker,
                args=(accident_id, trigger_reason),
                daemon=True,
            )
            t.start()
            return True
        timer = threading.Timer(
            wait_sec, _run_severity_worker, args=(accident_id, trigger_reason)
        )
        timer.daemon = True
        _severity_timers[accident_id] = timer
        timer.start()
        return True


def _cancel_severity_timer(accident_id):
    with _severity_lock:
        old_timer = _severity_timers.pop(accident_id, None)
        if old_timer:
            old_timer.cancel()


def _auto_dispatch_sms_if_pending(accident_id):
    _dispatch_sms_for_accident(accident_id, trigger_source="AUTO_TIMEOUT")


def _expire_stale_call_requests(conn, now_str=None):
    """Mark expired PENDING or stalled CLAIMED call requests as EXPIRED without calling."""
    now_dt = _now()
    ts = now_str or now_dt.strftime("%Y-%m-%d %H:%M:%S")
    claim_cutoff = (now_dt - timedelta(seconds=_get_emergency_call_claim_timeout_seconds())).strftime(
        "%Y-%m-%d %H:%M:%S"
    )
    cursor = conn.cursor()
    cursor.execute(
        """
        SELECT cr.id, cr.call_request_id, cr.accident_id, cr.incident_id, cr.status
        FROM call_requests cr
        WHERE (cr.status IN ('PENDING', 'USER_INTERACTION_REQUIRED', 'NOTIFICATION_TAPPED') AND cr.expires_at <= ?)
           OR (cr.status IN ('CLAIMED', 'NOTIFICATION_TAPPED') AND cr.claimed_at IS NOT NULL AND cr.claimed_at <= ?)
        """,
        (ts, claim_cutoff),
    )
    expired_rows = cursor.fetchall()
    for row in expired_rows:
        reason = (
            "Claimed by Android companion, but call initiation acknowledgment timed out."
            if row["status"] == "CLAIMED"
            else "Emergency call request expired before an active Android companion claimed it."
        )
        conn.execute(
            """
            UPDATE call_requests
            SET status = 'EXPIRED',
                completed_at = COALESCE(completed_at, ?),
                failure_reason = COALESCE(failure_reason, ?)
            WHERE id = ? AND status IN ('PENDING', 'CLAIMED', 'USER_INTERACTION_REQUIRED', 'NOTIFICATION_TAPPED')
            """,
            (ts, reason, row["id"]),
        )
        conn.execute(
            """
            UPDATE accidents
            SET call_status = 'EXPIRED',
                call_error = COALESCE(call_error, ?)
            WHERE id = ? AND call_status IN ('PENDING', 'CLAIMED', 'USER_INTERACTION_REQUIRED', 'NOTIFICATION_TAPPED')
            """,
            (reason, row["accident_id"]),
        )
        _log_event(
            conn,
            row["accident_id"],
            "CALL_EXPIRED",
            f"Call request {row['call_request_id']} for {row['incident_id']} expired: {reason}",
            status="warning",
            source="SYSTEM",
            timestamp=ts,
        )
    if expired_rows:
        conn.commit()
    return len(expired_rows)


def _create_call_request_for_accident(conn, acc, trigger_source, now_str=None):
    """
    Create at most ONE unique call_requests row for an eligible hardware accident
    after cancellation window expiration or immediate SOS trigger.
    Runs independently of Twilio SMS dispatch success/failure.
    """
    ts = now_str or _now_str()
    accident_id = acc["id"]
    incident_id = acc["incident_id"]
    device_id = acc.get("device_id") or DEFAULT_DEVICE_ID
    vehicle_id = acc.get("vehicle_id") or VEHICLE_ID

    if acc.get("is_simulated"):
        conn.execute(
            "UPDATE accidents SET call_status = 'SKIPPED_SIMULATION' WHERE id = ?",
            (accident_id,),
        )
        _log_event(
            conn,
            accident_id,
            "CALL_SKIPPED_SIMULATION",
            f"Automatic SIM emergency call skipped for simulated incident {incident_id}.",
            status="info",
            source="SIMULATION",
            timestamp=ts,
        )
        return None

    cursor = conn.cursor()
    cursor.execute("SELECT * FROM call_requests WHERE accident_id = ?", (accident_id,))
    existing_cr = cursor.fetchone()
    if existing_cr:
        return dict(existing_cr)

    server_enabled = _is_server_auto_call_enabled()
    cursor.execute("SELECT auto_call_enabled FROM device_pairings WHERE device_id = ?", (device_id,))
    pair_row = cursor.fetchone()
    device_enabled = bool(pair_row["auto_call_enabled"]) if pair_row else True

    if not server_enabled or not device_enabled:
        reason = (
            "Automatic emergency calling is disabled by server configuration."
            if not server_enabled
            else "Automatic emergency calling is disabled in Android Companion settings."
        )
        conn.execute(
            "UPDATE accidents SET call_status = 'DISABLED', call_error = ? WHERE id = ?",
            (reason, accident_id),
        )
        _log_event(
            conn,
            accident_id,
            "CALL_DISABLED",
            f"Emergency SIM call not queued for {incident_id}: {reason}",
            status="info",
            source="SYSTEM",
            timestamp=ts,
        )
        return None

    cfg = _get_twilio_config()
    cleaned_num, num_err = _validate_emergency_phone_number(cfg.get("to_number"))
    if num_err:
        conn.execute(
            "UPDATE accidents SET call_status = 'FAILED', call_error = ? WHERE id = ?",
            (num_err, accident_id),
        )
        _log_event(
            conn,
            accident_id,
            "CALL_FAILED",
            f"Could not queue emergency SIM call for {incident_id}: {num_err}",
            status="error",
            source="SYSTEM",
            timestamp=ts,
        )
        return None

    masked = _mask_phone_number(cleaned_num)
    call_request_id = f"CALL-{incident_id}"
    expires_at = (_now() + timedelta(seconds=_get_emergency_call_expiry_seconds())).strftime(
        "%Y-%m-%d %H:%M:%S"
    )

    cursor.execute(
        """
        INSERT OR IGNORE INTO call_requests (
            call_request_id, accident_id, incident_id, device_id, vehicle_id,
            recipient_masked, status, trigger_source, created_at, expires_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)
        """,
        (
            call_request_id,
            accident_id,
            incident_id,
            device_id,
            vehicle_id,
            masked,
            trigger_source,
            ts,
            expires_at,
        ),
    )
    if cursor.rowcount == 1:
        conn.execute(
            """
            UPDATE accidents
            SET call_status = 'PENDING',
                call_request_id = ?,
                call_recipient_masked = ?,
                call_requested_at = ?,
                call_error = NULL
            WHERE id = ?
            """,
            (call_request_id, masked, ts, accident_id),
        )
        _log_event(
            conn,
            accident_id,
            "CALL_REQUEST_CREATED",
            f"Emergency SIM call request {call_request_id} queued for {incident_id} to {masked} (expires {expires_at}).",
            status="warning",
            source="SYSTEM",
            timestamp=ts,
        )
    cursor.execute("SELECT * FROM call_requests WHERE accident_id = ?", (accident_id,))
    created = cursor.fetchone()
    return dict(created) if created else None


def _schedule_delivery_check(accident_id, delay_seconds=6):
    def _check():
        try:
            verify_sms_delivery_for_accident(accident_id)
        except Exception as exc:
            print(f"[Twilio Verify] Background check error for #{accident_id}: {exc}")

    t = threading.Timer(delay_seconds, _check)
    t.daemon = True
    t.start()


def _dispatch_sms_for_accident(accident_id, trigger_source="AUTO_TIMEOUT"):
    """
    Atomically claim a PENDING accident and send Twilio emergency SMS.
    Prevents duplicate SMS dispatch and cancellation race conditions.
    """
    now_str = _now_str()
    with sms_dispatch_lock:
        _cancel_active_timer(accident_id)
        conn = get_db_connection(database.DB_FILE)
        try:
            cursor = conn.cursor()
            cursor.execute(
                """
                UPDATE accidents
                SET sms_status = 'DISPATCHING', sms_dispatched_at = ?
                WHERE id = ? AND sms_status = 'PENDING' AND status != 'CANCELLED'
                """,
                (now_str, accident_id),
            )
            if cursor.rowcount != 1:
                conn.rollback()
                return False

            cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
            acc_row = cursor.fetchone()
            if not acc_row:
                conn.rollback()
                return False
            acc = dict(acc_row)

            if trigger_source == "SEVERITY_HIGH_FAST_TRACK":
                _log_event(
                    conn,
                    accident_id,
                    "SEVERITY_HIGH_FAST_TRACK",
                    f"HIGH severity detected for {acc['incident_id']}. Skipping remaining cancel window and dispatching emergency alert immediately.",
                    status="danger",
                    source="AI_SEVERITY",
                    timestamp=now_str,
                )
            elif trigger_source == "AUTO_TIMEOUT":
                _log_event(
                    conn,
                    accident_id,
                    "CANCEL_WINDOW_EXPIRED",
                    f"15-second cancellation window expired with no user cancellation for {acc['incident_id']}. Dispatching emergency SMS.",
                    status="warning",
                    source="SYSTEM",
                    timestamp=now_str,
                )
            elif trigger_source == "MANUAL_IMMEDIATE_SOS":
                _log_event(
                    conn,
                    accident_id,
                    "SOS_IMMEDIATE_TRIGGERED",
                    f"Operator triggered immediate SOS dispatch for {acc['incident_id']}.",
                    status="danger",
                    source="OPERATOR_MANUAL",
                    timestamp=now_str,
                )

            sev_level = str(acc.get("severity_level") or "UNASSESSED").upper()
            if trigger_source == "SEVERITY_HIGH_FAST_TRACK":
                policy_applied = "HIGH_FAST_TRACK_SOS"
                skip_call_for_medium = False
            elif trigger_source == "MANUAL_IMMEDIATE_SOS":
                policy_applied = "MANUAL_SOS"
                skip_call_for_medium = False
            elif sev_level == "MEDIUM":
                medium_auto_call = severity_analyzer.is_medium_auto_call_enabled()
                policy_applied = "MEDIUM_FULL_SOS" if medium_auto_call else "MEDIUM_SMS_NO_CALL"
                skip_call_for_medium = not medium_auto_call
            elif sev_level == "FAILED_FALLBACK":
                policy_applied = "FAIL_SAFE_FULL_SOS"
                skip_call_for_medium = False
            elif sev_level == "PENDING" and severity_analyzer.is_severity_enabled():
                # Grace window expired before analysis completed -> fail safe as HIGH
                policy_applied = "FAIL_SAFE_FULL_SOS"
                skip_call_for_medium = False
                acc["severity_level"] = "FAILED_FALLBACK"
                conn.execute(
                    """
                    UPDATE accidents
                    SET severity_level = 'FAILED_FALLBACK',
                        severity_source = 'FAIL_SAFE_FALLBACK',
                        recommended_action = 'EMERGENCY_HOSPITAL',
                        recommended_facility_type = 'hospital',
                        severity_error = COALESCE(severity_error, 'Severity analysis did not complete within grace window; failing safe to HIGH.')
                    WHERE id = ?
                    """,
                    (accident_id,),
                )
                _log_event(
                    conn,
                    accident_id,
                    "SEVERITY_FAILED_FALLBACK",
                    f"Severity check still pending past grace window for {acc['incident_id']}. Failing safe to HIGH / FULL_SOS.",
                    status="warning",
                    source="SYSTEM",
                    timestamp=now_str,
                )
            else:
                policy_applied = "FULL_SOS"
                skip_call_for_medium = False

            conn.execute(
                "UPDATE accidents SET severity_policy_applied = ? WHERE id = ?",
                (policy_applied, accident_id),
            )
            acc["severity_policy_applied"] = policy_applied

            hardware_evidence_test = _is_hardware_evidence_test_enabled() and not bool(acc.get("is_simulated"))
            skip_sms_test_mode = (
                hardware_evidence_test
                or bool(app.config.get("SKIP_SMS_FOR_CALL_TEST"))
                or (acc.get("trigger_reason") == "ISOLATED_CALL_WORKFLOW_TEST")
            )

            if hardware_evidence_test:
                skip_call_msg = "Skipped - Test Mode (--hardware-evidence-test suppressed automatic SIM calling)."
                conn.execute(
                    "UPDATE accidents SET call_status = 'SKIPPED_TEST_MODE', call_error = ? WHERE id = ?",
                    (skip_call_msg, accident_id),
                )
                _log_event(
                    conn,
                    accident_id,
                    "CALL_SKIPPED_TEST_MODE",
                    skip_call_msg,
                    status="info",
                    source="SYSTEM",
                    timestamp=now_str,
                )
            elif skip_call_for_medium:
                skip_msg = "Skipped for MEDIUM severity (SEVERITY_MEDIUM_AUTO_CALL is false). Operator can escalate anytime."
                conn.execute(
                    "UPDATE accidents SET call_status = 'SKIPPED_SEVERITY', call_error = ? WHERE id = ?",
                    (skip_msg, accident_id),
                )
                _log_event(
                    conn,
                    accident_id,
                    "CALL_SKIPPED_SEVERITY",
                    skip_msg,
                    status="info",
                    source="AI_SEVERITY",
                    timestamp=now_str,
                )
            else:
                _create_call_request_for_accident(conn, acc, trigger_source, now_str)

            share_url = None
            if hardware_evidence_test:
                raw_share_token, _ = _create_incident_access_token(
                    conn,
                    acc,
                    token_purpose="HARDWARE_EVIDENCE_TEST",
                    now_str=now_str,
                )
                trusted_public_url = _get_trusted_public_base_url(conn)
                if raw_share_token and trusted_public_url:
                    share_url = f"{trusted_public_url}/i/{raw_share_token}"
            elif not skip_sms_test_mode:
                trusted_public_url = _get_trusted_public_base_url(conn)
                if trusted_public_url:
                    raw_share_token, _ = _create_incident_access_token(
                        conn,
                        acc,
                        token_purpose="SMS_EMERGENCY",
                        now_str=now_str,
                    )
                    if raw_share_token:
                        share_url = f"{trusted_public_url}/i/{raw_share_token}"

            conn.commit()
        finally:
            conn.close()

    if skip_sms_test_mode:
        if hardware_evidence_test:
            skip_reason = (
                "Twilio SMS skipped (--hardware-evidence-test mode active; evidence, GPS snapshot, and secure link preserved)."
            )
        elif app.config.get("SKIP_SMS_FOR_CALL_TEST"):
            skip_reason = "Twilio SMS skipped (--skip-sms-for-call-test CLI mode active; call request preserved)."
        else:
            skip_reason = "Twilio SMS skipped for isolated call-workflow test incident (no SMS credits consumed)."
        update_ts = _now_str()
        conn2 = get_db_connection(database.DB_FILE)
        try:
            conn2.execute(
                """
                UPDATE accidents
                SET sms_status = 'SKIPPED_TEST_MODE', sms_sid = NULL, twilio_raw_status = NULL, sms_error = ?
                WHERE id = ?
                """,
                (skip_reason, accident_id),
            )
            _log_event(
                conn2,
                accident_id,
                "SMS_SKIPPED_TEST_MODE",
                skip_reason,
                status="info",
                source="SYSTEM",
                timestamp=update_ts,
            )
            conn2.commit()
        finally:
            conn2.close()
        print(f"[Call-Test Mode] {skip_reason} ({acc['incident_id']})")
        return True

    # Perform Twilio network call outside the lock/transaction
    cfg = _get_twilio_config()
    client = get_twilio_client()
    sms_body = _build_emergency_sms(acc, share_url=share_url)
    sms_metrics = _estimate_sms_segments(sms_body, include_trial_prefix=True)

    new_sms_status = "FAILED"
    sms_sid = None
    raw_twilio_status = None
    sms_error = None

    try:
        if not client or not cfg["from_number"] or not cfg["to_number"]:
            sms_error = "Twilio credentials or phone numbers not configured in environment variables."
        elif not sms_metrics["is_gsm7"]:
            sms_error = "SMS body failed GSM-7 validation."
        elif sms_metrics["estimated_segments"] > 3:
            sms_error = (
                f"SMS length validation failed: {sms_metrics['body_length']} chars "
                f"({sms_metrics['estimated_segments']} trial segments exceeds 3-segment limit)."
            )
        else:
            message = client.messages.create(
                body=sms_body,
                from_=cfg["from_number"],
                to=cfg["to_number"],
            )
            sms_sid = getattr(message, "sid", None)
            raw_twilio_status = getattr(message, "status", "queued") or "queued"
            new_sms_status = _map_twilio_status(raw_twilio_status)
            msg_err_code = getattr(message, "error_code", None)
            msg_err_msg = getattr(message, "error_message", None)
            if msg_err_code or msg_err_msg:
                sms_error = (
                    f"Twilio Error {msg_err_code}: {msg_err_msg}"
                    if msg_err_code and msg_err_msg
                    else (f"Twilio Error {msg_err_code}" if msg_err_code else str(msg_err_msg))
                )
            print(
                f"[Twilio] SMS {new_sms_status} for {acc['incident_id']}. "
                f"SID={sms_sid}, status={raw_twilio_status}, "
                f"len={sms_metrics['body_length']} chars, trial_segments={sms_metrics['estimated_segments']}"
            )
    except Exception as twilio_exc:
        err_code = getattr(twilio_exc, "code", None)
        err_msg = getattr(twilio_exc, "msg", None) or str(twilio_exc)
        sms_error = f"Twilio Error {err_code}: {err_msg}" if err_code else str(twilio_exc)
        new_sms_status = "FAILED"
        print(f"[Twilio] Failed to send SMS for {acc['incident_id']}: {sms_error}")

    update_ts = _now_str()
    conn2 = get_db_connection(database.DB_FILE)
    try:
        conn2.execute(
            """
            UPDATE accidents
            SET sms_status = ?, sms_sid = ?, twilio_raw_status = ?, sms_error = ?
            WHERE id = ?
            """,
            (new_sms_status, sms_sid, raw_twilio_status, sms_error, accident_id),
        )
        if new_sms_status in ("SUBMITTED", "DELIVERED"):
            _log_event(
                conn2,
                accident_id,
                "SMS_SUBMITTED" if new_sms_status == "SUBMITTED" else "SMS_DELIVERED",
                (
                    f"Twilio emergency SMS {new_sms_status.lower()} to {cfg['to_number']} "
                    f"(SID: {sms_sid}, Twilio status: {raw_twilio_status}, "
                    f"length: {sms_metrics['body_length']} chars, est. {sms_metrics['estimated_segments']} trial segments)."
                ),
                status="success",
                source="AUTOMATIC_TWILIO",
                timestamp=update_ts,
            )
        else:
            _log_event(
                conn2,
                accident_id,
                "SMS_FAILED",
                f"Twilio SMS dispatch failed: {sms_error}",
                status="error",
                source="AUTOMATIC_TWILIO",
                timestamp=update_ts,
            )
        conn2.commit()
    finally:
        conn2.close()

    if sms_sid and new_sms_status == "SUBMITTED":
        _schedule_delivery_check(accident_id, delay_seconds=6)

    return True


def verify_sms_delivery_for_accident(accident_id):
    """Fetch latest delivery status from Twilio REST API for a submitted SMS."""
    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        row = cursor.fetchone()
        if not row:
            return None, "Accident not found"
        acc = dict(row)
    finally:
        conn.close()

    sms_sid = acc.get("sms_sid")
    if not sms_sid:
        return acc, "No Twilio SID recorded for this accident"

    client = get_twilio_client()
    if not client:
        return acc, "Twilio client not configured"

    try:
        msg = client.messages(sms_sid).fetch()
        raw_status = getattr(msg, "status", None) or acc.get("twilio_raw_status")
        mapped_status = _map_twilio_status(raw_status)
        raw_err_msg = getattr(msg, "error_message", None)
        raw_err_code = getattr(msg, "error_code", None)
        if raw_err_code and raw_err_msg:
            err_msg = f"Twilio Error {raw_err_code}: {raw_err_msg}"
        elif raw_err_code:
            err_msg = f"Twilio Error {raw_err_code}"
        else:
            err_msg = raw_err_msg
    except Exception as exc:
        err_code = getattr(exc, "code", None)
        err_text = getattr(exc, "msg", None) or str(exc)
        return acc, (f"Twilio verification error ({err_code}): {err_text}" if err_code else f"Twilio verification error: {err_text}")

    prev_status = acc.get("sms_status")
    prev_raw = acc.get("twilio_raw_status")
    now_str = _now_str()

    conn2 = get_db_connection(database.DB_FILE)
    try:
        conn2.execute(
            """
            UPDATE accidents
            SET sms_status = ?, twilio_raw_status = ?, sms_error = COALESCE(?, sms_error)
            WHERE id = ?
            """,
            (mapped_status, raw_status, err_msg, accident_id),
        )
        if mapped_status != prev_status or raw_status != prev_raw:
            if mapped_status == "DELIVERED":
                _log_event(
                    conn2,
                    accident_id,
                    "SMS_DELIVERED",
                    f"Twilio confirmed SMS delivery for SID {sms_sid} (status: {raw_status}).",
                    status="success",
                    source="AUTOMATIC_TWILIO",
                    timestamp=now_str,
                )
            elif mapped_status == "FAILED":
                _log_event(
                    conn2,
                    accident_id,
                    "SMS_DELIVERY_FAILED",
                    f"Twilio reported SMS delivery failure for SID {sms_sid} (status: {raw_status}, error: {err_msg}).",
                    status="error",
                    source="AUTOMATIC_TWILIO",
                    timestamp=now_str,
                )
        conn2.commit()
        cursor2 = conn2.cursor()
        cursor2.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        updated = dict(cursor2.fetchone())
        return updated, None
    finally:
        conn2.close()


def _watchdog_loop():
    """
    Background safety watchdog:
    1. Dispatches expired PENDING SMS alerts even if the browser is closed.
    2. Periodically checks Twilio delivery status for recently SUBMITTED messages.
    """
    tick = 0
    while True:
        try:
            now_str = _now_str()
            conn = get_db_connection(database.DB_FILE)
            try:
                cursor = conn.cursor()
                cursor.execute(
                    """
                    SELECT id, cancel_deadline, severity_level FROM accidents
                    WHERE sms_status = 'PENDING'
                      AND status = 'ACTIVE'
                      AND cancel_deadline IS NOT NULL
                      AND cancel_deadline <= ?
                    """,
                    (now_str,),
                )
                now_dt = _now()
                grace_sec = severity_analyzer.get_wait_grace_seconds() if severity_analyzer.is_severity_enabled() else 0.0
                expired_ids = []
                for r in cursor.fetchall():
                    sev_lvl = (r["severity_level"] or "UNASSESSED").upper()
                    if grace_sec > 0 and sev_lvl == "PENDING":
                        dl_dt = _parse_dt(r["cancel_deadline"])
                        if dl_dt and (now_dt - dl_dt).total_seconds() < grace_sec:
                            continue
                    expired_ids.append(r["id"])

                if tick % 5 == 0:
                    _expire_stale_call_requests(conn, now_str)

                submitted_ids = []
                if tick % 10 == 0:
                    cursor.execute(
                        """
                        SELECT id FROM accidents
                        WHERE sms_status = 'SUBMITTED'
                          AND sms_sid IS NOT NULL
                        ORDER BY id DESC
                        LIMIT 5
                        """
                    )
                    submitted_ids = [r["id"] for r in cursor.fetchall()]
            finally:
                conn.close()

            for acc_id in expired_ids:
                _dispatch_sms_for_accident(acc_id, trigger_source="AUTO_TIMEOUT")

            for acc_id in submitted_ids:
                verify_sms_delivery_for_accident(acc_id)
        except Exception as exc:
            print(f"[Watchdog] Error: {exc}")

        tick += 1
        time.sleep(1)


def _recover_interrupted_dispatches():
    """
    If a previous server process terminated mid-dispatch (status stuck at DISPATCHING),
    mark it FAILED on startup rather than retrying automatically, preventing duplicate SMS.
    """
    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, incident_id FROM accidents WHERE sms_status = 'DISPATCHING'"
        )
        stuck_rows = cursor.fetchall()
        now_str = _now_str()
        for row in stuck_rows:
            conn.execute(
                """
                UPDATE accidents
                SET sms_status = 'FAILED',
                    sms_error = 'Previous server process interrupted during SMS dispatch; auto-retry suppressed to prevent duplicate SMS.'
                WHERE id = ? AND sms_status = 'DISPATCHING'
                """,
                (row["id"],),
            )
            _log_event(
                conn,
                row["id"],
                "SMS_INTERRUPTED",
                f"SMS dispatch for {row['incident_id']} was interrupted before completion; marked FAILED without retry to avoid duplicate SMS.",
                status="error",
                source="SYSTEM",
                timestamp=now_str,
            )
        if stuck_rows:
            conn.commit()
    finally:
        conn.close()


def start_watchdog():
    global _watchdog_started
    with _watchdog_lock:
        if not _watchdog_started:
            _recover_interrupted_dispatches()
            t = threading.Thread(target=_watchdog_loop, daemon=True)
            t.start()
            _watchdog_started = True


def _upsert_device_heartbeat(
    conn,
    device_id,
    vehicle_id=None,
    camera_available=None,
    mpu_available=None,
    buzzer_pin_ready=None,
    wifi_rssi=None,
    ip_address=None,
    firmware_version=None,
    uptime_ms=None,
    accel_g=None,
    tilt_deg=None,
    update_last_seen=True,
    update_last_upload=False,
):
    now_str = _now_str()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM device_heartbeats WHERE device_id = ?", (device_id,))
    existing = cursor.fetchone()

    def _bool_int(val):
        if val is None:
            return None
        return 1 if bool(val) else 0

    if existing:
        existing_dict = dict(existing)
        cursor.execute(
            """
            UPDATE device_heartbeats
            SET vehicle_id = COALESCE(?, vehicle_id),
                last_seen = ?,
                last_upload = ?,
                camera_available = COALESCE(?, camera_available),
                mpu_available = COALESCE(?, mpu_available),
                buzzer_pin_ready = COALESCE(?, buzzer_pin_ready),
                wifi_rssi = COALESCE(?, wifi_rssi),
                ip_address = COALESCE(?, ip_address),
                firmware_version = COALESCE(?, firmware_version),
                uptime_ms = COALESCE(?, uptime_ms),
                accel_g = COALESCE(?, accel_g),
                tilt_deg = COALESCE(?, tilt_deg)
            WHERE device_id = ?
            """,
            (
                vehicle_id,
                now_str if update_last_seen else existing_dict["last_seen"],
                now_str if update_last_upload else existing_dict["last_upload"],
                _bool_int(camera_available),
                _bool_int(mpu_available),
                _bool_int(buzzer_pin_ready),
                _safe_int(wifi_rssi),
                ip_address,
                firmware_version,
                _safe_int(uptime_ms),
                _safe_float(accel_g),
                _safe_float(tilt_deg),
                device_id,
            ),
        )
    else:
        cursor.execute(
            """
            INSERT INTO device_heartbeats (
                device_id, vehicle_id, last_seen, last_upload,
                camera_available, mpu_available, buzzer_pin_ready,
                wifi_rssi, ip_address, firmware_version, uptime_ms,
                accel_g, tilt_deg
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                device_id,
                vehicle_id or VEHICLE_ID,
                now_str,
                now_str if update_last_upload else None,
                _bool_int(camera_available),
                _bool_int(mpu_available),
                _bool_int(buzzer_pin_ready),
                _safe_int(wifi_rssi),
                ip_address,
                firmware_version,
                _safe_int(uptime_ms),
                _safe_float(accel_g),
                _safe_float(tilt_deg),
            ),
        )


def _get_device_status_payload(conn):
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM device_heartbeats ORDER BY last_seen DESC LIMIT 1")
    row = cursor.fetchone()
    threshold = _get_device_offline_threshold()

    if not row:
        return {
            "backend_connected": True,
            "esp32_online": False,
            "status": "OFFLINE",
            "reason": "No ESP32 heartbeat or upload received yet",
            "device_id": DEFAULT_DEVICE_ID,
            "vehicle_id": VEHICLE_ID,
            "last_communication": None,
            "last_image_upload": None,
            "seconds_since_last_seen": None,
            "offline_threshold_seconds": threshold,
            "camera_available": None,
            "mpu_available": None,
            "buzzer_pin_ready": None,
            "wifi_rssi": None,
            "ip_address": None,
            "firmware_version": None,
        }

    dev = dict(row)
    last_seen_dt = _parse_dt(dev.get("last_seen"))
    seconds_since = None
    is_online = False
    if last_seen_dt:
        seconds_since = max(0, int((_now() - last_seen_dt).total_seconds()))
        is_online = seconds_since <= threshold

    def _to_opt_bool(v):
        if v is None:
            return None
        return bool(v)

    return {
        "backend_connected": True,
        "esp32_online": is_online,
        "status": "ONLINE" if is_online else "OFFLINE",
        "reason": "Heartbeat active" if is_online else f"No communication in last {threshold}s",
        "device_id": dev.get("device_id"),
        "vehicle_id": dev.get("vehicle_id") or VEHICLE_ID,
        "last_communication": dev.get("last_seen"),
        "last_image_upload": dev.get("last_upload"),
        "seconds_since_last_seen": seconds_since,
        "offline_threshold_seconds": threshold,
        "camera_available": _to_opt_bool(dev.get("camera_available")),
        "mpu_available": _to_opt_bool(dev.get("mpu_available")),
        "buzzer_pin_ready": _to_opt_bool(dev.get("buzzer_pin_ready")),
        "wifi_rssi": dev.get("wifi_rssi"),
        "ip_address": dev.get("ip_address"),
        "firmware_version": dev.get("firmware_version"),
        "uptime_ms": dev.get("uptime_ms"),
        "live_accel_g": dev.get("accel_g"),
        "live_tilt_deg": dev.get("tilt_deg"),
    }


def _validate_coordinates(lat_val, lon_val):
    try:
        lat = float(lat_val)
        lon = float(lon_val)
    except (TypeError, ValueError):
        return None, None, "Latitude and longitude must be numeric."
    if math.isnan(lat) or math.isinf(lat) or math.isnan(lon) or math.isinf(lon):
        return None, None, "Latitude and longitude must be finite numbers."
    if not (-90.0 <= lat <= 90.0):
        return None, None, "Latitude must be between -90 and 90."
    if not (-180.0 <= lon <= 180.0):
        return None, None, "Longitude must be between -180 and 180."
    return round(lat, 7), round(lon, 7), None


def _validate_accuracy(acc_val):
    try:
        acc = float(acc_val)
    except (TypeError, ValueError):
        return None, "Accuracy must be a positive number in metres."
    if math.isnan(acc) or math.isinf(acc) or acc <= 0 or acc > 100000.0:
        return None, "Accuracy must be greater than 0 and at most 100000 metres."
    return round(acc, 2), None


def _parse_client_gps_timestamp(val):
    if val is None or val == "":
        return None, "GPS measurement timestamp is required."
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        num = float(val)
        if math.isnan(num) or math.isinf(num) or num <= 0:
            return None, "Invalid numeric GPS timestamp."
        if num > 1e12:
            num = num / 1000.0
        try:
            dt = datetime.fromtimestamp(num)
        except (OSError, OverflowError, ValueError):
            return None, "GPS timestamp out of valid range."
    elif isinstance(val, str):
        raw = val.strip()
        dt = None
        if raw.isdigit():
            return _parse_client_gps_timestamp(int(raw))
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S"):
            try:
                dt = datetime.strptime(raw.split(".")[0], fmt)
                break
            except ValueError:
                pass
        if dt is None:
            try:
                iso_str = raw[:-1] + "+00:00" if raw.endswith("Z") else raw
                parsed = datetime.fromisoformat(iso_str)
                if parsed.tzinfo is not None:
                    dt = parsed.astimezone().replace(tzinfo=None)
                else:
                    dt = parsed
            except ValueError:
                return None, "Invalid GPS timestamp format."
    else:
        return None, "Invalid GPS timestamp type."

    if (dt - _now()).total_seconds() > 300:
        return None, "GPS timestamp cannot be more than 5 minutes in the future."
    return dt.strftime("%Y-%m-%d %H:%M:%S"), None


def _get_or_create_pairing(conn, device_id=None, vehicle_id=None):
    target_dev = (device_id or DEFAULT_DEVICE_ID).strip()
    target_veh = (vehicle_id or VEHICLE_ID).strip()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM device_pairings WHERE device_id = ?", (target_dev,))
    row = cursor.fetchone()
    if row:
        return dict(row)
    env_token = os.getenv("MOBILE_LOCATION_TOKEN", "").strip()
    token_val = env_token or secrets.token_urlsafe(24)
    now_str = _now_str()
    conn.execute(
        "INSERT INTO device_pairings (device_id, vehicle_id, pairing_token, created_at) VALUES (?, ?, ?, ?)",
        (target_dev, target_veh, token_val, now_str),
    )
    conn.commit()
    return {
        "device_id": target_dev,
        "vehicle_id": target_veh,
        "pairing_token": token_val,
        "created_at": now_str,
    }


def _extract_pairing_token(data=None):
    auth_hdr = request.headers.get("Authorization", "").strip()
    if auth_hdr.lower().startswith("bearer "):
        return auth_hdr[7:].strip()
    hdr_token = request.headers.get("X-Pairing-Token", "").strip()
    if hdr_token:
        return hdr_token
    if isinstance(data, dict) and data.get("token"):
        return str(data.get("token")).strip()
    arg_token = request.args.get("token", "").strip()
    return arg_token


def _authenticate_pairing_token(conn, data=None):
    token = _extract_pairing_token(data)
    if not token:
        return None
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM device_pairings")
    for row in cursor.fetchall():
        if secrets.compare_digest(row["pairing_token"], token):
            return dict(row)
    return None


def _get_mobile_location_status_payload(conn, include_token=True):
    pairing = _get_or_create_pairing(conn)
    max_age = _get_mobile_gps_max_age_seconds()
    max_acc = _get_mobile_gps_max_accuracy_meters()

    cursor = conn.cursor()
    cursor.execute("SELECT * FROM mobile_locations WHERE device_id = ?", (pairing["device_id"],))
    row = cursor.fetchone()

    base = {
        "device_id": pairing["device_id"],
        "vehicle_id": pairing["vehicle_id"],
        "max_age_seconds": max_age,
        "max_accuracy_meters": max_acc,
        "companion_gateway_port": int(os.getenv("COMPANION_GATEWAY_PORT", "5050")),
        "auto_call_enabled": _is_server_auto_call_enabled() and bool(pairing.get("auto_call_enabled", 1)),
        "server_auto_call_enabled": _is_server_auto_call_enabled(),
        "device_auto_call_enabled": bool(pairing.get("auto_call_enabled", 1)),
        "last_call_poll_at": pairing.get("last_call_poll_at"),
        "android_call_permission": pairing.get("android_call_permission") or "unknown",
        "android_sim_ready": (
            bool(pairing["android_sim_ready"])
            if pairing.get("android_sim_ready") is not None
            else None
        ),
        "call_expiry_seconds": _get_emergency_call_expiry_seconds(),
    }
    if include_token:
        base["pairing_token"] = pairing["pairing_token"]
        base["companion_path"] = f"/location-companion?token={pairing['pairing_token']}"
        public_url = _get_trusted_public_base_url(conn)
        base["public_base_url"] = public_url or ""
        base["public_base_url_configured"] = bool(public_url)
        base["share_link_test_enabled"] = _is_share_link_test_enabled()
        base["hardware_evidence_test_mode"] = _is_hardware_evidence_test_enabled()

    if not row:
        return {
            **base,
            "sharing_active": False,
            "latitude": None,
            "longitude": None,
            "accuracy_m": None,
            "location_source": None,
            "gps_timestamp": None,
            "received_at": None,
            "age_seconds": None,
            "is_fresh": False,
            "is_accurate": False,
            "is_usable": False,
            "status_label": "UNAVAILABLE",
            "reason": "Mobile location sharing has not been started.",
        }

    loc = dict(row)
    received_dt = _parse_dt(loc.get("received_at"))
    age_seconds = max(0.0, (_now() - received_dt).total_seconds()) if received_dt else None
    sharing_active = bool(loc.get("sharing_active", 0))
    is_fresh = age_seconds is not None and age_seconds <= max_age
    acc_m = loc.get("accuracy_m")
    is_accurate = acc_m is not None and acc_m <= max_acc
    is_usable = sharing_active and is_fresh and is_accurate

    if not sharing_active:
        status_label = "STOPPED"
        reason = "Rider stopped mobile location sharing."
    elif not is_fresh:
        status_label = "STALE"
        reason = f"Last GPS update was {int(age_seconds or 0)}s ago (max {max_age}s)."
    elif not is_accurate:
        status_label = "POOR_ACCURACY"
        reason = f"GPS accuracy +/-{acc_m:.0f}m exceeds {max_acc:.0f}m limit."
    else:
        status_label = "ACTIVE_VALID"
        reason = "Live mobile GPS active, fresh, and within accuracy threshold."

    return {
        **base,
        "sharing_active": sharing_active,
        "latitude": loc.get("latitude"),
        "longitude": loc.get("longitude"),
        "accuracy_m": acc_m,
        "location_source": loc.get("location_source"),
        "gps_timestamp": loc.get("gps_timestamp"),
        "received_at": loc.get("received_at"),
        "age_seconds": round(age_seconds, 1) if age_seconds is not None else None,
        "is_fresh": is_fresh,
        "is_accurate": is_accurate,
        "is_usable": is_usable,
        "status_label": status_label,
        "reason": reason,
    }


def _resolve_accident_location(
    conn,
    device_id,
    vehicle_id=None,
    is_simulated=False,
    explicit_lat=None,
    explicit_lon=None,
    explicit_loc_name=None,
):
    now_str = _now_str()
    if is_simulated:
        return {
            "latitude": str(explicit_lat or LATITUDE),
            "longitude": str(explicit_lon or LONGITUDE),
            "location_name": explicit_loc_name or LOCATION_NAME,
            "location_source": "SIMULATION_STATIC_DEMO",
            "location_accuracy_m": None,
            "location_timestamp": now_str,
            "location_received_at": now_str,
            "location_age_seconds": None,
            "location_fallback_reason": "Simulated demonstration incident",
        }

    # Explicit non-default coordinates passed by caller (if any)
    if explicit_lat is not None and explicit_lon is not None and _has_valid_coords(explicit_lat, explicit_lon):
        return {
            "latitude": str(explicit_lat),
            "longitude": str(explicit_lon),
            "location_name": explicit_loc_name or LOCATION_NAME,
            "location_source": "EXPLICIT_COORDINATES",
            "location_accuracy_m": None,
            "location_timestamp": now_str,
            "location_received_at": now_str,
            "location_age_seconds": 0.0,
            "location_fallback_reason": None,
        }

    max_age = _get_mobile_gps_max_age_seconds()
    max_acc = _get_mobile_gps_max_accuracy_meters()

    cursor = conn.cursor()
    cursor.execute("SELECT * FROM mobile_locations WHERE device_id = ?", (device_id,))
    row = cursor.fetchone()
    if not row and vehicle_id:
        cursor.execute(
            "SELECT * FROM mobile_locations WHERE vehicle_id = ? ORDER BY received_at DESC LIMIT 1",
            (vehicle_id,),
        )
        row = cursor.fetchone()

    fallback_reason = "No mobile GPS location recorded"
    if row:
        loc = dict(row)
        if _has_valid_coords(loc.get("latitude"), loc.get("longitude")):
            received_dt = _parse_dt(loc.get("received_at"))
            age_seconds = max(0.0, (_now() - received_dt).total_seconds()) if received_dt else 999999.0
            acc_m = loc.get("accuracy_m")
            sharing_active = bool(loc.get("sharing_active"))
            is_fresh = age_seconds <= max_age
            is_accurate = acc_m is not None and acc_m <= max_acc

            if sharing_active and is_fresh and is_accurate:
                return {
                    "latitude": f"{float(loc['latitude']):.7f}",
                    "longitude": f"{float(loc['longitude']):.7f}",
                    "location_name": "Mobile GPS (Rider Phone)",
                    "location_source": "MOBILE_GPS",
                    "location_accuracy_m": round(float(acc_m), 2),
                    "location_timestamp": loc.get("gps_timestamp"),
                    "location_received_at": loc.get("received_at"),
                    "location_age_seconds": round(age_seconds, 1),
                    "location_fallback_reason": None,
                }

            # Last known location preserved (never silently replace with static St. Paul's Block)
            if not sharing_active:
                reason = "Mobile GPS sharing stopped; using last known location"
            elif not is_fresh:
                reason = f"Mobile GPS stale ({int(age_seconds)}s old > {max_age}s limit); using last known location"
            else:
                acc_txt = f"{acc_m:.1f}m" if acc_m is not None else "unknown"
                reason = f"Mobile GPS accuracy insufficient ({acc_txt} > {max_acc:.0f}m limit); using last known location"

            return {
                "latitude": f"{float(loc['latitude']):.7f}",
                "longitude": f"{float(loc['longitude']):.7f}",
                "location_name": "Last Known Location (Mobile GPS)",
                "location_source": "LAST_KNOWN_GPS",
                "location_accuracy_m": round(float(acc_m), 2) if acc_m is not None else None,
                "location_timestamp": loc.get("gps_timestamp") or loc.get("received_at"),
                "location_received_at": loc.get("received_at"),
                "location_age_seconds": round(age_seconds, 1) if received_dt else None,
                "location_fallback_reason": reason,
            }
        fallback_reason = "Stored mobile GPS entry has invalid coordinates"

    return {
        "latitude": "",
        "longitude": "",
        "location_name": "Location Unavailable",
        "location_source": "LOCATION_UNAVAILABLE",
        "location_accuracy_m": None,
        "location_timestamp": None,
        "location_received_at": None,
        "location_age_seconds": None,
        "location_fallback_reason": fallback_reason,
    }


def _create_accident_record(
    conn,
    device_id=None,
    vehicle_id=None,
    latitude=None,
    longitude=None,
    location_name=None,
    accel_g=None,
    accel_ms2=None,
    gyro_dps=None,
    tilt_deg=None,
    impact_delta_g=None,
    trigger_reason=None,
    sensor_data_source="HARDWARE",
    is_simulated=False,
    enable_sms=True,
):
    now = _now()
    now_str = now.strftime("%Y-%m-%d %H:%M:%S")
    window_sec = _get_cancel_window_seconds()
    deadline_str = (now + timedelta(seconds=window_sec)).strftime("%Y-%m-%d %H:%M:%S") if enable_sms else None
    sms_status = "PENDING" if enable_sms else "SKIPPED_SIMULATION"
    call_status = "SKIPPED_SIMULATION" if is_simulated else "PENDING"
    buzzer_status = "NOT_TRIGGERED_SIMULATION" if is_simulated else "LOCAL_PULSE_TRIGGERED"

    dev_id = device_id or DEFAULT_DEVICE_ID
    veh_id = vehicle_id or VEHICLE_ID

    loc_snapshot = _resolve_accident_location(
        conn,
        device_id=dev_id,
        vehicle_id=veh_id,
        is_simulated=is_simulated,
        explicit_lat=latitude,
        explicit_lon=longitude,
        explicit_loc_name=location_name,
    )
    lat = loc_snapshot["latitude"]
    lon = loc_snapshot["longitude"]
    loc = loc_snapshot["location_name"]

    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO accidents (
            timestamp, latitude, longitude, location_name,
            status, buzzer_status, sms_status, images_count,
            device_id, vehicle_id, accel_g, accel_ms2, gyro_dps,
            tilt_deg, impact_delta_g, trigger_reason,
            sensor_data_source, is_simulated, cancel_deadline, response_status,
            location_source, location_accuracy_m, location_timestamp,
            location_received_at, location_age_seconds, location_fallback_reason,
            call_status
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            now_str,
            lat,
            lon,
            loc,
            "ACTIVE",
            buzzer_status,
            sms_status,
            0,
            dev_id,
            veh_id,
            _safe_float(accel_g),
            _safe_float(accel_ms2),
            _safe_float(gyro_dps),
            _safe_float(tilt_deg),
            _safe_float(impact_delta_g),
            trigger_reason,
            sensor_data_source,
            1 if is_simulated else 0,
            deadline_str,
            "UNACKNOWLEDGED",
            loc_snapshot["location_source"],
            loc_snapshot["location_accuracy_m"],
            loc_snapshot["location_timestamp"],
            loc_snapshot["location_received_at"],
            loc_snapshot["location_age_seconds"],
            loc_snapshot["location_fallback_reason"],
            call_status,
        ),
    )
    accident_id = cursor.lastrowid
    incident_id = generate_incident_id(accident_id, now_str, is_simulated=is_simulated)
    cursor.execute("UPDATE accidents SET incident_id = ? WHERE id = ?", (incident_id, accident_id))

    telemetry_summary = ""
    if accel_g is not None:
        telemetry_summary = f" | Impact: {float(accel_g):.2f} g"
        if gyro_dps is not None:
            telemetry_summary += f", Gyro: {float(gyro_dps):.1f} deg/s"
        if tilt_deg is not None:
            telemetry_summary += f", Tilt: {float(tilt_deg):.1f} deg"

    source_tag = "SIMULATION" if is_simulated else "AUTOMATIC_SENSOR"
    prefix = "[SIMULATION] " if is_simulated else ""
    _log_event(
        conn,
        accident_id,
        "ACCIDENT_DETECTED",
        f"{prefix}Incident {incident_id} registered at {loc} (source: {sensor_data_source}){telemetry_summary}.",
        status="danger",
        source=source_tag,
        timestamp=now_str,
    )

    if loc_snapshot["location_source"] == "MOBILE_GPS":
        _log_event(
            conn,
            accident_id,
            "LOCATION_SNAPSHOT",
            f"Location snapshot captured from Mobile GPS: {lat}, {lon} (+/-{loc_snapshot['location_accuracy_m']}m, age {loc_snapshot['location_age_seconds']}s).",
            status="info",
            source="SYSTEM",
            timestamp=now_str,
        )
    elif loc_snapshot["location_source"] == "LAST_KNOWN_GPS":
        _log_event(
            conn,
            accident_id,
            "LOCATION_LAST_KNOWN",
            f"Using last known Mobile GPS ({lat}, {lon}, fix: {loc_snapshot.get('location_timestamp') or 'unknown'}): {loc_snapshot['location_fallback_reason']}.",
            status="warning",
            source="SYSTEM",
            timestamp=now_str,
        )
    elif loc_snapshot["location_source"] == "LOCATION_UNAVAILABLE":
        _log_event(
            conn,
            accident_id,
            "LOCATION_UNAVAILABLE",
            f"GPS coordinates unavailable at incident time: {loc_snapshot['location_fallback_reason']}.",
            status="warning",
            source="SYSTEM",
            timestamp=now_str,
        )
    else:
        _log_event(
            conn,
            accident_id,
            "LOCATION_FALLBACK",
            f"Using {loc_snapshot['location_source']} ({lat}, {lon}): {loc_snapshot['location_fallback_reason']}.",
            status="warning" if not is_simulated else "info",
            source="SIMULATION" if is_simulated else "SYSTEM",
            timestamp=now_str,
        )

    if not is_simulated:
        _log_event(
            conn,
            accident_id,
            "BUZZER_ACTIVATED",
            "Local vehicle buzzer pulse triggered on ESP32 GPIO 12 (1.5s pulse).",
            status="warning",
            source="AUTOMATIC_SENSOR",
            timestamp=now_str,
        )

    if enable_sms:
        _log_event(
            conn,
            accident_id,
            "SMS_COUNTDOWN_STARTED",
            f"{window_sec}-second false-alarm cancellation window started for {incident_id}.",
            status="warning",
            source="SYSTEM",
            timestamp=now_str,
        )
    else:
        _log_event(
            conn,
            accident_id,
            "SMS_SKIPPED_SIMULATION",
            f"Real Twilio SMS skipped for simulated incident {incident_id}.",
            status="info",
            source="SIMULATION",
            timestamp=now_str,
        )

    if is_simulated:
        _log_event(
            conn,
            accident_id,
            "CALL_SKIPPED_SIMULATION",
            f"Automatic SIM emergency call skipped for simulated incident {incident_id}.",
            status="info",
            source="SIMULATION",
            timestamp=now_str,
        )

    conn.commit()
    return accident_id, incident_id, sms_status, deadline_str, window_sec


def _haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    return r * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _sanitize_phone_for_tel(raw_phone):
    """Return a clean tel: URI value only if raw_phone contains a plausible phone number (>=6 digits)."""
    if not raw_phone or not isinstance(raw_phone, str):
        return None
    # Take first phone if multiple separated by ; or /
    first_part = re.split(r"[;/,]", raw_phone)[0].strip()
    digits = re.sub(r"\D", "", first_part)
    if len(digits) < 6 or len(digits) > 15:
        return None
    cleaned = re.sub(r"[^\d+]", "", first_part)
    if not cleaned:
        return None
    return f"tel:{cleaned}"


def _format_osm_address(tags):
    full_addr = (tags.get("addr:full") or "").strip()
    if full_addr:
        return full_addr
    street_line = " ".join(
        p.strip() for p in (tags.get("addr:housenumber"), tags.get("addr:street")) if p and p.strip()
    )
    parts = [
        tags.get("addr:housename"),
        street_line or None,
        tags.get("addr:suburb") or tags.get("addr:neighbourhood") or tags.get("addr:locality"),
        tags.get("addr:city") or tags.get("addr:town") or tags.get("addr:district"),
        tags.get("addr:postcode"),
    ]
    cleaned = [p.strip() for p in parts if p and str(p).strip()]
    return ", ".join(cleaned) or None


def _parse_emergency_dept(tags):
    raw_emerg = (tags.get("emergency") or "").strip().lower()
    if raw_emerg in ("yes", "designated", "official"):
        return {
            "emergency_available": True,
            "emergency_label": "Emergency Dept Reported (OSM)",
            "emergency_tag": raw_emerg,
        }
    if raw_emerg in ("no", "none"):
        return {
            "emergency_available": False,
            "emergency_label": "No Emergency Dept (OSM)",
            "emergency_tag": raw_emerg,
        }
    return {
        "emergency_available": None,
        "emergency_label": "Emergency Dept Not Listed in OSM",
        "emergency_tag": raw_emerg or None,
    }


_FACILITY_META = {
    "hospital": {
        "label": "Nearby emergency hospitals",
        "noun_plural": "hospitals",
        "maps_query": "hospital",
        "overpass_filter": lambda radius, lat, lon: f'nwr["amenity"="hospital"](around:{radius},{lat},{lon});',
    },
    "clinic": {
        "label": "Nearby trauma clinics",
        "noun_plural": "clinics",
        "maps_query": "trauma+clinic",
        "overpass_filter": lambda radius, lat, lon: (
            f'nwr["amenity"="clinic"](around:{radius},{lat},{lon});'
            f'nwr["healthcare"~"clinic|centre|trauma"](around:{radius},{lat},{lon});'
        ),
    },
    "police": {
        "label": "Nearby police stations",
        "noun_plural": "police stations",
        "maps_query": "police+station",
        "overpass_filter": lambda radius, lat, lon: f'nwr["amenity"="police"](around:{radius},{lat},{lon});',
    },
}


def _normalize_facility_type(raw_type):
    t = str(raw_type or "").strip().lower()
    return t if t in _FACILITY_META else "hospital"


def _query_overpass_hospitals(lat, lon, facility_type="hospital"):
    ftype = _normalize_facility_type(facility_type)
    fmeta = _FACILITY_META[ftype]
    endpoints = [OVERPASS_URL] + [u for u in OVERPASS_FALLBACK_URLS if u != OVERPASS_URL]
    headers = {
        "User-Agent": OVERPASS_USER_AGENT,
        "Accept": "application/json",
    }
    attempt_errors = []
    last_exc = None

    for endpoint in endpoints:
        # Up to 2 attempts on primary endpoint, 1 attempt per fallback mirror
        max_attempts = 2 if endpoint == OVERPASS_URL else 1
        for attempt in range(max_attempts):
            started = time.monotonic()
            http_status = None
            try:
                for radius in (5000, 10000):
                    raw_filter = fmeta["overpass_filter"](radius, lat, lon)
                    wrapped_filter = f"({raw_filter})" if raw_filter.count("nwr[") > 1 else raw_filter
                    query = (
                        f'[out:json][timeout:{OVERPASS_QUERY_TIMEOUT_SECONDS}];'
                        f'{wrapped_filter}'
                        f'out center;'
                    )
                    resp = requests.post(
                        endpoint,
                        data={"data": query},
                        headers=headers,
                        timeout=OVERPASS_HTTP_TIMEOUT_SECONDS,
                    )
                    raw_status_code = getattr(resp, "status_code", None)
                    http_status = raw_status_code if isinstance(raw_status_code, int) else None
                    resp.raise_for_status()
                    try:
                        data = resp.json()
                    except ValueError as json_exc:
                        resp_headers = getattr(resp, "headers", None)
                        content_type = (
                            resp_headers.get("Content-Type", "unknown")
                            if isinstance(resp_headers, dict) or hasattr(resp_headers, "get")
                            else "unknown"
                        )
                        raise ValueError(f"Non-JSON response (Content-Type={content_type}): {json_exc}") from json_exc
                    duration_ms = round((time.monotonic() - started) * 1000)
                    elements = data.get("elements", [])
                    hospitals = []
                    seen_names = set()
                    for el in elements:
                        tags = el.get("tags", {})
                        name = tags.get("name") or tags.get("name:en")
                        if not name:
                            continue
                        h_lat = el.get("lat") if el.get("lat") is not None else el.get("center", {}).get("lat")
                        h_lon = el.get("lon") if el.get("lon") is not None else el.get("center", {}).get("lon")
                        if h_lat is None or h_lon is None:
                            continue
                        norm_name = name.strip().lower()
                        if norm_name in seen_names:
                            continue
                        seen_names.add(norm_name)
                        dist_km = round(_haversine_km(lat, lon, float(h_lat), float(h_lon)), 2)
                        raw_phone = (
                            tags.get("phone:emergency")
                            or tags.get("contact:phone")
                            or tags.get("phone")
                            or tags.get("contact:mobile")
                        )
                        phone_display = raw_phone.strip() if isinstance(raw_phone, str) and raw_phone.strip() else None
                        tel_href = _sanitize_phone_for_tel(phone_display)
                        emerg_info = _parse_emergency_dept(tags)
                        hospitals.append(
                            {
                                "name": name.strip(),
                                "distance_km": dist_km,
                                "latitude": float(h_lat),
                                "longitude": float(h_lon),
                                "address": _format_osm_address(tags),
                                "phone": phone_display,
                                "tel_href": tel_href,
                                "emergency_available": emerg_info["emergency_available"],
                                "emergency_label": emerg_info["emergency_label"],
                                "emergency_tag": emerg_info["emergency_tag"],
                                "operator": (tags.get("operator") or "").strip() or None,
                                "opening_hours": (tags.get("opening_hours") or "").strip() or None,
                                "navigation_url": f"https://www.google.com/maps/dir/?api=1&origin={lat},{lon}&destination={h_lat},{h_lon}",
                                "osm_url": f"https://www.openstreetmap.org/?mlat={h_lat}&mlon={h_lon}#map=16/{h_lat}/{h_lon}",
                            }
                        )
                    if hospitals:
                        hospitals.sort(key=lambda h: h["distance_km"])
                        meta = {
                            "http_status": http_status,
                            "duration_ms": duration_ms,
                            "candidates_count": len(elements),
                            "endpoint": endpoint,
                            "facility_type": ftype,
                        }
                        print(
                            f"[Overpass] HTTP {http_status} from {endpoint} in {duration_ms}ms "
                            f"(type={ftype}, radius={radius}m, candidates={len(elements)}, nearest={len(hospitals[:5])})"
                        )
                        return hospitals[:5], radius, endpoint, meta

                # Endpoint responded cleanly with 0 results across 10km
                duration_ms = round((time.monotonic() - started) * 1000)
                meta = {
                    "http_status": http_status,
                    "duration_ms": duration_ms,
                    "candidates_count": 0,
                    "endpoint": endpoint,
                    "facility_type": ftype,
                }
                print(f"[Overpass] HTTP {http_status} from {endpoint} in {duration_ms}ms (0 {fmeta['noun_plural']} within 10km)")
                return [], 10000, endpoint, meta
            except Exception as exc:
                duration_ms = round((time.monotonic() - started) * 1000)
                resp_obj = getattr(exc, "response", None)
                if http_status is None and resp_obj is not None:
                    http_status = getattr(resp_obj, "status_code", None)
                detail = f"endpoint={endpoint} status={http_status or 'N/A'} duration={duration_ms}ms error={exc}"
                attempt_errors.append(detail)
                print(f"[Overpass] Attempt {attempt + 1}/{max_attempts} failed: {detail}")
                last_exc = exc
                if isinstance(exc, requests.Timeout):
                    break
                if attempt + 1 < max_attempts:
                    time.sleep(0.5)

    summary = "; ".join(attempt_errors)
    if last_exc:
        raise RuntimeError(summary or str(last_exc)) from last_exc
    return [], 10000, OVERPASS_URL, {"http_status": None, "duration_ms": 0, "candidates_count": 0, "endpoint": OVERPASS_URL}


# ==========================================
# API: ACCIDENT REGISTRATION (UNIQUE INCIDENT ID)
# ==========================================
@app.route("/api/accidents/register", methods=["POST"])
def register_accident():
    """
    Dedicated accident registration API.
    Generates a unique incident_id, logs actual measured MPU6050 readings,
    prevents duplicate records during a burst, and starts the 15s SMS cancellation window.
    """
    data = request.get_json(silent=True) or {}
    device_id = str(data.get("device_id") or DEFAULT_DEVICE_ID).strip()
    vehicle_id = str(data.get("vehicle_id") or VEHICLE_ID).strip()
    is_simulated = bool(data.get("is_simulated", False))
    confirm_real_sms = bool(data.get("confirm_real_sms", False))
    allow_sim_sms = os.getenv("ENABLE_SIMULATION_SMS", "false").lower() == "true"

    enable_sms = (not is_simulated) or (is_simulated and confirm_real_sms and allow_sim_sms)

    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()

        # Duplicate trigger protection for hardware bursts
        if not is_simulated:
            cursor.execute(
                """
                SELECT * FROM accidents
                WHERE device_id = ?
                  AND is_simulated = 0
                  AND status = 'ACTIVE'
                  AND images_count < 5
                ORDER BY id DESC LIMIT 1
                """,
                (device_id,),
            )
            existing = cursor.fetchone()
            if existing:
                acc_dt = _parse_dt(existing["timestamp"])
                if acc_dt and (_now() - acc_dt).total_seconds() < 30:
                    serialized = _serialize_accident(existing, _fetch_accident_images(cursor, existing["id"]))
                    return jsonify(
                        {
                            "success": True,
                            "duplicate": True,
                            "accident_id": existing["id"],
                            "incident_id": existing["incident_id"],
                            "sms_status": existing["sms_status"],
                            "cancel_deadline": existing["cancel_deadline"],
                            "countdown_seconds": serialized["remaining_cancel_seconds"],
                            "accident": serialized,
                        }
                    ), 200

        # Update device heartbeat if hardware reported status
        if not is_simulated:
            _upsert_device_heartbeat(
                conn,
                device_id=device_id,
                vehicle_id=vehicle_id,
                camera_available=data.get("camera_available"),
                mpu_available=data.get("mpu_available"),
                ip_address=data.get("ip_address") or request.remote_addr,
                firmware_version=data.get("firmware_version"),
                accel_g=data.get("accel_g"),
                tilt_deg=data.get("tilt_deg"),
                update_last_seen=True,
                update_last_upload=False,
            )

        accident_id, incident_id, sms_status, deadline_str, window_sec = _create_accident_record(
            conn,
            device_id=device_id,
            vehicle_id=vehicle_id,
            latitude=data.get("latitude"),
            longitude=data.get("longitude"),
            location_name=data.get("location_name"),
            accel_g=data.get("accel_g"),
            accel_ms2=data.get("accel_ms2"),
            gyro_dps=data.get("gyro_dps"),
            tilt_deg=data.get("tilt_deg"),
            impact_delta_g=data.get("impact_delta_g"),
            trigger_reason=data.get("trigger_reason") or "ACCEL_THRESHOLD_EXCEEDED",
            sensor_data_source="SIMULATION" if is_simulated else "HARDWARE",
            is_simulated=is_simulated,
            enable_sms=enable_sms,
        )

        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        acc_row = cursor.fetchone()
        serialized = _serialize_accident(acc_row, [])
    finally:
        conn.close()

    if enable_sms:
        _schedule_sms_timer(accident_id, window_sec)

    return jsonify(
        {
            "success": True,
            "duplicate": False,
            "accident_id": accident_id,
            "incident_id": incident_id,
            "sms_status": sms_status,
            "cancel_deadline": deadline_str,
            "countdown_seconds": window_sec if enable_sms else 0,
            "accident": serialized,
        }
    ), 201


# ==========================================
# ESP32 IMAGE UPLOAD ENDPOINT (BACKWARD COMPATIBLE)
# ==========================================
@app.route("/upload", methods=["POST"])
def upload():
    """
    Receives raw JPEG byte stream from ESP32-CAM.
    Supports:
      - Upgraded firmware passing ?incident_id=GPI-... (or X-Incident-Id header)
      - Legacy firmware calling POST /upload without incident_id (auto-groups 5 frames)
    """
    conn = None
    try:
        image_data = request.data
        if not image_data:
            print("[Upload] No image received")
            return "No image", 400

        now_str = _now_str()
        req_incident_id = request.args.get("incident_id") or request.headers.get("X-Incident-Id")
        req_accident_id = request.args.get("accident_id", type=int) or _safe_int(request.headers.get("X-Accident-Id"))
        req_device_id = (request.args.get("device_id") or request.headers.get("X-Device-Id") or DEFAULT_DEVICE_ID).strip()

        hdr_accel_g = _safe_float(request.headers.get("X-Accel-G"))
        hdr_accel_ms2 = _safe_float(request.headers.get("X-Accel-Ms2"))
        hdr_gyro_dps = _safe_float(request.headers.get("X-Gyro-Dps"))
        hdr_tilt_deg = _safe_float(request.headers.get("X-Tilt-Deg"))
        hdr_impact_delta = _safe_float(request.headers.get("X-Impact-Delta-G"))

        conn = get_db_connection(database.DB_FILE)
        cursor = conn.cursor()

        accident_id = None
        incident_id = None
        newly_created_window = None

        if req_incident_id:
            cursor.execute("SELECT * FROM accidents WHERE incident_id = ?", (req_incident_id.strip(),))
            row = cursor.fetchone()
            if not row:
                return jsonify({"error": f"Incident {req_incident_id} not found"}), 404
            accident_id = row["id"]
            incident_id = row["incident_id"]
        elif req_accident_id:
            cursor.execute("SELECT * FROM accidents WHERE id = ?", (req_accident_id,))
            row = cursor.fetchone()
            if not row:
                return jsonify({"error": f"Accident #{req_accident_id} not found"}), 404
            accident_id = row["id"]
            incident_id = row["incident_id"]
        else:
            # Legacy firmware grouping: attach to latest non-simulated accident (<5 images, <90s),
            # including CANCELLED accidents so remaining frames never spawn a duplicate incident/SMS.
            with upload_grouping_lock:
                cursor.execute(
                    """
                    SELECT * FROM accidents
                    WHERE is_simulated = 0
                    ORDER BY id DESC LIMIT 1
                    """
                )
                last_accident = cursor.fetchone()
                attach_to_existing = False
                if last_accident:
                    acc_id = last_accident["id"]
                    cursor.execute("SELECT COUNT(*) as count FROM images WHERE accident_id = ?", (acc_id,))
                    current_img_count = cursor.fetchone()["count"]
                    acc_dt = _parse_dt(last_accident["timestamp"])
                    elapsed_seconds = (_now() - acc_dt).total_seconds() if acc_dt else 999
                    if current_img_count < 5 and elapsed_seconds < 90:
                        attach_to_existing = True
                        accident_id = acc_id
                        incident_id = last_accident["incident_id"]

                if not attach_to_existing:
                    source_type = "HARDWARE" if hdr_accel_g is not None else "LEGACY_UPLOAD"
                    accident_id, incident_id, _, _, window_sec = _create_accident_record(
                        conn,
                        device_id=req_device_id,
                        vehicle_id=VEHICLE_ID,
                        latitude=None,
                        longitude=None,
                        location_name=None,
                        accel_g=hdr_accel_g,
                        accel_ms2=hdr_accel_ms2,
                        gyro_dps=hdr_gyro_dps,
                        tilt_deg=hdr_tilt_deg,
                        impact_delta_g=hdr_impact_delta,
                        trigger_reason="LEGACY_UPLOAD_TRIGGER" if hdr_accel_g is None else "ACCEL_THRESHOLD_EXCEEDED",
                        sensor_data_source=source_type,
                        is_simulated=False,
                        enable_sms=True,
                    )
                    newly_created_window = window_sec

        # Save JPEG image to disk
        if not os.path.exists(SAVE_FOLDER):
            os.makedirs(SAVE_FOLDER, exist_ok=True)
        filename = _now().strftime("%Y%m%d_%H%M%S_%f") + ".jpg"
        filepath = os.path.join(SAVE_FOLDER, filename)
        with open(filepath, "wb") as f:
            f.write(image_data)

        cursor.execute(
            "INSERT INTO images (accident_id, filename, timestamp) VALUES (?, ?, ?)",
            (accident_id, filename, now_str),
        )
        cursor.execute("SELECT COUNT(*) as count FROM images WHERE accident_id = ?", (accident_id,))
        img_count = cursor.fetchone()["count"]
        cursor.execute("UPDATE accidents SET images_count = ? WHERE id = ?", (img_count, accident_id))

        _log_event(
            conn,
            accident_id,
            "IMAGE_UPLOADED",
            f"Image #{img_count}/5 captured and uploaded from ESP32-CAM ({filename}) for {incident_id}.",
            status="info",
            source="AUTOMATIC_SENSOR",
            timestamp=now_str,
        )

        # Record real device upload communication
        _upsert_device_heartbeat(
            conn,
            device_id=req_device_id,
            camera_available=True,
            ip_address=request.remote_addr,
            update_last_seen=True,
            update_last_upload=True,
        )

        conn.commit()
        print(f"[Upload] Saved image #{img_count}/5 for {incident_id}: {filename}")
    except Exception as exc:
        print("[Upload Error]:", exc)
        if conn:
            try:
                _log_event(conn, None, "SERVER_ERROR", f"Internal upload exception: {exc}", status="error", source="SYSTEM")
                conn.commit()
            except Exception:
                pass
        return "Error", 500
    finally:
        if conn:
            conn.close()

    if newly_created_window is not None:
        _schedule_sms_timer(accident_id, newly_created_window)

    # Trigger debounced async photo + sensor severity analysis
    _schedule_severity_analysis(accident_id, trigger_reason="AUTO_UPLOAD")

    return "OK", 200


# ==========================================
# STATIC IMAGE SERVING (STRICT FILENAME VALIDATION)
# ==========================================
_SAFE_IMAGE_FILENAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,128}\.(jpg|jpeg|png|webp)$", re.IGNORECASE)


@app.route("/images/<path:filename>")
def serve_image(filename):
    if not _SAFE_IMAGE_FILENAME_RE.fullmatch(filename or "") or ".." in filename or "/" in filename or "\\" in filename:
        return jsonify({"success": False, "error": "Invalid evidence filename."}), 404
    return send_from_directory(SAVE_FOLDER, filename)


# ==========================================
# SCOPE B AUTHENTICATION ROUTES
# ==========================================
@app.route("/api/auth/session", methods=["GET"])
def get_auth_session():
    is_remote = _is_remote_request()
    conn = get_db_connection(database.DB_FILE)
    try:
        user_count = conn.execute("SELECT COUNT(*) FROM users WHERE is_active = 1").fetchone()[0]
        setup_required = user_count == 0
        sess, reason = _resolve_auth_session(conn)
    finally:
        conn.close()

    if not sess:
        resp = jsonify(
            {
                "authenticated": False,
                "reason": reason,
                "setup_required": setup_required,
                "remote_mode": is_remote,
                "local_auth_required": _is_local_auth_required(),
            }
        )
        if reason in ("LOGGED_OUT", "SESSION_EXPIRED", "INVALID_SESSION", "USER_DISABLED"):
            _clear_session_cookie(resp)
        return resp, 200

    return (
        jsonify(
            {
                "authenticated": True,
                "reason": "VALID",
                "setup_required": False,
                "remote_mode": is_remote,
                "local_auth_required": _is_local_auth_required(),
                "user": {
                    "id": sess["user_id"],
                    "username": sess["username"],
                    "role": sess["role"],
                },
                "csrf_token": sess["csrf_token"],
                "expires_at": sess["expires_at"],
            }
        ),
        200,
    )


@app.route("/api/auth/setup", methods=["POST"])
def setup_initial_auth_user():
    """Local-only initial operator account creation; permanently disabled once a user exists."""
    if _is_remote_request():
        return jsonify({"success": False, "error": "Forbidden: initial account setup is strictly local-only."}), 403

    data = request.get_json(silent=True) or {}
    username = data.get("username")
    password = data.get("password")
    conn = get_db_connection(database.DB_FILE)
    try:
        user_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
        if user_count > 0:
            return (
                jsonify(
                    {
                        "success": False,
                        "error": "Initial setup already completed. Use the host CLI (--setup-user) to manage accounts.",
                    }
                ),
                403,
            )
        user, err = _create_user_account(conn, username, password, role="RIDER_OPERATOR")
        if err:
            return jsonify({"success": False, "error": err}), 400
        conn.commit()
    finally:
        conn.close()

    return jsonify({"success": True, "message": "Operator account created.", "user": user}), 201


@app.route("/api/auth/login", methods=["POST"])
def auth_login():
    client_ip = _get_login_client_ip()
    if _is_login_ip_rate_limited(client_ip):
        resp = jsonify({"success": False, "error": "Too many failed login attempts. Please try again in a few minutes."})
        resp.status_code = 429
        resp.headers["Retry-After"] = "300"
        return resp

    data = request.get_json(silent=True) or {}
    raw_user = data.get("username") or ""
    password = data.get("password") or ""
    clean_user = str(raw_user).strip().lower()
    if not clean_user or not isinstance(password, str) or not password:
        return jsonify({"success": False, "error": "Username and password are required."}), 400

    now = _now()
    now_str = now.strftime("%Y-%m-%d %H:%M:%S")
    conn = get_db_connection(database.DB_FILE)
    try:
        row = conn.execute("SELECT * FROM users WHERE LOWER(username) = ?", (clean_user,)).fetchone()
        user = dict(row) if row else None

        if user and user.get("locked_until"):
            locked_dt = _parse_dt(user["locked_until"])
            if locked_dt and locked_dt > now:
                _log_event(
                    conn,
                    None,
                    "AUTH_LOGIN_RATE_LIMITED",
                    f"Locked-out login attempt rejected for user '{clean_user}' from {client_ip}.",
                    status="warning",
                    source="AUTH",
                    timestamp=now_str,
                )
                conn.commit()
                resp = jsonify({"success": False, "error": "Too many failed login attempts. Please try again later."})
                resp.status_code = 429
                resp.headers["Retry-After"] = "300"
                return resp

        if not user or not user.get("is_active") or not _verify_password(password, user.get("password_hash")):
            _record_login_ip_failure(client_ip)
            if user:
                fails = int(user.get("failed_attempts") or 0) + 1
                lock_until = (now + timedelta(minutes=5)).strftime("%Y-%m-%d %H:%M:%S") if fails >= 5 else None
                conn.execute(
                    "UPDATE users SET failed_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?",
                    (fails, lock_until, now_str, user["id"]),
                )
            _log_event(
                conn,
                None,
                "AUTH_LOGIN_FAILED",
                f"Failed Scope B login attempt for username '{clean_user}' from {client_ip}.",
                status="warning",
                source="AUTH",
                timestamp=now_str,
            )
            conn.commit()
            return jsonify({"success": False, "error": "Invalid username or password."}), 401

        _clear_login_ip_failures(client_ip)
        expiry_hours = _get_session_expiry_hours()
        expires_dt = now + timedelta(hours=expiry_hours)
        expires_str = expires_dt.strftime("%Y-%m-%d %H:%M:%S")
        raw_session = secrets.token_urlsafe(32)
        sess_hash = _hash_session_token(raw_session)
        csrf_token = secrets.token_urlsafe(24)
        ua = str(request.headers.get("User-Agent") or "")[:64]
        client_hint = f"{client_ip} | {ua}"[:120]

        conn.execute(
            "UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?",
            (now_str, now_str, user["id"]),
        )
        conn.execute(
            """
            INSERT INTO user_sessions (
                session_hash, user_id, csrf_token, created_at, expires_at, last_seen_at, revoked, client_hint
            ) VALUES (?, ?, ?, ?, ?, ?, 0, ?)
            """,
            (sess_hash, user["id"], csrf_token, now_str, expires_str, now_str, client_hint),
        )
        _log_event(
            conn,
            None,
            "AUTH_LOGIN_SUCCESS",
            f"Operator '{user['username']}' signed in for Scope B dashboard access ({client_ip}).",
            status="info",
            source="AUTH",
            timestamp=now_str,
        )
        conn.commit()
    finally:
        conn.close()

    resp = jsonify(
        {
            "success": True,
            "authenticated": True,
            "remote_mode": _is_remote_request(),
            "user": {"id": user["id"], "username": user["username"], "role": user["role"]},
            "csrf_token": csrf_token,
            "expires_at": expires_str,
        }
    )
    _set_session_cookie(resp, raw_session, max_age_seconds=expiry_hours * 3600)
    return resp, 200


@app.route("/api/auth/logout", methods=["POST"])
def auth_logout():
    conn = get_db_connection(database.DB_FILE)
    try:
        sess, reason = _resolve_auth_session(conn)
        if not sess:
            resp = jsonify({"success": False, "error": "Not authenticated.", "reason": reason})
            _clear_session_cookie(resp)
            return resp, 401

        now_str = _now_str()
        conn.execute(
            "UPDATE user_sessions SET revoked = 1, revoked_at = ? WHERE id = ?",
            (now_str, sess["id"]),
        )
        _log_event(
            conn,
            None,
            "AUTH_LOGOUT",
            f"Operator '{sess['username']}' signed out and invalidated session.",
            status="info",
            source="AUTH",
            timestamp=now_str,
        )
        conn.commit()
    finally:
        conn.close()

    resp = jsonify({"success": True, "authenticated": False, "message": "Signed out cleanly."})
    _clear_session_cookie(resp)
    return resp, 200


# ==========================================
# DEVICE HEARTBEAT & CONNECTIVITY MONITORING
# ==========================================
@app.route("/api/device/heartbeat", methods=["POST"])
def device_heartbeat():
    data = request.get_json(silent=True) or {}
    device_id = str(data.get("device_id") or DEFAULT_DEVICE_ID).strip()

    conn = get_db_connection(database.DB_FILE)
    try:
        _upsert_device_heartbeat(
            conn,
            device_id=device_id,
            vehicle_id=data.get("vehicle_id") or VEHICLE_ID,
            camera_available=data.get("camera_available"),
            mpu_available=data.get("mpu_available"),
            buzzer_pin_ready=data.get("buzzer_pin_ready"),
            wifi_rssi=data.get("wifi_rssi"),
            ip_address=data.get("ip_address") or request.remote_addr,
            firmware_version=data.get("firmware_version"),
            uptime_ms=data.get("uptime_ms"),
            accel_g=data.get("accel_g"),
            tilt_deg=data.get("tilt_deg"),
            update_last_seen=True,
            update_last_upload=False,
        )
        conn.commit()
        status_payload = _get_device_status_payload(conn)
    finally:
        conn.close()

    return jsonify({"success": True, "device_status": status_payload}), 200


@app.route("/api/device/status", methods=["GET"])
def get_device_status():
    conn = get_db_connection(database.DB_FILE)
    try:
        payload = _get_device_status_payload(conn)
    finally:
        conn.close()
    return jsonify(payload), 200


# ==========================================
# MOBILE GPS LOCATION COMPANION ENDPOINTS
# ==========================================
@app.route("/api/mobile-location", methods=["POST"])
def update_mobile_location():
    data = request.get_json(silent=True) or {}
    conn = get_db_connection(database.DB_FILE)
    try:
        pairing = _authenticate_pairing_token(conn, data)
        if not pairing:
            return jsonify({"success": False, "error": "Unauthorized: invalid or missing pairing token."}), 401

        lat, lon, coord_err = _validate_coordinates(data.get("latitude"), data.get("longitude"))
        if coord_err:
            return jsonify({"success": False, "error": coord_err}), 400

        raw_acc = data.get("accuracy_m") if data.get("accuracy_m") is not None else data.get("accuracy")
        accuracy_m, acc_err = _validate_accuracy(raw_acc)
        if acc_err:
            return jsonify({"success": False, "error": acc_err}), 400

        raw_ts = data.get("gps_timestamp") or data.get("timestamp")
        gps_ts, ts_err = _parse_client_gps_timestamp(raw_ts)
        if ts_err:
            return jsonify({"success": False, "error": ts_err}), 400

        received_at = _now_str()
        conn.execute(
            """
            INSERT INTO mobile_locations (
                device_id, vehicle_id, latitude, longitude, accuracy_m,
                location_source, gps_timestamp, received_at, sharing_active
            ) VALUES (?, ?, ?, ?, ?, 'MOBILE_GPS', ?, ?, 1)
            ON CONFLICT(device_id) DO UPDATE SET
                vehicle_id = excluded.vehicle_id,
                latitude = excluded.latitude,
                longitude = excluded.longitude,
                accuracy_m = excluded.accuracy_m,
                location_source = 'MOBILE_GPS',
                gps_timestamp = excluded.gps_timestamp,
                received_at = excluded.received_at,
                sharing_active = 1
            """,
            (
                pairing["device_id"],
                pairing["vehicle_id"],
                lat,
                lon,
                accuracy_m,
                gps_ts,
                received_at,
            ),
        )
        conn.commit()
        max_acc = _get_mobile_gps_max_accuracy_meters()
        return jsonify(
            {
                "success": True,
                "device_id": pairing["device_id"],
                "vehicle_id": pairing["vehicle_id"],
                "latitude": lat,
                "longitude": lon,
                "accuracy_m": accuracy_m,
                "location_source": "MOBILE_GPS",
                "gps_timestamp": gps_ts,
                "received_at": received_at,
                "sharing_active": True,
                "is_accurate": accuracy_m <= max_acc,
                "max_accuracy_meters": max_acc,
            }
        ), 200
    finally:
        conn.close()


@app.route("/api/mobile-location/stop", methods=["POST"])
def stop_mobile_location():
    data = request.get_json(silent=True) or {}
    conn = get_db_connection(database.DB_FILE)
    try:
        pairing = _authenticate_pairing_token(conn, data)
        if not pairing:
            return jsonify({"success": False, "error": "Unauthorized: invalid or missing pairing token."}), 401

        conn.execute(
            "UPDATE mobile_locations SET sharing_active = 0 WHERE device_id = ?",
            (pairing["device_id"],),
        )
        conn.commit()
        return jsonify(
            {
                "success": True,
                "device_id": pairing["device_id"],
                "vehicle_id": pairing["vehicle_id"],
                "sharing_active": False,
            }
        ), 200
    finally:
        conn.close()


@app.route("/api/mobile-location/session", methods=["GET"])
def verify_mobile_location_session():
    conn = get_db_connection(database.DB_FILE)
    try:
        pairing = _authenticate_pairing_token(conn)
        if not pairing:
            return jsonify({"valid": False, "error": "Invalid or missing pairing token."}), 401
        status = _get_mobile_location_status_payload(conn, include_token=False)
        status["valid"] = True
        return jsonify(status), 200
    finally:
        conn.close()


@app.route("/api/location/status", methods=["GET"])
def get_dashboard_location_status():
    conn = get_db_connection(database.DB_FILE)
    try:
        payload = _get_mobile_location_status_payload(conn, include_token=True)
    finally:
        conn.close()
    return jsonify(payload), 200


@app.route("/api/location/rotate-token", methods=["POST"])
def rotate_location_pairing_token():
    conn = get_db_connection(database.DB_FILE)
    try:
        new_token = secrets.token_urlsafe(24)
        now_str = _now_str()
        conn.execute(
            """
            INSERT INTO device_pairings (device_id, vehicle_id, pairing_token, created_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(device_id) DO UPDATE SET pairing_token = excluded.pairing_token, created_at = excluded.created_at
            """,
            (DEFAULT_DEVICE_ID, VEHICLE_ID, new_token, now_str),
        )
        conn.execute(
            "UPDATE mobile_locations SET sharing_active = 0 WHERE device_id = ?",
            (DEFAULT_DEVICE_ID,),
        )
        _log_event(
            conn,
            None,
            "PAIRING_TOKEN_ROTATED",
            f"Operator rotated mobile GPS pairing token for {DEFAULT_DEVICE_ID}.",
            status="info",
            source="OPERATOR_MANUAL",
            timestamp=now_str,
        )
        conn.commit()
        payload = _get_mobile_location_status_payload(conn, include_token=True)
    finally:
        conn.close()
    return jsonify({"success": True, "mobile_location": payload}), 200


@app.route("/api/location/public-url", methods=["POST"])
def save_trusted_public_base_url():
    """Allow local operator to save/validate or clear trusted PUBLIC_BASE_URL for incident SMS links."""
    data = request.get_json(silent=True) or {}
    raw_url = data.get("public_base_url", "")
    normalized, err = _validate_public_base_url(raw_url)
    if err:
        return jsonify({"success": False, "error": err}), 400

    now_str = _now_str()
    conn = get_db_connection(database.DB_FILE)
    try:
        if normalized:
            conn.execute(
                """
                INSERT INTO system_runtime_config (key, value, updated_at)
                VALUES ('PUBLIC_BASE_URL', ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (normalized, now_str),
            )
            _log_event(
                conn,
                None,
                "PUBLIC_URL_UPDATED",
                f"Operator configured trusted public HTTPS tunnel URL ({normalized}).",
                status="info",
                source="OPERATOR_MANUAL",
                timestamp=now_str,
            )
        else:
            conn.execute("DELETE FROM system_runtime_config WHERE key = 'PUBLIC_BASE_URL'")
            _log_event(
                conn,
                None,
                "PUBLIC_URL_CLEARED",
                "Operator cleared configured public HTTPS tunnel URL.",
                status="info",
                source="OPERATOR_MANUAL",
                timestamp=now_str,
            )
        conn.commit()
        payload = _get_mobile_location_status_payload(conn, include_token=True)
    finally:
        conn.close()

    probe = _probe_public_base_url_reachability(normalized) if normalized else {"reachable": False, "status_code": None, "error": None}
    return jsonify(
        {
            "success": True,
            "public_base_url": normalized or "",
            "configured": bool(normalized),
            "reachability": probe,
            "mobile_location": payload,
        }
    ), 200


@app.route("/api/location/public-url/check", methods=["GET"])
def check_trusted_public_base_url():
    conn = get_db_connection(database.DB_FILE)
    try:
        public_url = _get_trusted_public_base_url(conn)
    finally:
        conn.close()
    probe = _probe_public_base_url_reachability(public_url)
    return jsonify(
        {
            "configured": bool(public_url),
            "public_base_url": public_url or "",
            **probe,
        }
    ), 200


# ==========================================
# API: SCOPED READ-ONLY SHARED INCIDENT ACCESS (SCOPE A)
# ==========================================
@app.route("/api/shared-incidents/<token>", methods=["GET"])
def get_shared_incident(token):
    conn = get_db_connection(database.DB_FILE)
    try:
        acc, tok_row, err, code = _resolve_valid_shared_token(conn, token)
        if err:
            return jsonify({"success": False, "error": err}), code
        cursor = conn.cursor()
        images = _fetch_accident_images(cursor, acc["id"])
        payload = _serialize_shared_incident(acc, images, token, tok_row)
    finally:
        conn.close()
    return jsonify({"success": True, "incident": payload}), 200


@app.route("/api/shared-incidents/<token>/images/<int:image_id>", methods=["GET"])
def get_shared_incident_image(token, image_id):
    conn = get_db_connection(database.DB_FILE)
    try:
        acc, _tok_row, err, code = _resolve_valid_shared_token(conn, token)
        if err:
            return jsonify({"success": False, "error": err}), code
        row = conn.execute(
            "SELECT filename FROM images WHERE id = ? AND accident_id = ?",
            (image_id, acc["id"]),
        ).fetchone()
    finally:
        conn.close()

    if not row:
        return jsonify({"success": False, "error": "Image not found for this shared incident."}), 404

    filepath = os.path.join(SAVE_FOLDER, row["filename"])
    if not os.path.isfile(filepath):
        return jsonify({"success": False, "error": "Evidence image file is unavailable on disk."}), 404

    return send_from_directory(SAVE_FOLDER, row["filename"])


@app.route("/api/shared-incidents/<token>/hospitals", methods=["GET"])
def get_shared_incident_hospitals(token):
    conn = get_db_connection(database.DB_FILE)
    try:
        acc, _tok_row, err, code = _resolve_valid_shared_token(conn, token)
        if err:
            return jsonify({"success": False, "error": err}), code
    finally:
        conn.close()

    lat = _safe_coord(acc.get("latitude"))
    lon = _safe_coord(acc.get("longitude"))
    force_refresh = request.args.get("refresh", "").lower() in ("1", "true", "yes")
    requested_type = request.args.get("type") or acc.get("recommended_facility_type") or "hospital"
    facility_type = _normalize_facility_type(requested_type)
    location_meta = {
        "incident_id": acc.get("incident_id"),
        "location_name": acc.get("location_name"),
        "location_source": acc.get("location_source") or ("STATIC_DEMO_FALLBACK" if (lat is not None and lon is not None) else "LOCATION_UNAVAILABLE"),
        "location_accuracy_m": acc.get("location_accuracy_m"),
        "location_timestamp": acc.get("location_timestamp"),
        "location_fallback_reason": acc.get("location_fallback_reason"),
    }
    if lat is None or lon is None:
        fmeta = _FACILITY_META[facility_type]
        return (
            jsonify(
                {
                    "available": False,
                    "facility_type": facility_type,
                    "facility_label": fmeta["label"],
                    "hospitals": [],
                    "query_location": None,
                    "location_meta": location_meta,
                    "cached": False,
                    "stale_cache": False,
                    "error": f"Nearby {fmeta['noun_plural']} lookup skipped: incident GPS coordinates are unavailable.",
                    "google_maps_search_url": None,
                    "attribution": "Data © OpenStreetMap contributors",
                    "disclaimer": "Facility availability, emergency department readiness, and ambulance availability are not verified.",
                }
            ),
            200,
        )
    return _handle_hospitals_query(
        lat,
        lon,
        force_refresh=force_refresh,
        accident_id=acc["id"],
        incident_id=acc.get("incident_id"),
        location_meta=location_meta,
        facility_type=facility_type,
    )


@app.route("/api/accidents/<int:accident_id>/share-link", methods=["POST"])
def create_accident_share_link(accident_id):
    """Operator-only endpoint to mint a scoped read-only Scope A link for an existing incident."""
    if request.headers.get("CF-Connecting-IP"):
        return jsonify({"success": False, "error": "Forbidden: operator share-link generation is local-only."}), 403

    data = request.get_json(silent=True) or {}
    raw_expiry = data.get("expiry_hours")
    expiry_hours = None
    if raw_expiry is not None:
        try:
            expiry_hours = max(1, min(168, int(raw_expiry)))
        except (TypeError, ValueError):
            return jsonify({"success": False, "error": "expiry_hours must be an integer between 1 and 168."}), 400

    conn = get_db_connection(database.DB_FILE)
    try:
        row = conn.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,)).fetchone()
        if not row:
            return jsonify({"success": False, "error": f"Accident #{accident_id} not found"}), 404
        acc = dict(row)
        if acc.get("status") == "CANCELLED":
            return jsonify({"success": False, "error": "Cannot generate a shared incident link for a cancelled alert."}), 409

        raw_token, expires_at = _create_incident_access_token(
            conn,
            acc,
            expiry_hours=expiry_hours,
            token_purpose="OPERATOR_MANUAL",
        )
        public_base = _get_trusted_public_base_url(conn)
        _log_event(
            conn,
            accident_id,
            "INCIDENT_SHARE_CREATED",
            f"Operator generated a scoped read-only incident link for {acc['incident_id']} (expires {expires_at}).",
            status="info",
            source="OPERATOR_MANUAL",
        )
        conn.commit()
    finally:
        conn.close()

    share_path = f"/i/{raw_token}"
    share_url = f"{public_base}{share_path}" if public_base else ""
    return (
        jsonify(
            {
                "success": True,
                "accident_id": acc["id"],
                "incident_id": acc["incident_id"],
                "share_path": share_path,
                "share_url": share_url,
                "public_base_url": public_base or "",
                "public_base_url_configured": bool(public_base),
                "expires_at": expires_at,
                "location_source": acc.get("location_source"),
            }
        ),
        201,
    )


@app.route("/api/accidents/<int:accident_id>/revoke-share-tokens", methods=["POST"])
def revoke_accident_share_tokens(accident_id):
    conn = get_db_connection(database.DB_FILE)
    try:
        row = conn.execute("SELECT id, incident_id FROM accidents WHERE id = ?", (accident_id,)).fetchone()
        if not row:
            return jsonify({"success": False, "error": f"Accident #{accident_id} not found"}), 404
        revoked_count = _revoke_incident_tokens(conn, accident_id)
        _log_event(
            conn,
            accident_id,
            "INCIDENT_SHARE_REVOKED",
            f"Operator revoked {revoked_count} shared incident link(s) for {row['incident_id']}.",
            status="warning",
            source="OPERATOR_MANUAL",
        )
        conn.commit()
    finally:
        conn.close()
    return jsonify({"success": True, "revoked_count": revoked_count}), 200


@app.route("/api/test/incident-share-link", methods=["POST"])
def generate_test_incident_share_link():
    """
    Local-only credit-free mechanism to generate a scoped Scope A incident share URL
    without sending real Twilio SMS or placing SIM calls.
    """
    if not _is_share_link_test_enabled():
        return (
            jsonify(
                {
                    "success": False,
                    "error": "Share-link test mode is disabled (set ENABLE_SHARE_LINK_TEST=true or start with --enable-share-test).",
                }
            ),
            403,
        )

    # Reject forwarded external requests as defense-in-depth (in addition to companion_gateway blocking)
    if request.headers.get("CF-Connecting-IP") or request.headers.get("X-Forwarded-For"):
        return jsonify({"success": False, "error": "Forbidden: test link generator is local-only."}), 403
    remote_ip = (request.remote_addr or "").strip()
    if remote_ip and remote_ip not in ("127.0.0.1", "::1", "::ffff:127.0.0.1"):
        return jsonify({"success": False, "error": "Forbidden: only local loopback operator requests allowed."}), 403

    data = request.get_json(silent=True) or {}
    if not bool(data.get("confirm_test_link", False)):
        return jsonify({"success": False, "error": "Explicit confirm_test_link=true is required."}), 400

    req_accident_id = data.get("accident_id")
    conn = get_db_connection(database.DB_FILE)
    try:
        if req_accident_id is not None:
            acc_row = conn.execute("SELECT * FROM accidents WHERE id = ?", (int(req_accident_id),)).fetchone()
            if not acc_row:
                return jsonify({"success": False, "error": f"Accident #{req_accident_id} not found"}), 404
            acc = dict(acc_row)
            if acc.get("status") == "CANCELLED":
                return jsonify({"success": False, "error": "Cannot generate share link for a cancelled incident."}), 409
        else:
            # Create an isolated non-SMS, non-call test incident record bound to the paired device so live Mobile GPS is resolved
            acc_id, _inc_id, _sms_st, _dl, _w = _create_accident_record(
                conn,
                device_id=DEFAULT_DEVICE_ID,
                vehicle_id=VEHICLE_ID,
                accel_g=3.6,
                accel_ms2=35.3,
                gyro_dps=195.0,
                tilt_deg=58.0,
                impact_delta_g=2.5,
                trigger_reason="ISOLATED_SHARE_LINK_TEST",
                sensor_data_source="SHARE_LINK_TEST",
                is_simulated=False,
                enable_sms=False,
            )
            conn.execute(
                """
                UPDATE accidents
                SET sms_status = 'SKIPPED_TEST_MODE',
                    call_status = 'SKIPPED_TEST_MODE',
                    sms_error = 'Credit-free incident link test (SMS skipped).',
                    call_error = 'Skipped - Test Mode (credit-free incident link test suppressed SIM calling).'
                WHERE id = ?
                """,
                (acc_id,),
            )
            acc = dict(conn.execute("SELECT * FROM accidents WHERE id = ?", (acc_id,)).fetchone())

        raw_token, expires_at = _create_incident_access_token(
            conn,
            acc,
            token_purpose="CREDIT_FREE_TEST",
        )
        public_base = _get_trusted_public_base_url(conn)
        conn.commit()
    finally:
        conn.close()

    share_path = f"/i/{raw_token}"
    share_url = f"{public_base}{share_path}" if public_base else ""
    sms_preview = _build_emergency_sms(acc, share_url=share_url or None)
    sms_metrics = _estimate_sms_segments(sms_preview, include_trial_prefix=True)
    return (
        jsonify(
            {
                "success": True,
                "accident_id": acc["id"],
                "incident_id": acc["incident_id"],
                "share_path": share_path,
                "share_url": share_url,
                "public_base_url": public_base or "",
                "expires_at": expires_at,
                "sms_preview": sms_preview,
                "sms_metrics": sms_metrics,
                "notice": "No real SMS was sent and no SIM call was triggered.",
            }
        ),
        201,
    )


# ==========================================
# API: ANDROID COMPANION EMERGENCY CALLS (AUTHENTICATED)
# ==========================================
@app.after_request
def _add_companion_cors_headers(response):
    if request.path.startswith("/api/mobile-location") or request.path.startswith("/api/mobile-calls"):
        response.headers.setdefault("Access-Control-Allow-Origin", "*")
        response.headers.setdefault("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        response.headers.setdefault(
            "Access-Control-Allow-Headers",
            "Content-Type, Authorization, X-Pairing-Token",
        )
    if request.path.startswith("/api/shared-incidents") or request.path.startswith("/i/") or request.path.startswith("/api/auth") or _is_remote_request():
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
    return response


@app.route("/api/mobile-calls/<path:subpath>", methods=["OPTIONS"])
@app.route("/api/mobile-location", methods=["OPTIONS"])
@app.route("/api/mobile-location/<path:subpath>", methods=["OPTIONS"])
def handle_companion_preflight(subpath=None):
    return ("", 204)


@app.route("/api/mobile-calls/config", methods=["GET"])
def get_mobile_call_config():
    conn = get_db_connection(database.DB_FILE)
    try:
        pairing = _authenticate_pairing_token(conn)
        if not pairing:
            return jsonify({"success": False, "error": "Unauthorized: invalid or missing pairing token."}), 401

        cfg = _get_twilio_config()
        cleaned_num, num_err = _validate_emergency_phone_number(cfg.get("to_number"))
        masked_num = _mask_phone_number(cleaned_num) if cleaned_num else None
        server_enabled = _is_server_auto_call_enabled()
        device_enabled = bool(pairing.get("auto_call_enabled", 1))
        return jsonify(
            {
                "success": True,
                "device_id": pairing["device_id"],
                "vehicle_id": pairing["vehicle_id"],
                "auto_call_enabled": server_enabled and device_enabled,
                "server_auto_call_enabled": server_enabled,
                "device_auto_call_enabled": device_enabled,
                "contact_configured": cleaned_num is not None,
                "emergency_contact": cleaned_num,
                "emergency_contact_masked": masked_num,
                "contact_error": num_err,
                "call_expiry_seconds": _get_emergency_call_expiry_seconds(),
                "disclaimer": "Standard SIM outgoing call via Android Intent.ACTION_CALL only. Does not play custom audio or use paid voice APIs.",
            }
        ), 200
    finally:
        conn.close()


@app.route("/api/mobile-calls/settings", methods=["POST"])
def update_mobile_call_settings():
    data = request.get_json(silent=True) or {}
    conn = get_db_connection(database.DB_FILE)
    try:
        pairing = _authenticate_pairing_token(conn, data)
        if not pairing:
            return jsonify({"success": False, "error": "Unauthorized: invalid or missing pairing token."}), 401

        now_str = _now_str()
        prev_enabled = bool(pairing.get("auto_call_enabled", 1))
        new_enabled = bool(data.get("auto_call_enabled", prev_enabled))
        call_perm = str(data.get("call_permission") or pairing.get("android_call_permission") or "unknown").strip()[:32]
        raw_sim = data.get("sim_ready")
        sim_ready_int = (
            1 if raw_sim is True else (0 if raw_sim is False else pairing.get("android_sim_ready"))
        )

        conn.execute(
            """
            UPDATE device_pairings
            SET auto_call_enabled = ?,
                android_call_permission = ?,
                android_sim_ready = ?,
                last_call_poll_at = ?
            WHERE device_id = ?
            """,
            (1 if new_enabled else 0, call_perm, sim_ready_int, now_str, pairing["device_id"]),
        )

        if not new_enabled:
            disabled_reason = "Automatic emergency calling disabled by rider in Android Companion."
            conn.execute(
                """
                UPDATE accidents
                SET call_status = 'DISABLED',
                    call_error = COALESCE(call_error, ?)
                WHERE id IN (
                    SELECT accident_id FROM call_requests
                    WHERE device_id = ? AND status = 'PENDING'
                ) AND call_status = 'PENDING'
                """,
                (disabled_reason, pairing["device_id"]),
            )
            conn.execute(
                """
                UPDATE call_requests
                SET status = 'DISABLED',
                    completed_at = ?,
                    failure_reason = ?
                WHERE device_id = ? AND status = 'PENDING'
                """,
                (now_str, disabled_reason, pairing["device_id"]),
            )

        if new_enabled != prev_enabled:
            _log_event(
                conn,
                None,
                "CALL_SETTING_UPDATED",
                f"Android companion {'enabled' if new_enabled else 'disabled'} automatic SIM emergency calling for {pairing['device_id']} (permission: {call_perm}).",
                status="info" if new_enabled else "warning",
                source="ANDROID_COMPANION",
                timestamp=now_str,
            )

        conn.commit()
        return jsonify(
            {
                "success": True,
                "device_id": pairing["device_id"],
                "auto_call_enabled": _is_server_auto_call_enabled() and new_enabled,
                "device_auto_call_enabled": new_enabled,
                "server_auto_call_enabled": _is_server_auto_call_enabled(),
                "android_call_permission": call_perm,
                "android_sim_ready": bool(sim_ready_int) if sim_ready_int is not None else None,
            }
        ), 200
    finally:
        conn.close()


@app.route("/api/mobile-calls/pending", methods=["GET"])
def get_pending_mobile_call():
    conn = get_db_connection(database.DB_FILE)
    try:
        pairing = _authenticate_pairing_token(conn)
        if not pairing:
            return jsonify({"success": False, "error": "Unauthorized: invalid or missing pairing token."}), 401

        now_str = _now_str()
        _expire_stale_call_requests(conn, now_str)
        conn.execute(
            "UPDATE device_pairings SET last_call_poll_at = ? WHERE device_id = ?",
            (now_str, pairing["device_id"]),
        )
        conn.commit()

        server_enabled = _is_server_auto_call_enabled()
        device_enabled = bool(pairing.get("auto_call_enabled", 1))
        auto_enabled = server_enabled and device_enabled

        cfg = _get_twilio_config()
        cleaned_num, _ = _validate_emergency_phone_number(cfg.get("to_number"))
        masked_num = _mask_phone_number(cleaned_num) if cleaned_num else None

        call_request_payload = None
        if auto_enabled:
            cursor = conn.cursor()
            cursor.execute(
                """
                SELECT cr.*,
                       a.accel_g,
                       a.location_name,
                       a.latitude,
                       a.longitude,
                       a.location_source,
                       a.timestamp AS accident_timestamp,
                       a.status AS accident_status,
                       a.is_simulated
                FROM call_requests cr
                JOIN accidents a ON a.id = cr.accident_id
                WHERE cr.device_id = ?
                  AND cr.status = 'PENDING'
                  AND cr.expires_at > ?
                  AND a.status = 'ACTIVE'
                  AND a.is_simulated = 0
                ORDER BY cr.id DESC
                LIMIT 1
                """,
                (pairing["device_id"], now_str),
            )
            row = cursor.fetchone()
            if row:
                call_request_payload = {
                    "call_request_id": row["call_request_id"],
                    "accident_id": row["accident_id"],
                    "incident_id": row["incident_id"],
                    "vehicle_id": row["vehicle_id"],
                    "status": row["status"],
                    "trigger_source": row["trigger_source"],
                    "recipient_masked": row["recipient_masked"] or masked_num,
                    "created_at": row["created_at"],
                    "expires_at": row["expires_at"],
                    "accident_timestamp": row["accident_timestamp"],
                    "accel_g": row["accel_g"],
                    "location_name": row["location_name"],
                    "latitude": row["latitude"] if _has_valid_coords(row["latitude"], row["longitude"]) else None,
                    "longitude": row["longitude"] if _has_valid_coords(row["latitude"], row["longitude"]) else None,
                    "location_source": row["location_source"],
                }

        return jsonify(
            {
                "success": True,
                "device_id": pairing["device_id"],
                "vehicle_id": pairing["vehicle_id"],
                "auto_call_enabled": auto_enabled,
                "emergency_contact_masked": masked_num,
                "server_time": now_str,
                "call_request": call_request_payload,
            }
        ), 200
    finally:
        conn.close()


@app.route("/api/mobile-calls/<call_request_id>/claim", methods=["POST"])
def claim_mobile_call(call_request_id):
    data = request.get_json(silent=True) or {}
    conn = get_db_connection(database.DB_FILE)
    try:
        pairing = _authenticate_pairing_token(conn, data)
        if not pairing:
            return jsonify({"success": False, "error": "Unauthorized: invalid or missing pairing token."}), 401

        now_str = _now_str()
        _expire_stale_call_requests(conn, now_str)

        if not (_is_server_auto_call_enabled() and bool(pairing.get("auto_call_enabled", 1))):
            return jsonify({"success": False, "error": "Automatic emergency calling is disabled."}), 409

        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT cr.*, a.status AS accident_status, a.is_simulated
            FROM call_requests cr
            JOIN accidents a ON a.id = cr.accident_id
            WHERE cr.call_request_id = ? AND cr.device_id = ?
            """,
            (call_request_id, pairing["device_id"]),
        )
        cr = cursor.fetchone()
        if not cr:
            return jsonify({"success": False, "error": "Call request not found for this device."}), 404
        if cr["is_simulated"] or cr["accident_status"] != "ACTIVE":
            return jsonify({"success": False, "error": f"Call request not eligible (incident status: {cr['accident_status']})."}), 409
        if cr["status"] != "PENDING":
            return jsonify({"success": False, "error": f"Call request already {cr['status']}."}), 409
        if cr["expires_at"] <= now_str:
            return jsonify({"success": False, "error": "Call request has expired."}), 409

        cfg = _get_twilio_config()
        cleaned_num, num_err = _validate_emergency_phone_number(cfg.get("to_number"))
        if num_err:
            conn.execute(
                "UPDATE call_requests SET status = 'FAILED', completed_at = ?, failure_reason = ? WHERE id = ?",
                (now_str, num_err, cr["id"]),
            )
            conn.execute(
                "UPDATE accidents SET call_status = 'FAILED', call_error = ? WHERE id = ?",
                (num_err, cr["accident_id"]),
            )
            _log_event(
                conn,
                cr["accident_id"],
                "CALL_FAILED",
                f"Call claim rejected for {cr['incident_id']}: {num_err}",
                status="error",
                source="ANDROID_COMPANION",
                timestamp=now_str,
            )
            conn.commit()
            return jsonify({"success": False, "error": num_err}), 422

        claimed_by = str(data.get("client_device") or pairing["device_id"])[:64]
        cursor.execute(
            """
            UPDATE call_requests
            SET status = 'CLAIMED',
                claimed_at = ?,
                claimed_by_device = ?
            WHERE call_request_id = ? AND device_id = ? AND status = 'PENDING' AND expires_at > ?
            """,
            (now_str, claimed_by, call_request_id, pairing["device_id"], now_str),
        )
        if cursor.rowcount != 1:
            conn.rollback()
            return jsonify({"success": False, "error": "Call request was already claimed or expired."}), 409

        masked = _mask_phone_number(cleaned_num)
        conn.execute(
            """
            UPDATE accidents
            SET call_status = 'CLAIMED',
                call_claimed_at = ?,
                call_recipient_masked = COALESCE(call_recipient_masked, ?)
            WHERE id = ?
            """,
            (now_str, masked, cr["accident_id"]),
        )
        _log_event(
            conn,
            cr["accident_id"],
            "CALL_REQUEST_CLAIMED",
            f"Android companion claimed call request {call_request_id} for {cr['incident_id']} ({masked}).",
            status="info",
            source="ANDROID_COMPANION",
            timestamp=now_str,
        )
        conn.commit()
        return jsonify(
            {
                "success": True,
                "call_request_id": call_request_id,
                "accident_id": cr["accident_id"],
                "incident_id": cr["incident_id"],
                "phone_number": cleaned_num,
                "recipient_masked": masked,
                "claimed_at": now_str,
                "status": "CLAIMED",
            }
        ), 200
    finally:
        conn.close()


@app.route("/api/mobile-calls/<call_request_id>/ack", methods=["POST"])
def acknowledge_mobile_call(call_request_id):
    data = request.get_json(silent=True) or {}
    conn = get_db_connection(database.DB_FILE)
    try:
        pairing = _authenticate_pairing_token(conn, data)
        if not pairing:
            return jsonify({"success": False, "error": "Unauthorized: invalid or missing pairing token."}), 401

        req_status = str(data.get("status") or "").strip().upper()
        allowed_ack_statuses = (
            "CALL_INITIATED",
            "USER_INTERACTION_REQUIRED",
            "CALL_BLOCKED",
            "PERMISSION_UNAVAILABLE",
            "FAILED",
        )
        if req_status not in allowed_ack_statuses:
            return jsonify(
                {
                    "success": False,
                    "error": (
                        "Invalid call ack status. Allowed values: CALL_INITIATED, USER_INTERACTION_REQUIRED, "
                        "CALL_BLOCKED, PERMISSION_UNAVAILABLE, or FAILED (answered/completed cannot be assumed)."
                    ),
                }
            ), 400

        reason = str(data.get("reason") or "").strip()[:300] or None
        now_str = _now_str()

        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT cr.*, a.status AS accident_status
            FROM call_requests cr
            JOIN accidents a ON a.id = cr.accident_id
            WHERE cr.call_request_id = ? AND cr.device_id = ?
            """,
            (call_request_id, pairing["device_id"]),
        )
        cr = cursor.fetchone()
        if not cr:
            return jsonify({"success": False, "error": "Call request not found for this device."}), 404
        if cr["accident_status"] == "CANCELLED" or cr["status"] == "CANCELLED":
            return jsonify({"success": False, "error": "Incident was cancelled; call acknowledgment rejected."}), 409
        if cr["status"] not in ("PENDING", "CLAIMED", "NOTIFICATION_TAPPED"):
            return jsonify({"success": False, "error": f"Call request already finalized with status {cr['status']}."}), 409

        if req_status == "CALL_INITIATED":
            cursor.execute(
                """
                UPDATE call_requests
                SET status = 'CALL_INITIATED',
                    claimed_at = COALESCE(claimed_at, ?),
                    initiated_at = ?,
                    completed_at = ?,
                    failure_reason = NULL
                WHERE id = ? AND status IN ('PENDING', 'CLAIMED', 'NOTIFICATION_TAPPED')
                """,
                (now_str, now_str, now_str, cr["id"]),
            )
            if cursor.rowcount != 1:
                conn.rollback()
                return jsonify({"success": False, "error": "Failed to transition call request status."}), 409
            conn.execute(
                """
                UPDATE accidents
                SET call_status = 'CALL_INITIATED',
                    call_claimed_at = COALESCE(call_claimed_at, ?),
                    call_initiated_at = ?,
                    call_error = NULL
                WHERE id = ?
                """,
                (now_str, now_str, cr["accident_id"]),
            )
            _log_event(
                conn,
                cr["accident_id"],
                "CALL_INITIATED",
                f"Android companion launched SIM Intent.ACTION_CALL ({call_request_id}) for {cr['incident_id']} to {cr['recipient_masked'] or 'emergency contact'} (dialer outcome not verified).",
                status="success",
                source="ANDROID_COMPANION",
                timestamp=now_str,
            )
        else:
            default_reasons = {
                "USER_INTERACTION_REQUIRED": "Android restricted automatic background/locked call launch; actionable tap-to-call notification posted.",
                "CALL_BLOCKED": "Automatic call launch was blocked by Android security policy.",
                "PERMISSION_UNAVAILABLE": "CALL_PHONE runtime permission unavailable on companion phone.",
                "FAILED": "Android companion could not initiate SIM call.",
            }
            err_msg = reason or default_reasons.get(req_status, "Android companion could not initiate SIM call.")
            cursor.execute(
                """
                UPDATE call_requests
                SET status = ?,
                    completed_at = ?,
                    failure_reason = ?
                WHERE id = ? AND status IN ('PENDING', 'CLAIMED', 'NOTIFICATION_TAPPED')
                """,
                (req_status, now_str, err_msg, cr["id"]),
            )
            if cursor.rowcount != 1:
                conn.rollback()
                return jsonify({"success": False, "error": "Failed to record call status update."}), 409
            conn.execute(
                """
                UPDATE accidents
                SET call_status = ?,
                    call_error = ?
                WHERE id = ?
                """,
                (req_status, err_msg, cr["accident_id"]),
            )
            _log_event(
                conn,
                cr["accident_id"],
                f"CALL_{req_status}",
                f"Android companion reported {req_status} ({call_request_id}) for {cr['incident_id']}: {err_msg}",
                status="warning" if req_status == "USER_INTERACTION_REQUIRED" else "error",
                source="ANDROID_COMPANION",
                timestamp=now_str,
            )

        conn.commit()
        return jsonify(
            {
                "success": True,
                "call_request_id": call_request_id,
                "accident_id": cr["accident_id"],
                "incident_id": cr["incident_id"],
                "status": req_status,
                "updated_at": now_str,
            }
        ), 200
    finally:
        conn.close()


@app.route("/api/mobile-calls/<call_request_id>/notification-authorize", methods=["POST"])
def authorize_notification_mobile_call(call_request_id):
    """Revalidate and atomically authorize a user tap on an emergency notification."""
    data = request.get_json(silent=True) or {}
    conn = get_db_connection(database.DB_FILE)
    try:
        pairing = _authenticate_pairing_token(conn, data)
        if not pairing:
            return jsonify({"success": False, "code": "UNAUTHORIZED", "error": "Unauthorized: invalid or missing pairing token."}), 401

        now_str = _now_str()
        _expire_stale_call_requests(conn, now_str)

        if not (_is_server_auto_call_enabled() and bool(pairing.get("auto_call_enabled", 1))):
            return jsonify(
                {
                    "success": False,
                    "code": "DISABLED",
                    "error": "Automatic emergency calling is currently disabled.",
                }
            ), 409

        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT cr.*, a.status AS accident_status, a.is_simulated
            FROM call_requests cr
            JOIN accidents a ON a.id = cr.accident_id
            WHERE cr.call_request_id = ? AND cr.device_id = ?
            """,
            (call_request_id, pairing["device_id"]),
        )
        cr = cursor.fetchone()
        if not cr:
            return jsonify({"success": False, "code": "NOT_FOUND", "error": "Emergency call request not found for this paired device."}), 404
        if cr["is_simulated"]:
            return jsonify({"success": False, "code": "SIMULATED", "error": "Simulated incidents cannot initiate real emergency calls."}), 409
        if cr["accident_status"] == "CANCELLED" or cr["status"] == "CANCELLED":
            return jsonify({"success": False, "code": "CANCELLED", "error": "Emergency alert was cancelled; automatic call is aborted."}), 409
        if cr["accident_status"] == "RESOLVED":
            return jsonify({"success": False, "code": "RESOLVED", "error": "Incident has already been marked resolved."}), 409
        if cr["accident_status"] != "ACTIVE":
            return jsonify({"success": False, "code": "INELIGIBLE", "error": f"Incident is not active (status: {cr['accident_status']})."}), 409
        if cr["status"] in ("CALL_INITIATED", "NOTIFICATION_TAPPED"):
            return jsonify(
                {
                    "success": False,
                    "code": "ALREADY_HANDLED",
                    "error": f"This emergency call request was already handled ({cr['status']}).",
                }
            ), 409
        if cr["status"] == "EXPIRED" or (cr["expires_at"] and cr["expires_at"] <= now_str):
            return jsonify(
                {
                    "success": False,
                    "code": "EXPIRED",
                    "error": f"This emergency call request expired at {cr['expires_at']}. Use manual dial if you still need assistance.",
                }
            ), 410
        if cr["status"] not in ("PENDING", "CLAIMED", "USER_INTERACTION_REQUIRED", "CALL_BLOCKED", "PERMISSION_UNAVAILABLE"):
            return jsonify(
                {
                    "success": False,
                    "code": "ALREADY_FINALIZED",
                    "error": f"Emergency call request is no longer active (status: {cr['status']}).",
                }
            ), 409

        cfg = _get_twilio_config()
        cleaned_num, num_err = _validate_emergency_phone_number(cfg.get("to_number"))
        if num_err:
            conn.execute(
                "UPDATE call_requests SET status = 'FAILED', completed_at = ?, failure_reason = ? WHERE id = ?",
                (now_str, num_err, cr["id"]),
            )
            conn.execute(
                "UPDATE accidents SET call_status = 'FAILED', call_error = ? WHERE id = ?",
                (num_err, cr["accident_id"]),
            )
            _log_event(
                conn,
                cr["accident_id"],
                "CALL_FAILED",
                f"Notification tap authorization failed for {cr['incident_id']}: {num_err}",
                status="error",
                source="ANDROID_COMPANION",
                timestamp=now_str,
            )
            conn.commit()
            return jsonify({"success": False, "code": "INVALID_CONTACT", "error": num_err}), 422

        masked = _mask_phone_number(cleaned_num)
        cursor.execute(
            """
            UPDATE call_requests
            SET status = 'NOTIFICATION_TAPPED',
                claimed_at = COALESCE(claimed_at, ?),
                failure_reason = NULL
            WHERE id = ?
              AND status IN ('PENDING', 'CLAIMED', 'USER_INTERACTION_REQUIRED', 'CALL_BLOCKED', 'PERMISSION_UNAVAILABLE')
              AND expires_at > ?
            """,
            (now_str, cr["id"], now_str),
        )
        if cursor.rowcount != 1:
            conn.rollback()
            return jsonify(
                {
                    "success": False,
                    "code": "CONFLICT",
                    "error": "Call request already handled or expired concurrently.",
                }
            ), 409

        conn.execute(
            """
            UPDATE accidents
            SET call_status = 'NOTIFICATION_TAPPED',
                call_claimed_at = COALESCE(call_claimed_at, ?),
                call_recipient_masked = COALESCE(call_recipient_masked, ?),
                call_error = NULL
            WHERE id = ?
            """,
            (now_str, masked, cr["accident_id"]),
        )
        _log_event(
            conn,
            cr["accident_id"],
            "CALL_NOTIFICATION_TAPPED",
            f"Rider tapped emergency notification ({call_request_id}) for {cr['incident_id']}; revalidated active request.",
            status="info",
            source="ANDROID_COMPANION",
            timestamp=now_str,
        )
        conn.commit()
        return jsonify(
            {
                "success": True,
                "call_request_id": call_request_id,
                "accident_id": cr["accident_id"],
                "incident_id": cr["incident_id"],
                "phone_number": cleaned_num,
                "recipient_masked": masked,
                "status": "NOTIFICATION_TAPPED",
                "expires_at": cr["expires_at"],
                "authorized_at": now_str,
            }
        ), 200
    finally:
        conn.close()


# ==========================================
# NEARBY HOSPITALS (OPENSTREETMAP OVERPASS)
# ==========================================
def _log_hospital_event(conn, accident_id, event_type, description, status="info", force_log=False):
    """Record hospital lookup outcomes in system event_logs while avoiding poll log spam."""
    if not force_log and accident_id is not None:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT timestamp FROM event_logs
            WHERE accident_id = ? AND event_type = ?
            ORDER BY id DESC LIMIT 1
            """,
            (accident_id, event_type),
        )
        prev = cursor.fetchone()
        if prev:
            prev_dt = _parse_dt(prev["timestamp"])
            if prev_dt and (_now() - prev_dt).total_seconds() < 60:
                return
    _log_event(conn, accident_id, event_type, description, status=status, source="SYSTEM")


def _handle_hospitals_query(
    lat,
    lon,
    force_refresh=False,
    accident_id=None,
    incident_id=None,
    location_meta=None,
    facility_type="hospital",
):
    ftype = _normalize_facility_type(facility_type)
    fmeta = _FACILITY_META[ftype]
    coord_key = f"{ftype}:{lat:.5f},{lon:.5f}" if ftype != "hospital" else f"{lat:.5f},{lon:.5f}"
    google_maps_search_url = f"https://www.google.com/maps/search/{fmeta['maps_query']}/@{lat},{lon},14z"
    loc_label = f" for {incident_id}" if incident_id else ""

    stale_cached_payload = None
    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT payload_json, fetched_at FROM hospital_cache WHERE coord_key = ?", (coord_key,))
        cached = cursor.fetchone()
        if cached:
            stale_cached_payload = json.loads(cached["payload_json"])
            stale_cached_payload.setdefault("facility_type", ftype)
            stale_cached_payload.setdefault("facility_label", fmeta["label"])
            stale_cached_payload.setdefault("google_maps_search_url", google_maps_search_url)
            if location_meta:
                stale_cached_payload["location_meta"] = location_meta
            fetched_dt = _parse_dt(cached["fetched_at"])
            if (
                not force_refresh
                and fetched_dt
                and (_now() - fetched_dt).total_seconds() < HOSPITAL_CACHE_TTL_SECONDS
            ):
                stale_cached_payload["cached"] = True
                stale_cached_payload["stale_cache"] = False
                stale_cached_payload["attribution"] = "Data (c) OpenStreetMap contributors (Overpass API)"
                return jsonify(stale_cached_payload), 200
    finally:
        conn.close()

    disclaimer = (
        "Data © OpenStreetMap contributors (Overpass API). Approximate straight-line distances from "
        "stored incident coordinates. Facility availability, emergency department readiness, and "
        "ambulance availability are not verified."
    )
    try:
        hospitals, radius_m, source_endpoint, query_meta = _query_overpass_hospitals(lat, lon, facility_type=ftype)
        payload = {
            "available": True,
            "facility_type": ftype,
            "facility_label": fmeta["label"],
            "cached": False,
            "stale_cache": False,
            "source_endpoint": source_endpoint,
            "query_meta": query_meta,
            "attribution": "Data © OpenStreetMap contributors (Overpass API)",
            "query_location": {"latitude": lat, "longitude": lon, "radius_m": radius_m},
            "location_meta": location_meta,
            "hospitals": hospitals,
            "fetched_at": _now_str(),
            "google_maps_search_url": google_maps_search_url,
            "disclaimer": disclaimer,
        }
        conn2 = get_db_connection(database.DB_FILE)
        try:
            conn2.execute(
                """
                INSERT INTO hospital_cache (coord_key, payload_json, fetched_at)
                VALUES (?, ?, ?)
                ON CONFLICT(coord_key) DO UPDATE SET payload_json = excluded.payload_json, fetched_at = excluded.fetched_at
                """,
                (coord_key, json.dumps(payload), _now_str()),
            )
            if hospitals:
                _log_hospital_event(
                    conn2,
                    accident_id,
                    "HOSPITAL_LOOKUP_SUCCESS",
                    (
                        f"Identified {len(hospitals)} nearby {fmeta['noun_plural']} within {radius_m // 1000} km "
                        f"via {source_endpoint} (HTTP {query_meta.get('http_status')}, {query_meta.get('duration_ms')}ms){loc_label}."
                    ),
                    status="info",
                    force_log=force_refresh,
                )
            else:
                _log_hospital_event(
                    conn2,
                    accident_id,
                    "HOSPITAL_LOOKUP_EMPTY",
                    (
                        f"No {fmeta['noun_plural']} returned within 10 km via {source_endpoint} "
                        f"(HTTP {query_meta.get('http_status')}, {query_meta.get('duration_ms')}ms){loc_label}."
                    ),
                    status="warning",
                    force_log=force_refresh,
                )
            conn2.commit()
        finally:
            conn2.close()
        return jsonify(payload), 200
    except Exception as exc:
        print(f"[Overpass] {fmeta['noun_plural']} lookup failed across endpoints: {exc}")
        conn3 = get_db_connection(database.DB_FILE)
        try:
            _log_hospital_event(
                conn3,
                accident_id,
                "HOSPITAL_LOOKUP_FAILED",
                f"Nearby {fmeta['noun_plural']} lookup failed across Overpass endpoints{loc_label}: {exc}",
                status="error",
                force_log=force_refresh,
            )
            conn3.commit()
        finally:
            conn3.close()

        if stale_cached_payload and stale_cached_payload.get("hospitals"):
            stale_cached_payload["cached"] = True
            stale_cached_payload["stale_cache"] = True
            stale_cached_payload["attribution"] = "Data © OpenStreetMap contributors (Overpass API)"
            stale_cached_payload["warning"] = (
                "Live OpenStreetMap Overpass APIs are currently unreachable; showing previously cached results."
            )
            return jsonify(stale_cached_payload), 200

        return jsonify(
            {
                "available": False,
                "facility_type": ftype,
                "facility_label": fmeta["label"],
                "cached": False,
                "stale_cache": False,
                "attribution": "Data © OpenStreetMap contributors (Overpass API)",
                "query_location": {"latitude": lat, "longitude": lon},
                "location_meta": location_meta,
                "hospitals": [],
                "google_maps_search_url": google_maps_search_url,
                "error": f"Nearby {fmeta['noun_plural']} lookup temporarily unavailable across OpenStreetMap Overpass endpoints.",
                "disclaimer": disclaimer,
            }
        ), 200


@app.route("/api/hospitals", methods=["GET"])
def get_nearby_hospitals():
    lat = _safe_coord(request.args.get("lat")) or float(LATITUDE)
    lon = _safe_coord(request.args.get("lon")) or float(LONGITUDE)
    force_refresh = request.args.get("refresh", "").lower() in ("1", "true", "yes")
    facility_type = _normalize_facility_type(request.args.get("type"))
    return _handle_hospitals_query(lat, lon, force_refresh=force_refresh, facility_type=facility_type)


@app.route("/api/accidents/<int:accident_id>/hospitals", methods=["GET"])
def get_accident_hospitals(accident_id):
    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT id, incident_id, latitude, longitude, location_name,
                   location_source, location_accuracy_m, location_timestamp, location_fallback_reason,
                   recommended_facility_type
            FROM accidents WHERE id = ?
            """,
            (accident_id,),
        )
        row = cursor.fetchone()
    finally:
        conn.close()

    if not row:
        return jsonify({"error": f"Accident #{accident_id} not found"}), 404

    lat = _safe_coord(row["latitude"])
    lon = _safe_coord(row["longitude"])
    force_refresh = request.args.get("refresh", "").lower() in ("1", "true", "yes")
    requested_type = request.args.get("type") or row["recommended_facility_type"] or "hospital"
    facility_type = _normalize_facility_type(requested_type)
    location_meta = {
        "incident_id": row["incident_id"],
        "location_name": row["location_name"],
        "location_source": row["location_source"] or ("STATIC_DEMO_FALLBACK" if (lat is not None and lon is not None) else "LOCATION_UNAVAILABLE"),
        "location_accuracy_m": row["location_accuracy_m"],
        "location_timestamp": row["location_timestamp"],
        "location_fallback_reason": row["location_fallback_reason"],
    }
    if lat is None or lon is None:
        fmeta = _FACILITY_META[facility_type]
        return (
            jsonify(
                {
                    "available": False,
                    "facility_type": facility_type,
                    "facility_label": fmeta["label"],
                    "hospitals": [],
                    "query_location": None,
                    "location_meta": location_meta,
                    "cached": False,
                    "stale_cache": False,
                    "error": f"Nearby {fmeta['noun_plural']} lookup skipped: incident GPS coordinates are unavailable.",
                    "google_maps_search_url": None,
                    "attribution": "Data © OpenStreetMap contributors",
                    "disclaimer": "Facility availability, emergency department readiness, and ambulance availability are not verified.",
                }
            ),
            200,
        )
    return _handle_hospitals_query(
        lat,
        lon,
        force_refresh=force_refresh,
        accident_id=row["id"],
        incident_id=row["incident_id"],
        location_meta=location_meta,
        facility_type=facility_type,
    )


# ==========================================
# API: SYSTEM STATISTICS
# ==========================================
@app.route("/api/stats", methods=["GET"])
def get_stats():
    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()

        cursor.execute("SELECT COUNT(*) as cnt FROM accidents")
        total_accidents = cursor.fetchone()["cnt"]

        cursor.execute("SELECT COUNT(*) as cnt FROM accidents WHERE is_simulated = 0")
        hardware_accidents = cursor.fetchone()["cnt"]

        cursor.execute("SELECT COUNT(*) as cnt FROM accidents WHERE is_simulated = 1")
        simulated_accidents = cursor.fetchone()["cnt"]

        cursor.execute("SELECT COUNT(*) as cnt FROM images")
        total_images = cursor.fetchone()["cnt"]

        cursor.execute("SELECT COUNT(*) as cnt FROM accidents WHERE sms_status IN ('SENT', 'SUBMITTED', 'DELIVERED')")
        total_alerts = cursor.fetchone()["cnt"]

        # Latest accident (any)
        cursor.execute("SELECT * FROM accidents ORDER BY id DESC LIMIT 1")
        latest_acc_row = cursor.fetchone()
        latest_accident = None
        if latest_acc_row:
            latest_accident = _serialize_accident(
                latest_acc_row, _fetch_accident_images(cursor, latest_acc_row["id"])
            )

        # Active pending countdown alert
        cursor.execute(
            """
            SELECT * FROM accidents
            WHERE sms_status = 'PENDING' AND status = 'ACTIVE'
            ORDER BY id DESC LIMIT 1
            """
        )
        pending_row = cursor.fetchone()
        pending_alert = None
        if pending_row:
            pending_alert = _serialize_accident(
                pending_row, _fetch_accident_images(cursor, pending_row["id"])
            )

        is_remote = _is_remote_request()
        device_status = _get_device_status_payload(conn)
        mobile_location = _get_mobile_location_status_payload(conn, include_token=not is_remote)
    finally:
        conn.close()

    return jsonify(
        {
            "total_accidents": total_accidents,
            "hardware_accidents": hardware_accidents,
            "simulated_accidents": simulated_accidents,
            "total_images": total_images,
            "total_alerts": total_alerts,
            "system_status": "ONLINE",
            "backend_connected": True,
            "access_scope": "remote" if is_remote else "local",
            "sms_test_suppressed": False if is_remote else (bool(app.config.get("SKIP_SMS_FOR_CALL_TEST")) or _is_hardware_evidence_test_enabled()),
            "hardware_evidence_test_mode": False if is_remote else _is_hardware_evidence_test_enabled(),
            "severity_enabled": severity_analyzer.is_severity_enabled(),
            "severity_provider": None if is_remote else severity_analyzer.get_severity_provider(),
            "severity_high_skips_cancel_window": severity_analyzer.is_high_skips_cancel_window(),
            "severity_medium_auto_call": severity_analyzer.is_medium_auto_call_enabled(),
            "device_status": device_status,
            "mobile_location": mobile_location,
            "buzzer_active": False,
            "active_buzzer_accident_id": None,
            "latest_accident": latest_accident,
            "pending_alert": pending_alert,
            "demo_location": {
                "location_name": LOCATION_NAME,
                "latitude": LATITUDE,
                "longitude": LONGITUDE,
            },
            "prototype_info": {
                "current_prototype": "ESP32-CAM PoC: 5 post-impact JPEG frames over Wi-Fi, MPU6050 impact/gyro/tilt telemetry, preconfigured demo coordinates, Twilio SMS.",
                "proposed_final_product": "Raspberry Pi 5 production unit: continuous 30s video ring buffer (15s pre-crash + 15s post-crash), live GPS module, independent 4G/LTE cellular connectivity.",
            },
        }
    )


# ==========================================
# API: ACCIDENTS LIST & DETAIL
# ==========================================
@app.route("/api/accidents", methods=["GET"])
def get_accidents():
    conn = get_db_connection(database.DB_FILE)
    try:
        _expire_stale_call_requests(conn)
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM call_requests")
        cr_map = {r["accident_id"]: dict(r) for r in cursor.fetchall()}
        cursor.execute("SELECT * FROM accidents ORDER BY id DESC")
        rows = cursor.fetchall()
        accidents = [
            _serialize_accident(
                r,
                _fetch_accident_images(cursor, r["id"]),
                call_request=cr_map.get(r["id"]),
            )
            for r in rows
        ]
    finally:
        conn.close()
    return jsonify({"accidents": accidents})


@app.route("/api/accidents/<int:accident_id>", methods=["GET"])
def get_accident_detail(accident_id):
    conn = get_db_connection(database.DB_FILE)
    try:
        _expire_stale_call_requests(conn)
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        acc_row = cursor.fetchone()
        if not acc_row:
            return jsonify({"error": f"Accident #{accident_id} not found"}), 404

        images = _fetch_accident_images(cursor, accident_id)
        cursor.execute("SELECT * FROM event_logs WHERE accident_id = ? ORDER BY id ASC", (accident_id,))
        timeline = [_serialize_log(log) for log in cursor.fetchall()]
        cursor.execute("SELECT * FROM call_requests WHERE accident_id = ?", (accident_id,))
        cr_row = cursor.fetchone()
        assessments = _fetch_severity_assessments(cursor, accident_id)
        accident = _serialize_accident(
            acc_row,
            images=images,
            timeline=timeline,
            call_request=dict(cr_row) if cr_row else None,
            severity_assessments=assessments,
        )
    finally:
        conn.close()
    return jsonify({"accident": accident})


# ==========================================
# API: LATER PHOTO UPLOAD & SEVERITY TRIAGE
# ==========================================
_ALLOWED_LATER_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}
_MAX_LATER_IMAGE_BYTES = 5 * 1024 * 1024


@app.route("/api/accidents/<int:accident_id>/images", methods=["POST"])
def upload_later_accident_image(accident_id):
    """Attach follow-up photo(s) to an existing incident and re-run severity analysis."""
    file_obj = request.files.get("image") or request.files.get("file")
    if not file_obj or not file_obj.filename:
        return jsonify({"success": False, "error": "Please attach an image file (field 'image' or 'file')."}), 400

    ext = os.path.splitext(file_obj.filename)[1].lower()
    if ext not in _ALLOWED_LATER_IMAGE_EXTS:
        return jsonify({"success": False, "error": "Unsupported file type. Use JPG, PNG, or WEBP."}), 400

    raw_bytes = file_obj.read(_MAX_LATER_IMAGE_BYTES + 1)
    if not raw_bytes:
        return jsonify({"success": False, "error": "Uploaded image is empty."}), 400
    if len(raw_bytes) > _MAX_LATER_IMAGE_BYTES:
        return jsonify({"success": False, "error": "Image exceeds maximum size of 5 MB."}), 413

    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id, incident_id FROM accidents WHERE id = ?", (accident_id,))
        acc_row = cursor.fetchone()
        if not acc_row:
            return jsonify({"success": False, "error": f"Accident #{accident_id} not found"}), 404
        incident_id = acc_row["incident_id"]

        if not os.path.exists(SAVE_FOLDER):
            os.makedirs(SAVE_FOLDER, exist_ok=True)
        filename = f"{_now().strftime('%Y%m%d_%H%M%S_%f')}_later{ext}"
        filepath = os.path.join(SAVE_FOLDER, filename)
        with open(filepath, "wb") as f:
            f.write(raw_bytes)

        now_str = _now_str()
        cursor.execute(
            "INSERT INTO images (accident_id, filename, timestamp, source) VALUES (?, ?, ?, 'LATER_UPLOAD')",
            (accident_id, filename, now_str),
        )
        image_id = cursor.lastrowid
        cursor.execute("SELECT COUNT(*) as count FROM images WHERE accident_id = ?", (accident_id,))
        img_count = cursor.fetchone()["count"]
        cursor.execute("UPDATE accidents SET images_count = ? WHERE id = ?", (img_count, accident_id))
        _log_event(
            conn,
            accident_id,
            "IMAGE_UPLOADED",
            f"Follow-up photo uploaded by operator ({filename}) for {incident_id}.",
            status="info",
            source="OPERATOR_MANUAL",
            timestamp=now_str,
        )
        conn.commit()
    finally:
        conn.close()

    _cancel_severity_timer(accident_id)
    reanalyzed = False
    if severity_analyzer.is_severity_enabled():
        run_sync = request.args.get("sync", "").lower() in ("1", "true", "yes")
        if run_sync:
            run_severity_analysis_sync(accident_id, trigger_reason="LATER_PHOTO_UPLOAD")
            reanalyzed = True
        else:
            _schedule_severity_analysis(accident_id, trigger_reason="LATER_PHOTO_UPLOAD", delay_seconds=0)
            reanalyzed = True

    conn2 = get_db_connection(database.DB_FILE)
    try:
        cur2 = conn2.cursor()
        cur2.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        row2 = cur2.fetchone()
        images2 = _fetch_accident_images(cur2, accident_id)
        assessments2 = _fetch_severity_assessments(cur2, accident_id)
        acc_payload = _serialize_accident(row2, images=images2, severity_assessments=assessments2)
    finally:
        conn2.close()

    return (
        jsonify(
            {
                "success": True,
                "image_id": image_id,
                "filename": filename,
                "reanalysis_triggered": reanalyzed,
                "accident": acc_payload,
            }
        ),
        201,
    )


@app.route("/api/accidents/<int:accident_id>/analyze-severity", methods=["POST"])
def trigger_manual_severity_analysis(accident_id):
    """Manually run or re-run severity analysis on all photos attached to an incident."""
    conn = get_db_connection(database.DB_FILE)
    try:
        cur = conn.cursor()
        cur.execute("SELECT id, incident_id FROM accidents WHERE id = ?", (accident_id,))
        if not cur.fetchone():
            return jsonify({"success": False, "error": f"Accident #{accident_id} not found"}), 404
    finally:
        conn.close()

    data = request.get_json(silent=True) or {}
    note = str(data.get("note") or "").strip()
    reason = f"MANUAL_REANALYSIS: {note[:80]}" if note else "MANUAL_REANALYSIS"
    _cancel_severity_timer(accident_id)
    run_severity_analysis_sync(accident_id, trigger_reason=reason)

    conn2 = get_db_connection(database.DB_FILE)
    try:
        cur2 = conn2.cursor()
        cur2.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        row2 = cur2.fetchone()
        images2 = _fetch_accident_images(cur2, accident_id)
        assessments2 = _fetch_severity_assessments(cur2, accident_id)
        acc_payload = _serialize_accident(row2, images=images2, severity_assessments=assessments2)
    finally:
        conn2.close()

    return jsonify({"success": True, "accident": acc_payload}), 200


@app.route("/api/accidents/<int:accident_id>/severity-override", methods=["POST"])
def override_accident_severity(accident_id):
    """Operator manually overrides severity (MEDIUM or HIGH only; LOW is disallowed)."""
    data = request.get_json(silent=True) or {}
    new_sev = str(data.get("severity_level") or "").strip().upper()
    if new_sev not in severity_analyzer.VALID_SEVERITIES:
        return (
            jsonify(
                {
                    "success": False,
                    "error": "severity_level must be 'MEDIUM' or 'HIGH' (LOW is disabled for safety).",
                }
            ),
            400,
        )
    req_action = str(data.get("recommended_action") or "").strip().upper() or None
    action, facility_type = severity_analyzer.map_action_and_facility(new_sev, req_action)
    note = str(data.get("note") or "").strip()[:200]
    summary = note or (
        "Operator manually set severity to HIGH; emergency hospital recommended."
        if new_sev == "HIGH"
        else f"Operator manually set severity to MEDIUM ({action.replace('_', ' ').lower()} recommended)."
    )

    _cancel_severity_timer(accident_id)
    result = {
        "severity_level": new_sev,
        "effective_severity": new_sev,
        "recommended_action": action,
        "recommended_facility_type": facility_type,
        "confidence": None,
        "summary": summary,
        "findings": {"visual_clues": [], "uncertainties": [], "override_note": note or None},
        "sensor_floor_applied": False,
        "is_fallback": False,
        "provider": "operator",
        "model_name": "manual-override",
        "source": "OPERATOR_OVERRIDE",
        "image_ids": [],
        "latency_ms": 0,
        "error_message": None,
    }
    updated_acc, should_fast_track = _persist_severity_result(
        accident_id, result, trigger_reason="OPERATOR_OVERRIDE", is_override=True
    )
    if not updated_acc:
        return jsonify({"success": False, "error": f"Accident #{accident_id} not found"}), 404

    if should_fast_track:
        _dispatch_sms_for_accident(accident_id, trigger_source="SEVERITY_HIGH_FAST_TRACK")

    conn2 = get_db_connection(database.DB_FILE)
    try:
        cur2 = conn2.cursor()
        cur2.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        row2 = cur2.fetchone()
        images2 = _fetch_accident_images(cur2, accident_id)
        assessments2 = _fetch_severity_assessments(cur2, accident_id)
        acc_payload = _serialize_accident(row2, images=images2, severity_assessments=assessments2)
    finally:
        conn2.close()

    return (
        jsonify(
            {
                "success": True,
                "fast_tracked": bool(should_fast_track),
                "accident": acc_payload,
            }
        ),
        200,
    )


# ==========================================
# API: IMAGES & LOGS
# ==========================================
@app.route("/api/images", methods=["GET"])
def get_all_images():
    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT i.id, i.accident_id, i.filename, i.timestamp, a.location_name, a.incident_id, a.is_simulated
            FROM images i
            LEFT JOIN accidents a ON i.accident_id = a.id
            ORDER BY i.id DESC
            """
        )
        images = [
            {
                "id": r["id"],
                "accident_id": r["accident_id"],
                "incident_id": r["incident_id"],
                "is_simulated": bool(r["is_simulated"]) if r["is_simulated"] is not None else False,
                "filename": r["filename"],
                "timestamp": r["timestamp"],
                "location_name": r["location_name"],
                "url": f"/images/{r['filename']}",
            }
            for r in cursor.fetchall()
        ]
    finally:
        conn.close()
    return jsonify({"images": images})


@app.route("/api/logs", methods=["GET"])
def get_logs():
    limit = request.args.get("limit", 100, type=int)
    event_type = request.args.get("type", None, type=str)
    accident_id = request.args.get("accident_id", None, type=int)

    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        query = "SELECT * FROM event_logs WHERE 1=1"
        params = []
        if event_type:
            query += " AND event_type = ?"
            params.append(event_type)
        if accident_id:
            query += " AND accident_id = ?"
            params.append(accident_id)
        query += " ORDER BY id DESC LIMIT ?"
        params.append(limit)
        cursor.execute(query, params)
        logs = [_serialize_log(r) for r in cursor.fetchall()]
    finally:
        conn.close()
    return jsonify({"logs": logs})


# ==========================================
# API: FALSE ALARM CANCELLATION & IMMEDIATE SOS
# ==========================================
@app.route("/api/accidents/<int:accident_id>/cancel", methods=["POST"])
def cancel_accident_alert(accident_id):
    """Cancel pending emergency SMS within the 15s window while preserving black-box evidence."""
    data = request.get_json(silent=True) or {}
    reason = data.get("reason") or "Rider or operator confirmed safe within cancellation window."
    now_str = _now_str()

    with sms_dispatch_lock:
        _cancel_active_timer(accident_id)
        conn = get_db_connection(database.DB_FILE)
        try:
            cursor = conn.cursor()
            cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
            existing = cursor.fetchone()
            if not existing:
                return jsonify({"success": False, "error": f"Accident #{accident_id} not found"}), 404

            cursor.execute(
                """
                UPDATE accidents
                SET sms_status = 'CANCELLED',
                    status = 'CANCELLED',
                    call_status = 'CANCELLED',
                    response_status = 'FALSE_ALARM_CANCELLED',
                    cancelled_at = ?,
                    buzzer_status = CASE
                        WHEN buzzer_status = 'ACTIVATED' THEN 'LOCAL_PULSE_COMPLETED'
                        ELSE buzzer_status
                    END
                WHERE id = ? AND sms_status = 'PENDING'
                """,
                (now_str, accident_id),
            )
            if cursor.rowcount != 1:
                conn.rollback()
                return (
                    jsonify(
                        {
                            "success": False,
                            "error": f"Cannot cancel alert: current SMS status is {existing['sms_status']}.",
                            "sms_status": existing["sms_status"],
                        }
                    ),
                    409,
                )

            conn.execute(
                """
                UPDATE call_requests
                SET status = 'CANCELLED',
                    completed_at = ?,
                    failure_reason = 'Incident alert cancelled within false-alarm window.'
                WHERE accident_id = ? AND status IN ('PENDING', 'CLAIMED', 'USER_INTERACTION_REQUIRED', 'CALL_BLOCKED', 'PERMISSION_UNAVAILABLE')
                """,
                (now_str, accident_id),
            )

            _log_event(
                conn,
                accident_id,
                "ALERT_CANCELLED",
                f"False alarm cancelled for {existing['incident_id']}: {reason} (Captured images and telemetry preserved; automatic emergency call cancelled).",
                status="info",
                source="OPERATOR_MANUAL",
                timestamp=now_str,
            )
            conn.commit()
            cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
            updated = _serialize_accident(cursor.fetchone(), _fetch_accident_images(cursor, accident_id))
        finally:
            conn.close()

    return jsonify({"success": True, "message": "Emergency alert cancelled; evidence preserved.", "accident": updated}), 200


@app.route("/api/accidents/<int:accident_id>/send-sos", methods=["POST"])
def send_sos_immediately(accident_id):
    """Immediately bypass remaining countdown and dispatch Twilio SOS SMS."""
    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        existing = cursor.fetchone()
        if not existing:
            return jsonify({"success": False, "error": f"Accident #{accident_id} not found"}), 404
        if existing["sms_status"] != "PENDING":
            return (
                jsonify(
                    {
                        "success": False,
                        "error": f"Immediate SOS unavailable: current SMS status is {existing['sms_status']}.",
                        "sms_status": existing["sms_status"],
                    }
                ),
                409,
            )
    finally:
        conn.close()

    dispatched = _dispatch_sms_for_accident(accident_id, trigger_source="MANUAL_IMMEDIATE_SOS")
    if not dispatched:
        return jsonify({"success": False, "error": "Alert was already handled or cancelled."}), 409

    conn2 = get_db_connection(database.DB_FILE)
    try:
        cursor2 = conn2.cursor()
        cursor2.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        updated = _serialize_accident(cursor2.fetchone(), _fetch_accident_images(cursor2, accident_id))
    finally:
        conn2.close()

    return jsonify({"success": True, "message": "SOS SMS dispatch initiated.", "accident": updated}), 200


@app.route("/api/accidents/<int:accident_id>/verify-sms", methods=["POST"])
def verify_accident_sms(accident_id):
    updated, err = verify_sms_delivery_for_accident(accident_id)
    if updated is None:
        return jsonify({"success": False, "error": err}), 404
    return jsonify({"success": err is None, "error": err, "accident": _serialize_accident(updated)}), 200


# ==========================================
# API: EMERGENCY RESPONSE TRACKING
# ==========================================
@app.route("/api/accidents/<int:accident_id>/acknowledge", methods=["POST"])
def acknowledge_accident(accident_id):
    data = request.get_json(silent=True) or {}
    notes = data.get("notes")
    now_str = _now_str()

    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        row = cursor.fetchone()
        if not row:
            return jsonify({"error": f"Accident #{accident_id} not found"}), 404

        cursor.execute(
            """
            UPDATE accidents
            SET response_status = 'ACKNOWLEDGED',
                acknowledged_at = COALESCE(acknowledged_at, ?),
                operator_notes = COALESCE(?, operator_notes)
            WHERE id = ?
            """,
            (now_str, notes, accident_id),
        )
        _log_event(
            conn,
            accident_id,
            "OPERATOR_ACKNOWLEDGED",
            f"Operator manually acknowledged {row['incident_id']}" + (f": {notes}" if notes else "."),
            status="info",
            source="OPERATOR_MANUAL",
            timestamp=now_str,
        )
        conn.commit()
        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        updated = _serialize_accident(cursor.fetchone(), _fetch_accident_images(cursor, accident_id))
    finally:
        conn.close()

    return jsonify({"success": True, "message": "Incident acknowledged by operator", "accident": updated}), 200


@app.route("/api/accidents/<int:accident_id>/assistance-arranged", methods=["POST"])
def assistance_arranged(accident_id):
    data = request.get_json(silent=True) or {}
    notes = data.get("notes")
    now_str = _now_str()

    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        row = cursor.fetchone()
        if not row:
            return jsonify({"error": f"Accident #{accident_id} not found"}), 404

        cursor.execute(
            """
            UPDATE accidents
            SET response_status = 'ASSISTANCE_ARRANGED',
                acknowledged_at = COALESCE(acknowledged_at, ?),
                assistance_arranged_at = ?,
                operator_notes = COALESCE(?, operator_notes)
            WHERE id = ?
            """,
            (now_str, now_str, notes, accident_id),
        )
        _log_event(
            conn,
            accident_id,
            "ASSISTANCE_ARRANGED",
            f"Operator manually recorded that assistance was arranged for {row['incident_id']}" + (f": {notes}" if notes else "."),
            status="warning",
            source="OPERATOR_MANUAL",
            timestamp=now_str,
        )
        conn.commit()
        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        updated = _serialize_accident(cursor.fetchone(), _fetch_accident_images(cursor, accident_id))
    finally:
        conn.close()

    return jsonify({"success": True, "message": "Assistance arranged recorded", "accident": updated}), 200


@app.route("/api/accidents/<int:accident_id>/resolve", methods=["POST"])
def resolve_accident(accident_id):
    data = request.get_json(silent=True) or {}
    notes = data.get("notes")
    now_str = _now_str()

    conn = get_db_connection(database.DB_FILE)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        row = cursor.fetchone()
        if not row:
            return jsonify({"error": f"Accident #{accident_id} not found"}), 404

        cursor.execute(
            """
            UPDATE accidents
            SET status = 'RESOLVED',
                response_status = 'RESOLVED',
                resolved_at = ?,
                acknowledged_at = COALESCE(acknowledged_at, ?),
                operator_notes = COALESCE(?, operator_notes),
                buzzer_status = CASE
                    WHEN buzzer_status = 'ACTIVATED' THEN 'LOCAL_PULSE_COMPLETED'
                    ELSE buzzer_status
                END
            WHERE id = ?
            """,
            (now_str, now_str, notes, accident_id),
        )
        _log_event(
            conn,
            accident_id,
            "ACCIDENT_RESOLVED",
            f"Operator manually marked {row['incident_id']} as resolved" + (f": {notes}" if notes else "."),
            status="success",
            source="OPERATOR_MANUAL",
            timestamp=now_str,
        )
        conn.commit()
        cursor.execute("SELECT * FROM accidents WHERE id = ?", (accident_id,))
        updated = _serialize_accident(cursor.fetchone(), _fetch_accident_images(cursor, accident_id))
    finally:
        conn.close()

    return jsonify({"success": True, "message": "Accident marked resolved", "accident": updated}), 200


@app.route("/api/accidents/<int:accident_id>/silence-buzzer", methods=["POST"])
def silence_buzzer_unsupported(accident_id):
    """Honest response: physical prototype has no remote buzzer mute channel."""
    return (
        jsonify(
            {
                "success": False,
                "supported": False,
                "message": "Remote buzzer mute is not supported. Buzzer on ESP32 GPIO 12 auto-stops locally after a 1.5s pulse.",
            }
        ),
        200,
    )


# ==========================================
# DEMO HELPER: SIMULATE 5-IMAGE ACCIDENT
# ==========================================
@app.route("/api/simulate-accident", methods=["POST"])
def simulate_accident():
    """
    Simulation endpoint for demonstration:
    Creates a clearly marked simulated incident and attaches 5 sample frames.
    Never sends real SMS unless ENABLE_SIMULATION_SMS=true AND confirm_real_sms=true.
    """
    data = request.get_json(silent=True) or {}
    confirm_real_sms = bool(data.get("confirm_real_sms", False))
    allow_sim_sms = os.getenv("ENABLE_SIMULATION_SMS", "false").lower() == "true"
    enable_sms = confirm_real_sms and allow_sim_sms

    if confirm_real_sms and not allow_sim_sms:
        return (
            jsonify(
                {
                    "success": False,
                    "error": "Real SMS during simulation is disabled on the server (set ENABLE_SIMULATION_SMS=true to allow).",
                }
            ),
            403,
        )

    sample_files = [
        f
        for f in os.listdir(SAVE_FOLDER)
        if f.lower().endswith((".jpg", ".jpeg", ".png"))
    ]
    sample_data = None
    if sample_files:
        with open(os.path.join(SAVE_FOLDER, sample_files[0]), "rb") as f:
            sample_data = f.read()
    else:
        sample_data = base64.b64decode(
            "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA="
        )

    accel_g = _safe_float(data.get("accel_g")) or 3.35
    accel_ms2 = _safe_float(data.get("accel_ms2")) or round(accel_g * 9.80665, 2)
    gyro_dps = _safe_float(data.get("gyro_dps")) or 218.4
    tilt_deg = _safe_float(data.get("tilt_deg")) or 64.2
    impact_delta_g = _safe_float(data.get("impact_delta_g")) or 2.35

    conn = get_db_connection(database.DB_FILE)
    try:
        accident_id, incident_id, sms_status, deadline_str, window_sec = _create_accident_record(
            conn,
            device_id="SIMULATOR-01",
            vehicle_id=VEHICLE_ID,
            latitude=LATITUDE,
            longitude=LONGITUDE,
            location_name=LOCATION_NAME,
            accel_g=accel_g,
            accel_ms2=accel_ms2,
            gyro_dps=gyro_dps,
            tilt_deg=tilt_deg,
            impact_delta_g=impact_delta_g,
            trigger_reason="SIMULATED_CRASH_DEMO",
            sensor_data_source="SIMULATION",
            is_simulated=True,
            enable_sms=enable_sms,
        )
    finally:
        conn.close()

    if enable_sms:
        _schedule_sms_timer(accident_id, window_sec)

    # Upload 5 frames directly into this simulated incident (without touching device_heartbeats)
    results = []
    for idx in range(1, 6):
        now_str = _now_str()
        filename = _now().strftime("%Y%m%d_%H%M%S_%f") + ".jpg"
        filepath = os.path.join(SAVE_FOLDER, filename)
        with open(filepath, "wb") as f:
            f.write(sample_data)

        conn_img = get_db_connection(database.DB_FILE)
        try:
            conn_img.execute(
                "INSERT INTO images (accident_id, filename, timestamp) VALUES (?, ?, ?)",
                (accident_id, filename, now_str),
            )
            conn_img.execute(
                "UPDATE accidents SET images_count = ? WHERE id = ?",
                (idx, accident_id),
            )
            _log_event(
                conn_img,
                accident_id,
                "IMAGE_UPLOADED",
                f"[SIMULATION] Sample frame #{idx}/5 attached to {incident_id} ({filename}).",
                status="info",
                source="SIMULATION",
                timestamp=now_str,
            )
            conn_img.commit()
            results.append(200)
        finally:
            conn_img.close()
        time.sleep(0.02)

    return (
        jsonify(
            {
                "success": True,
                "message": "Simulated 5-image accident recorded cleanly.",
                "accident_id": accident_id,
                "incident_id": incident_id,
                "is_simulated": True,
                "sms_status": sms_status,
                "cancel_deadline": deadline_str,
                "statuses": results,
            }
        ),
        200,
    )


@app.route("/api/test/call-workflow", methods=["POST"])
def trigger_isolated_call_workflow_test():
    """
    Explicitly gated test endpoint to exercise the 15s cancellation window +
    automatic Android SIM calling workflow WITHOUT dispatching Twilio SMS.
    Requires ENABLE_CALL_WORKFLOW_TEST=true (or --skip-sms-for-call-test) AND
    confirm_call_test=true in the JSON body so normal operation never skips SMS.
    """
    data = request.get_json(silent=True) or {}
    env_enabled = os.getenv("ENABLE_CALL_WORKFLOW_TEST", "false").strip().lower() == "true"
    cli_enabled = bool(app.config.get("SKIP_SMS_FOR_CALL_TEST"))
    if not (env_enabled or cli_enabled):
        return (
            jsonify(
                {
                    "success": False,
                    "error": "Call workflow test endpoint is disabled (set ENABLE_CALL_WORKFLOW_TEST=true or start with --skip-sms-for-call-test).",
                }
            ),
            403,
        )
    if not bool(data.get("confirm_call_test", False)):
        return (
            jsonify(
                {
                    "success": False,
                    "error": "Explicit confirm_call_test=true is required to run an isolated call-workflow test.",
                }
            ),
            400,
        )

    dev_id = (data.get("device_id") or DEFAULT_DEVICE_ID).strip()
    veh_id = (data.get("vehicle_id") or VEHICLE_ID).strip()
    accel_g = _safe_float(data.get("accel_g")) or 3.45
    accel_ms2 = _safe_float(data.get("accel_ms2")) or round(accel_g * 9.80665, 2)

    conn = get_db_connection(database.DB_FILE)
    try:
        accident_id, incident_id, sms_status, deadline_str, window_sec = _create_accident_record(
            conn,
            device_id=dev_id,
            vehicle_id=veh_id,
            accel_g=accel_g,
            accel_ms2=accel_ms2,
            gyro_dps=185.0,
            tilt_deg=55.0,
            impact_delta_g=2.4,
            trigger_reason="ISOLATED_CALL_WORKFLOW_TEST",
            sensor_data_source="CALL_WORKFLOW_TEST",
            is_simulated=False,
            enable_sms=True,
        )
    finally:
        conn.close()

    _schedule_sms_timer(accident_id, window_sec)
    return (
        jsonify(
            {
                "success": True,
                "message": "Isolated call-workflow test started; Twilio SMS will be skipped after countdown while Android SIM call request proceeds.",
                "accident_id": accident_id,
                "incident_id": incident_id,
                "sms_status": sms_status,
                "call_status": "PENDING",
                "cancel_deadline": deadline_str,
                "cancel_window_seconds": window_sec,
            }
        ),
        201,
    )


# ==========================================
# SERVER START
# ==========================================
start_watchdog()

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="GuardianPi 2.0 Safety Backend Server")
    parser.add_argument(
        "--skip-sms-for-call-test",
        action="store_true",
        help="Explicitly suppress Twilio SMS dispatch while keeping Android SIM call requests active for credit-free testing.",
    )
    parser.add_argument(
        "--enable-share-test",
        action="store_true",
        help="Explicitly enable local credit-free /api/test/incident-share-link endpoint.",
    )
    parser.add_argument(
        "--hardware-evidence-test",
        action="store_true",
        help="Explicitly enable hardware evidence test mode (captures ESP32 images, GPS, and telemetry + 15s countdown + incident link while skipping Twilio SMS and SIM calls).",
    )
    parser.add_argument(
        "--setup-user",
        action="store_true",
        help="Interactively create or update a Scope B operator login account cleanly without starting the HTTP server.",
    )
    parser.add_argument(
        "--require-local-auth",
        action="store_true",
        help="Require Scope B login even for localhost operator requests.",
    )
    cli_args, _unknown = parser.parse_known_args()
    if cli_args.setup_user:
        init_db(database.DB_FILE, SAVE_FOLDER)
        print("=" * 60)
        print("[GuardianPi] Scope B Operator Account Setup")
        print("Password policy: minimum 10 chars with at least 2 character types.")
        print("=" * 60)
        entered_user = input("Enter operator username (3-32 chars): ").strip()
        pw1 = getpass.getpass("Enter password: ")
        pw2 = getpass.getpass("Confirm password: ")
        if pw1 != pw2:
            print("[Error] Passwords do not match.")
            sys.exit(1)
        clean_user, u_err = _validate_username(entered_user)
        if u_err:
            print(f"[Error] {u_err}")
            sys.exit(1)
        p_err = _validate_password_policy(pw1)
        if p_err:
            print(f"[Error] {p_err}")
            sys.exit(1)
        conn = get_db_connection(database.DB_FILE)
        try:
            existing = conn.execute("SELECT id FROM users WHERE LOWER(username) = ?", (clean_user,)).fetchone()
            now_str = _now_str()
            if existing:
                conn.execute(
                    "UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = NULL, is_active = 1, updated_at = ? WHERE id = ?",
                    (_hash_password(pw1), now_str, existing["id"]),
                )
                conn.execute(
                    "UPDATE user_sessions SET revoked = 1, revoked_at = ? WHERE user_id = ? AND revoked = 0",
                    (now_str, existing["id"]),
                )
                _log_event(conn, None, "AUTH_PASSWORD_UPDATED", f"Operator '{clean_user}' password updated via CLI.", status="info", source="CLI", timestamp=now_str)
                conn.commit()
                print(f"[Success] Updated password and rotated active sessions for '{clean_user}'.")
            else:
                user_obj, c_err = _create_user_account(conn, clean_user, pw1)
                if c_err:
                    print(f"[Error] {c_err}")
                    sys.exit(1)
                conn.commit()
                print(f"[Success] Created operator account '{user_obj['username']}'.")
        finally:
            conn.close()
        sys.exit(0)

    app.config["SKIP_SMS_FOR_CALL_TEST"] = bool(cli_args.skip_sms_for_call_test)
    app.config["ENABLE_SHARE_LINK_TEST"] = bool(cli_args.enable_share_test)
    app.config["HARDWARE_EVIDENCE_TEST"] = bool(cli_args.hardware_evidence_test)
    app.config["REQUIRE_LOCAL_AUTH"] = bool(cli_args.require_local_auth)

    cfg = _get_twilio_config()
    print("=" * 60)
    print("[GuardianPi] Motorcycle Safety Server Starting...")
    if app.config.get("SKIP_SMS_FOR_CALL_TEST"):
        print("[TEST MODE] --skip-sms-for-call-test ACTIVE: Twilio SMS is suppressed for call workflow testing!")
    if app.config.get("HARDWARE_EVIDENCE_TEST"):
        print("[TEST MODE] --hardware-evidence-test ACTIVE: Real hardware capture + GPS + 15s window + share link enabled; Twilio SMS & SIM calls suppressed!")
    if app.config.get("ENABLE_SHARE_LINK_TEST"):
        print("[TEST MODE] --enable-share-test ACTIVE: Local share-link test generator enabled.")
    print(f"[Location] Demo Coordinates: {LOCATION_NAME} ({LATITUDE}, {LONGITUDE})")
    print(f"[Vehicle] Configured ID: {VEHICLE_ID} | Device: {DEFAULT_DEVICE_ID}")
    print(f"[Twilio] Configured: {bool(cfg['account_sid'] and cfg['auth_token'])} -> {cfg['to_number'] or 'NOT SET'}")
    print(f"[Cancel Window] {_get_cancel_window_seconds()}s | [Offline Threshold] {_get_device_offline_threshold()}s")
    print(f"[Storage] Images Folder: {SAVE_FOLDER}")
    print("=" * 60)
    app.run(host="0.0.0.0", port=5000, debug=True, use_reloader=False)
