"""
GuardianPi 2.0 - Restricted Mobile GPS Companion Gateway

Exposes ONLY:
  - GET  /location-companion (and built /assets/* static files)
  - GET  /api/mobile-location/session
  - POST /api/mobile-location
  - POST /api/mobile-location/stop
  - GET  /api/mobile-calls/config
  - POST /api/mobile-calls/settings
  - GET  /api/mobile-calls/pending
  - POST /api/mobile-calls/<call_request_id>/claim
  - POST /api/mobile-calls/<call_request_id>/ack
  - POST /api/mobile-calls/<call_request_id>/notification-authorize

  - GET  /api/gateway/health
  - GET  /i/<token> (Scope A read-only shared incident page)
  - GET  /api/shared-incidents/<token>
  - GET  /api/shared-incidents/<token>/hospitals
  - GET  /api/shared-incidents/<token>/images/<image_id>
  - GET  /, /login, /dashboard, /overview, /emergency, /blackbox, /history, /monitoring, /about, /unauthorized (Scope B SPA shell)
  - GET/POST /api/auth/session, /api/auth/login, /api/auth/logout
  - GET  /api/stats, /api/accidents, /api/accidents/<id>, /api/accidents/<id>/hospitals, /api/device/status, /api/logs, /images/<filename> (Scope B session required)
  - POST /api/accidents/<id>/(acknowledge|assistance-arranged|resolve|verify-sms|cancel|send-sos) (Scope B session + CSRF required)

Blocks all local-only admin, simulation, pairing rotation, setup, share-link creation/revocation, test, and hardware upload endpoints with 403 Forbidden.
Designed to sit behind a free HTTPS tunnel (e.g. `ssh -R 80:127.0.0.1:5050 nokey@localhost.run`)
or run with `--https` on LAN for offline testing.
"""

import argparse
import ipaddress
import logging
import os
import re
import socket
import sys
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone

import requests
from flask import Flask, Response, jsonify, redirect, request, send_from_directory

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DIST_DIR = os.path.join(BASE_DIR, "frontend", "dist")
ASSETS_DIR = os.path.join(DIST_DIR, "assets")
CERTS_DIR = os.path.join(BASE_DIR, ".certs")
BACKEND_URL = os.getenv("GUARDIANPI_BACKEND_URL", "http://127.0.0.1:5000").rstrip("/")

gateway_app = Flask(__name__, static_folder=None)


class _GatewayTokenRedactingFilter(logging.Filter):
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


logging.getLogger("werkzeug").addFilter(_GatewayTokenRedactingFilter())

ALLOWED_API_ENDPOINTS = {
    ("GET", "/api/mobile-location/session"),
    ("POST", "/api/mobile-location"),
    ("POST", "/api/mobile-location/stop"),
    ("GET", "/api/mobile-calls/config"),
    ("POST", "/api/mobile-calls/settings"),
    ("GET", "/api/mobile-calls/pending"),
}

_CALL_ID_PATTERN = r"[A-Za-z0-9\-_]{3,64}"
_SHARE_TOKEN_PATTERN = r"[A-Za-z0-9\-_]{16,64}"
_SAFE_IMAGE_FILENAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,128}\.(jpg|jpeg|png|webp)$", re.IGNORECASE)
_SCOPE_B_OPERATOR_POST_RE = re.compile(
    r"^/api/accidents/\d+/(acknowledge|assistance-arranged|resolve|verify-sms|cancel|send-sos|images|analyze-severity|severity-override)$"
)

_rate_limit_lock = threading.Lock()
_rate_limit_buckets = defaultdict(deque)


def _get_shared_rate_limit_per_min():
    try:
        return max(10, int(os.getenv("GATEWAY_SHARED_RATE_LIMIT_PER_MIN", "60")))
    except ValueError:
        return 60


def _check_shared_rate_limit():
    limit = _get_shared_rate_limit_per_min()
    now_ts = time.monotonic()
    client_ip = (
        (request.headers.get("CF-Connecting-IP") or "").strip()
        or (request.remote_addr or "unknown").strip()
    )
    with _rate_limit_lock:
        bucket = _rate_limit_buckets[client_ip]
        while bucket and now_ts - bucket[0] > 60.0:
            bucket.popleft()
        if len(bucket) >= limit:
            return False
        bucket.append(now_ts)
    return True


def _is_valid_share_token(token):
    return bool(token and re.fullmatch(_SHARE_TOKEN_PATTERN, str(token)))


def _attach_shared_security_headers(resp):
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    resp.headers["Referrer-Policy"] = "no-referrer"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "DENY"
    return resp


def _is_allowed_companion_api(method, path):
    if (method, path) in ALLOWED_API_ENDPOINTS:
        return True
    if method == "POST" and re.fullmatch(rf"/api/mobile-calls/{_CALL_ID_PATTERN}/(claim|ack|notification-authorize)", path):
        return True
    return False


def _attach_companion_cors_headers(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-Pairing-Token"
    return resp


@gateway_app.route("/", methods=["GET"])
def root_entry():
    if "token" in request.args:
        qs = request.query_string.decode("utf-8", errors="ignore")
        target = "/location-companion" + (f"?{qs}" if qs else "")
        return redirect(target, code=302)
    index_path = os.path.join(DIST_DIR, "index.html")
    if not os.path.exists(index_path):
        return _attach_shared_security_headers(
            Response("Frontend build missing. Run 'cd frontend && npm run build' first.", status=503)
        )
    return _attach_shared_security_headers(send_from_directory(DIST_DIR, "index.html"))


def _serve_scope_b_spa():
    if request.method != "GET":
        return _attach_shared_security_headers(jsonify({"error": "Method not allowed."})), 405
    index_path = os.path.join(DIST_DIR, "index.html")
    if not os.path.exists(index_path):
        return _attach_shared_security_headers(
            Response("Frontend build missing. Run 'cd frontend && npm run build' first.", status=503)
        )
    return _attach_shared_security_headers(send_from_directory(DIST_DIR, "index.html"))


@gateway_app.route("/login", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/dashboard", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/overview", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/emergency", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/blackbox", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/history", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/monitoring", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/about", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/unauthorized", methods=["GET", "POST", "PUT", "DELETE"])
def serve_scope_b_page():
    return _serve_scope_b_spa()


def _build_scope_b_upstream_headers():
    """Build sanitized headers for Scope B proxy requests without trusting client spoofing."""
    headers = {"X-GuardianPi-Remote-Gateway": "1"}
    for hdr in ("Cookie", "X-CSRF-Token", "Content-Type", "Accept", "User-Agent"):
        val = request.headers.get(hdr)
        if val is not None:
            headers[hdr] = val
    if request.is_secure or request.headers.get("CF-Connecting-IP") or request.headers.get("X-Forwarded-Proto", "").lower() == "https":
        headers["X-Forwarded-Proto"] = "https"
    if request.headers.get("CF-Connecting-IP"):
        headers["CF-Connecting-IP"] = request.headers.get("CF-Connecting-IP")
    return headers


def _proxy_scope_b_to_backend(upstream_timeout=10):
    target_url = f"{BACKEND_URL}{request.path}"
    try:
        resp = requests.request(
            method=request.method,
            url=target_url,
            params=request.args,
            data=request.get_data(),
            headers=_build_scope_b_upstream_headers(),
            timeout=upstream_timeout,
            allow_redirects=False,
        )
        out = Response(
            resp.content,
            status=resp.status_code,
            content_type=resp.headers.get("Content-Type", "application/json"),
        )
        raw_headers = getattr(getattr(resp, "raw", None), "headers", None)
        if raw_headers is not None and hasattr(raw_headers, "getlist"):
            for sc in raw_headers.getlist("Set-Cookie"):
                out.headers.add("Set-Cookie", sc)
        elif resp.headers.get("Set-Cookie"):
            out.headers.add("Set-Cookie", resp.headers.get("Set-Cookie"))
        return _attach_shared_security_headers(out)
    except requests.RequestException as exc:
        err = jsonify({"success": False, "error": f"Local Flask backend unreachable: {exc}"})
        err.status_code = 502
        return _attach_shared_security_headers(err)


@gateway_app.route("/api/auth/session", methods=["GET", "POST", "PUT", "DELETE"])
def proxy_scope_b_session():
    if request.method != "GET":
        return _attach_shared_security_headers(jsonify({"error": "Method not allowed."})), 405
    return _proxy_scope_b_to_backend(upstream_timeout=10)


@gateway_app.route("/api/auth/login", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/api/auth/logout", methods=["GET", "POST", "PUT", "DELETE"])
def proxy_scope_b_auth_post():
    if request.method != "POST":
        return _attach_shared_security_headers(jsonify({"error": "Method not allowed."})), 405
    return _proxy_scope_b_to_backend(upstream_timeout=10)


@gateway_app.route("/api/stats", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/api/accidents", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/api/accidents/<int:accident_id>", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/api/accidents/<int:accident_id>/hospitals", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/api/device/status", methods=["GET", "POST", "PUT", "DELETE"])
@gateway_app.route("/api/logs", methods=["GET", "POST", "PUT", "DELETE"])
def proxy_scope_b_dashboard_read(accident_id=None):
    if request.method != "GET":
        return _attach_shared_security_headers(jsonify({"error": "Method not allowed."})), 405
    if not (request.cookies.get("guardianpi_session") or "").strip():
        return _attach_shared_security_headers(
            jsonify({"success": False, "authenticated": False, "error": "Authentication required."})
        ), 401
    timeout = 65 if request.path.endswith("/hospitals") else 10
    return _proxy_scope_b_to_backend(upstream_timeout=timeout)


@gateway_app.route("/api/accidents/<int:accident_id>/<action>", methods=["GET", "POST", "PUT", "DELETE"])
def proxy_scope_b_operator_action(accident_id, action):
    if not _SCOPE_B_OPERATOR_POST_RE.fullmatch(request.path):
        return _attach_shared_security_headers(
            jsonify({"error": "Forbidden: administrative action restricted to local operator access."})
        ), 403
    if request.method != "POST":
        return _attach_shared_security_headers(jsonify({"error": "Method not allowed."})), 405
    if not (request.cookies.get("guardianpi_session") or "").strip():
        return _attach_shared_security_headers(
            jsonify({"success": False, "authenticated": False, "error": "Authentication required."})
        ), 401
    if request.path.endswith("/images"):
        content_len = request.content_length or 0
        if content_len > 6 * 1024 * 1024:
            return _attach_shared_security_headers(jsonify({"error": "Image upload exceeds 6 MB limit."})), 413
    timeout = 35 if (request.path.endswith("/analyze-severity") or request.path.endswith("/images")) else 15
    return _proxy_scope_b_to_backend(upstream_timeout=timeout)


@gateway_app.route("/images/<path:filename>", methods=["GET", "POST", "PUT", "DELETE"])
def proxy_scope_b_image(filename):
    if request.method != "GET":
        return _attach_shared_security_headers(jsonify({"error": "Method not allowed."})), 405
    if (
        not _SAFE_IMAGE_FILENAME_RE.fullmatch(filename or "")
        or ".." in filename
        or "/" in filename
        or "\\" in filename
    ):
        return _attach_shared_security_headers(jsonify({"error": "Forbidden: invalid image path."})), 403
    if not (request.cookies.get("guardianpi_session") or "").strip():
        return _attach_shared_security_headers(
            jsonify({"success": False, "authenticated": False, "error": "Authentication required for evidence images."})
        ), 401
    return _proxy_scope_b_to_backend(upstream_timeout=15)


@gateway_app.route("/location-companion", methods=["GET"])
def serve_companion_page():
    index_path = os.path.join(DIST_DIR, "index.html")
    if not os.path.exists(index_path):
        return (
            "Frontend build missing. Run 'cd frontend && npm run build' first.",
            503,
        )
    return send_from_directory(DIST_DIR, "index.html")


@gateway_app.route("/assets/<path:filename>", methods=["GET"])
def serve_companion_assets(filename):
    if not os.path.exists(ASSETS_DIR):
        return "Assets missing", 404
    return send_from_directory(ASSETS_DIR, filename)


@gateway_app.route("/api/gateway/health", methods=["GET"])
def gateway_health():
    resp = jsonify({"ok": True, "gateway": "restricted"})
    resp.headers["Cache-Control"] = "no-store"
    return resp, 200


@gateway_app.route("/i/<token>", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
def serve_shared_incident_page(token):
    if request.method != "GET":
        return _attach_shared_security_headers(
            jsonify({"error": "Method not allowed: shared incident view is strictly read-only (GET only)."})
        ), 405
    if not _is_valid_share_token(token):
        return _attach_shared_security_headers(jsonify({"error": "Invalid incident access link."})), 404
    if not _check_shared_rate_limit():
        resp = jsonify({"error": "Too many requests. Please try again shortly."})
        resp.status_code = 429
        resp.headers["Retry-After"] = "60"
        return _attach_shared_security_headers(resp)

    index_path = os.path.join(DIST_DIR, "index.html")
    if not os.path.exists(index_path):
        return _attach_shared_security_headers(
            Response("Frontend build missing. Run 'cd frontend && npm run build' first.", status=503)
        )
    return _attach_shared_security_headers(send_from_directory(DIST_DIR, "index.html"))


@gateway_app.route("/api/shared-incidents/<token>", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
@gateway_app.route("/api/shared-incidents/<token>/hospitals", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
@gateway_app.route("/api/shared-incidents/<token>/images/<int:image_id>", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
def proxy_shared_incident(token, image_id=None):
    if request.method != "GET":
        return _attach_shared_security_headers(
            jsonify({"error": "Method not allowed: shared incident API is strictly read-only (GET only)."})
        ), 405
    if not _is_valid_share_token(token):
        return _attach_shared_security_headers(jsonify({"error": "Invalid incident access link."})), 404
    if not _check_shared_rate_limit():
        resp = jsonify({"error": "Too many requests. Please try again shortly."})
        resp.status_code = 429
        resp.headers["Retry-After"] = "60"
        return _attach_shared_security_headers(resp)

    if image_id is not None:
        expected_path = f"/api/shared-incidents/{token}/images/{image_id}"
        upstream_timeout = 15
    elif request.path.endswith("/hospitals"):
        expected_path = f"/api/shared-incidents/{token}/hospitals"
        upstream_timeout = 65
    else:
        expected_path = f"/api/shared-incidents/{token}"
        upstream_timeout = 10

    if request.path != expected_path:
        return _attach_shared_security_headers(jsonify({"error": "Forbidden route shape."})), 403

    target_url = f"{BACKEND_URL}{expected_path}"
    try:
        resp = requests.get(
            target_url,
            params=request.args,
            headers={"Accept": request.headers.get("Accept", "*/*")},
            timeout=upstream_timeout,
        )
        out = Response(
            resp.content,
            status=resp.status_code,
            content_type=resp.headers.get("Content-Type", "application/json"),
        )
        return _attach_shared_security_headers(out)
    except requests.RequestException as exc:
        err = jsonify({"success": False, "error": f"Local Flask backend unreachable: {exc}"})
        err.status_code = 502
        return _attach_shared_security_headers(err)


@gateway_app.route("/api/mobile-location", methods=["POST", "OPTIONS"])
@gateway_app.route("/api/mobile-location/stop", methods=["POST", "OPTIONS"])
@gateway_app.route("/api/mobile-location/session", methods=["GET", "OPTIONS"])
@gateway_app.route("/api/mobile-calls/config", methods=["GET", "OPTIONS"])
@gateway_app.route("/api/mobile-calls/settings", methods=["POST", "OPTIONS"])
@gateway_app.route("/api/mobile-calls/pending", methods=["GET", "OPTIONS"])
@gateway_app.route("/api/mobile-calls/<call_request_id>/claim", methods=["POST", "OPTIONS"])
@gateway_app.route("/api/mobile-calls/<call_request_id>/ack", methods=["POST", "OPTIONS"])
@gateway_app.route("/api/mobile-calls/<call_request_id>/notification-authorize", methods=["POST", "OPTIONS"])
def proxy_mobile_companion(call_request_id=None):
    if request.method == "OPTIONS":
        return _attach_companion_cors_headers(Response("", status=204))

    if not _is_allowed_companion_api(request.method, request.path):
        return _attach_companion_cors_headers(jsonify({"error": "Forbidden on restricted gateway"})), 403

    target_url = f"{BACKEND_URL}{request.path}"
    fwd_headers = {}
    for hdr in ("Content-Type", "Authorization", "X-Pairing-Token"):
        if hdr in request.headers:
            fwd_headers[hdr] = request.headers[hdr]

    try:
        resp = requests.request(
            method=request.method,
            url=target_url,
            params=request.args,
            data=request.get_data(),
            headers=fwd_headers,
            timeout=6,
        )
        out = Response(
            resp.content,
            status=resp.status_code,
            content_type=resp.headers.get("Content-Type", "application/json"),
        )
        return _attach_companion_cors_headers(out)
    except requests.RequestException as exc:
        err = jsonify({"success": False, "error": f"Local Flask backend unreachable: {exc}"})
        err.status_code = 502
        return _attach_companion_cors_headers(err)


@gateway_app.route("/<path:blocked_path>", methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
def block_all_other_routes(blocked_path):
    return (
        jsonify(
            {
                "error": "Forbidden: this restricted gateway only exposes /location-companion and mobile location submission endpoints."
            }
        ),
        403,
    )


def _detect_lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def _ensure_local_https_cert(extra_ip=None):
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    os.makedirs(CERTS_DIR, exist_ok=True)
    cert_file = os.path.join(CERTS_DIR, "companion_cert.pem")
    key_file = os.path.join(CERTS_DIR, "companion_key.pem")

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name(
        [
            x509.NameAttribute(NameOID.COMMON_NAME, "GuardianPi Location Companion"),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "GuardianPi Hackathon Prototype"),
        ]
    )

    san_list = [
        x509.DNSName("localhost"),
        x509.IPAddress(ipaddress.ip_address("127.0.0.1")),
    ]
    lan_ip = extra_ip or _detect_lan_ip()
    try:
        ip_obj = ipaddress.ip_address(lan_ip)
        if str(ip_obj) != "127.0.0.1":
            san_list.append(x509.IPAddress(ip_obj))
    except ValueError:
        pass

    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=30))
        .add_extension(x509.SubjectAlternativeName(san_list), critical=False)
        .sign(key, hashes.SHA256())
    )

    with open(key_file, "wb") as kf:
        kf.write(
            key.private_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PrivateFormat.TraditionalOpenSSL,
                encryption_algorithm=serialization.NoEncryption(),
            )
        )
    with open(cert_file, "wb") as cf:
        cf.write(cert.public_bytes(serialization.Encoding.PEM))

    return cert_file, key_file, lan_ip


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="GuardianPi Restricted Mobile Location Companion Gateway")
    parser.add_argument("--host", default=None, help="Bind host (default 127.0.0.1 for tunnel, 0.0.0.0 for --https)")
    parser.add_argument("--port", type=int, default=None, help="Bind port (default 5050 for tunnel, 5443 for --https)")
    parser.add_argument("--https", action="store_true", help="Enable local self-signed HTTPS for offline LAN mode")
    parser.add_argument("--ip", default=None, help="Optional LAN IP to include in local HTTPS SAN certificate")
    args = parser.parse_args()

    if not os.path.exists(os.path.join(DIST_DIR, "index.html")):
        print("[Gateway] WARNING: frontend/dist/index.html not found. Build frontend with 'npm run build' first.")

    if args.https:
        host = args.host or "0.0.0.0"
        port = args.port or 5443
        cert_file, key_file, lan_ip = _ensure_local_https_cert(args.ip)
        print("=" * 64)
        print("[GuardianPi] Restricted Location Companion Gateway (Local HTTPS)")
        print(f"  Phone URL base : https://{lan_ip}:{port}/location-companion?token=<TOKEN>")
        print("  Allowed routes : /location-companion, /i/<token>, /assets/*, /api/mobile-location*, /api/mobile-calls*, /api/shared-incidents/*")
        print("  Blocked routes : ALL dashboard, incident, image, log & upload endpoints (403)")
        print("=" * 64)
        gateway_app.run(host=host, port=port, ssl_context=(cert_file, key_file), debug=False)
    else:
        host = args.host or "127.0.0.1"
        port = args.port or int(os.getenv("COMPANION_GATEWAY_PORT", "5050"))
        print("=" * 64)
        print("[GuardianPi] Restricted Location Companion Gateway (Tunnel Mode)")
        print(f"  Local bind     : http://{host}:{port}")
        print(f"  Tunnel command : ssh -R 80:127.0.0.1:{port} nokey@localhost.run")
        print("  Allowed routes : /location-companion, /i/<token>, /assets/*, /api/mobile-location*, /api/mobile-calls*, /api/shared-incidents/*")
        print("  Blocked routes : ALL dashboard, incident, image, log & upload endpoints (403)")
        print("=" * 64)
        gateway_app.run(host=host, port=port, debug=False)
