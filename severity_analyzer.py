"""
GuardianPi 2.0 - Photo + Sensor Crash Severity Analyzer

Safe 2-tier severity model (no risky LOW alert suppression):
  - MEDIUM: Minor/moderate incident -> SMS always sent ([MEDIUM]),
            auto SIM call controlled by SEVERITY_MEDIUM_AUTO_CALL (default false),
            recommends TRAUMA_CLINIC (or POLICE_STATION for minor property reports).
  - HIGH:   Severe incident -> skips the 15s cancel window immediately when confirmed
            by photo analysis, sends full SOS SMS + auto SIM call,
            recommends EMERGENCY_HOSPITAL.
  - FAILED_FALLBACK: Any API error, timeout, missing key, invalid JSON, or missing photo
            fails safe as effective HIGH (never suppresses an emergency alert).

Pluggable providers over plain HTTP (requests):
  - mock   : Zero-cost deterministic offline heuristic for tests/demos
  - gemini : Google Gemini REST generateContent (e.g. gemini-2.5-flash)
  - openai : OpenAI Chat Completions vision REST API (e.g. gpt-4o-mini)
  - ollama : Local Ollama /api/chat vision model (e.g. qwen2.5-vl, llava)
"""

import base64
import json
import os
import re
import socket
import time

import requests
import urllib3.util.connection as _urllib3_cn

if os.getenv("SEVERITY_FORCE_IPV4", "true").strip().lower() in ("1", "true", "yes", "on"):
    _urllib3_cn.allowed_gai_family = lambda: socket.AF_INET

VALID_SEVERITIES = ("MEDIUM", "HIGH")
VALID_FACILITY_TYPES = ("hospital", "clinic", "police")
VALID_ACTIONS = ("EMERGENCY_HOSPITAL", "TRAUMA_CLINIC", "POLICE_STATION")

ACTION_TO_FACILITY = {
    "EMERGENCY_HOSPITAL": "hospital",
    "TRAUMA_CLINIC": "clinic",
    "POLICE_STATION": "police",
}

_SAFE_FILENAME_RE = re.compile(r"^[A-Za-z0-9_.-]{1,128}\.(jpg|jpeg|png|webp)$", re.IGNORECASE)
_EXT_TO_MIME = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}

_SYSTEM_PROMPT = (
    "You are GuardianPi's motorcycle crash severity triage assistant. "
    "Analyze ALL attached scene photos together with the motorcycle sensor telemetry. "
    "This is a safety-critical 2-tier system: you MUST classify ONLY as 'MEDIUM' or 'HIGH' "
    "(never 'LOW'). Choose 'HIGH' whenever there is heavy collision damage, crushed or "
    "severely overturned vehicle, fire/smoke, multi-vehicle crash, rider fallen/unresponsive, "
    "visible bleeding/serious injury, or whenever darkness/blur prevents ruling out a severe crash "
    "alongside strong impact telemetry. Choose 'MEDIUM' only when the scene appears to be a minor "
    "or moderate incident (for example, low-speed tip-over, minor damage, no fire/heavy collision, "
    "and no obvious severe injury cues). "
    "Return ONLY valid JSON with these keys:\n"
    '{"severity":"MEDIUM|HIGH","confidence":0.0,"summary":"<=180 chars factual note",'
    '"visual_clues":["..."],"uncertainties":["..."],'
    '"recommended_action":"EMERGENCY_HOSPITAL|TRAUMA_CLINIC|POLICE_STATION"}\n'
    "Rules: HIGH must use EMERGENCY_HOSPITAL. MEDIUM may use TRAUMA_CLINIC (default) "
    "or POLICE_STATION (only if clearly minor property/roadside report with no visible injury)."
)


def _env_bool(name, default=False):
    val = os.getenv(name)
    if val is None:
        return default
    return str(val).strip().lower() in ("1", "true", "yes", "on")


def _env_float(name, default):
    raw = os.getenv(name)
    if raw is None or not str(raw).strip():
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def _env_int(name, default, minimum=0):
    raw = os.getenv(name)
    if raw is None or not str(raw).strip():
        return default
    try:
        return max(minimum, int(raw))
    except ValueError:
        return default


def is_severity_enabled():
    return _env_bool("SEVERITY_ENABLED", False)


def get_severity_provider():
    p = (os.getenv("SEVERITY_PROVIDER") or "mock").strip().lower()
    return p if p in ("mock", "gemini", "openai", "ollama") else "mock"


def get_model_name(provider=None):
    prov = provider or get_severity_provider()
    configured = (os.getenv("SEVERITY_MODEL") or "").strip()
    if configured:
        return configured
    if prov == "gemini":
        return "gemini-4-hydrogen"
    if prov == "openai":
        return "gpt-4o-mini"
    if prov == "ollama":
        return "llava"
    return "guardianpi-mock-v1"


def get_fallback_models(provider=None, primary_model=None):
    prov = provider or get_severity_provider()
    raw = os.getenv("SEVERITY_FALLBACK_MODELS")
    if raw is not None:
        models = [m.strip() for m in raw.split(",") if m.strip()]
    elif prov == "gemini":
        models = ["gemini-2.5-flash", "gemini-3.5-flash-lite"]
    else:
        models = []
    return [m for m in models if m != primary_model]


def get_api_key(provider=None):
    prov = provider or get_severity_provider()
    generic = (os.getenv("SEVERITY_API_KEY") or "").strip()
    if generic:
        return generic
    if prov == "gemini":
        return (os.getenv("GEMINI_API_KEY") or "").strip()
    if prov == "openai":
        return (os.getenv("OPENAI_API_KEY") or "").strip()
    return ""


def get_timeout_seconds():
    return max(2.0, _env_float("SEVERITY_TIMEOUT_SECONDS", 12.0))


def get_debounce_seconds():
    return max(0.0, _env_float("SEVERITY_DEBOUNCE_SECONDS", 2.0))


def get_wait_grace_seconds():
    return max(0.0, _env_float("SEVERITY_WAIT_GRACE_SECONDS", 5.0))


def get_max_images():
    return _env_int("SEVERITY_MAX_IMAGES", 5, minimum=1)


def get_sensor_high_floor_g():
    return _env_float("SEVERITY_SENSOR_HIGH_FLOOR_G", 8.0)


def get_sensor_high_floor_delta_g():
    raw = (os.getenv("SEVERITY_SENSOR_HIGH_FLOOR_DELTA_G") or "").strip()
    if not raw:
        return None
    try:
        return float(raw)
    except ValueError:
        return None


def is_high_skips_cancel_window():
    return _env_bool("SEVERITY_HIGH_SKIPS_CANCEL_WINDOW", True)


def is_sensor_floor_skips_window():
    # Default False: wait for photos before making fast-track dispatch decision
    return _env_bool("SEVERITY_SENSOR_FLOOR_SKIPS_WINDOW", False)


def is_medium_auto_call_enabled():
    return _env_bool("SEVERITY_MEDIUM_AUTO_CALL", False)


def _safe_float(val):
    if val is None or val == "":
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def _short_text(val, limit=240):
    if val is None:
        return ""
    s = re.sub(r"\s+", " ", str(val)).strip()
    return s[:limit]


def _clean_str_list(val, max_items=6, item_limit=90):
    if not isinstance(val, list):
        return []
    out = []
    for item in val:
        cleaned = _short_text(item, item_limit)
        if cleaned:
            out.append(cleaned)
        if len(out) >= max_items:
            break
    return out


def map_action_and_facility(severity_level, requested_action=None):
    """Deterministically enforce safe action and facility mappings."""
    sev = (severity_level or "").upper()
    if sev in ("HIGH", "FAILED_FALLBACK"):
        return "EMERGENCY_HOSPITAL", "hospital"
    act = (requested_action or "").strip().upper()
    if act == "POLICE_STATION":
        return "POLICE_STATION", "police"
    return "TRAUMA_CLINIC", "clinic"


def extract_json_object(raw_text):
    """Extract and parse a JSON object from plain text or markdown code fences."""
    if not raw_text or not isinstance(raw_text, str):
        raise ValueError("Empty model response")
    text = raw_text.strip()
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, flags=re.IGNORECASE | re.DOTALL)
    if fence:
        parsed = json.loads(fence.group(1))
        if isinstance(parsed, dict):
            return parsed

    start = text.find("{")
    end = text.rfind("}")
    if start >= 0 and end > start:
        parsed = json.loads(text[start : end + 1])
        if isinstance(parsed, dict):
            return parsed

    raise ValueError("No valid JSON object found in model response")


def _sensor_floor_triggered(sensor_data):
    """Return (triggered: bool, reason: str|None) when extreme MPU6050 impact forces HIGH."""
    floor_g = get_sensor_high_floor_g()
    accel_g = _safe_float((sensor_data or {}).get("accel_g"))
    if floor_g is not None and floor_g > 0 and accel_g is not None and accel_g >= floor_g:
        return True, f"Impact force {accel_g:.2f} g reached >= {floor_g:.1f} g safety floor; forced HIGH severity."

    floor_delta = get_sensor_high_floor_delta_g()
    delta_g = _safe_float((sensor_data or {}).get("impact_delta_g"))
    if floor_delta is not None and floor_delta > 0 and delta_g is not None and delta_g >= floor_delta:
        return True, f"Impact delta {delta_g:.2f} g reached >= {floor_delta:.1f} g safety floor; forced HIGH severity."

    return False, None


def normalize_decision(payload, sensor_data=None):
    """
    Validate and normalize LLM JSON output into the safe 2-tier model (MEDIUM | HIGH).
    Any stray 'LOW' or unknown value is safely coerced to 'MEDIUM'.
    Sensor safety floor always clamps MEDIUM -> HIGH on extreme impacts.
    """
    if not isinstance(payload, dict):
        raise ValueError("Model output must be a JSON object")

    raw_sev = str(payload.get("severity") or "").strip().upper()
    coerced_note = None
    if raw_sev == "HIGH":
        severity = "HIGH"
    elif raw_sev == "MEDIUM":
        severity = "MEDIUM"
    elif raw_sev == "LOW":
        severity = "MEDIUM"
        coerced_note = "Model returned LOW; coerced to MEDIUM under safety policy."
    else:
        raise ValueError(f"Invalid severity label: {raw_sev!r}")

    raw_conf = _safe_float(payload.get("confidence"))
    confidence = None if raw_conf is None else max(0.0, min(1.0, round(raw_conf, 3)))

    summary = _short_text(payload.get("summary"), 220)
    visual_clues = _clean_str_list(payload.get("visual_clues"))
    uncertainties = _clean_str_list(payload.get("uncertainties"))
    req_action = str(payload.get("recommended_action") or "").strip().upper()

    if coerced_note:
        uncertainties.append(coerced_note)

    action, facility_type = map_action_and_facility(severity, req_action)

    floor_hit, floor_reason = _sensor_floor_triggered(sensor_data)
    sensor_floor_applied = False
    if floor_hit and severity != "HIGH":
        severity = "HIGH"
        action, facility_type = "EMERGENCY_HOSPITAL", "hospital"
        sensor_floor_applied = True
        uncertainties.append(floor_reason)
        if summary:
            summary = _short_text(f"{summary} [Sensor floor: HIGH]", 220)
        else:
            summary = _short_text(floor_reason, 220)
    elif floor_hit and severity == "HIGH":
        sensor_floor_applied = True

    if not summary:
        summary = (
            "Severe crash indicators detected; emergency hospital recommended."
            if severity == "HIGH"
            else "Moderate incident indicators; trauma clinic or roadside check recommended."
        )

    return {
        "severity_level": severity,
        "effective_severity": severity,
        "recommended_action": action,
        "recommended_facility_type": facility_type,
        "confidence": confidence,
        "summary": summary,
        "findings": {
            "visual_clues": visual_clues,
            "uncertainties": uncertainties,
            "raw_severity": raw_sev,
            "raw_recommended_action": req_action or None,
        },
        "sensor_floor_applied": sensor_floor_applied,
        "sensor_floor_reason": floor_reason if sensor_floor_applied else None,
        "is_fallback": False,
        "error_message": None,
    }


def build_fail_safe_result(error_message, sensor_data=None, provider=None, model_name=None, image_ids=None, latency_ms=0):
    """Fail-safe result used whenever analysis cannot safely complete."""
    floor_hit, floor_reason = _sensor_floor_triggered(sensor_data)
    err = _short_text(error_message, 240) or "Severity analysis unavailable."
    summary = "Automated severity check failed; treating as HIGH priority (fail-safe)."
    if floor_hit and floor_reason:
        summary = _short_text(f"{summary} {floor_reason}", 220)
    return {
        "severity_level": "FAILED_FALLBACK",
        "effective_severity": "HIGH",
        "recommended_action": "EMERGENCY_HOSPITAL",
        "recommended_facility_type": "hospital",
        "confidence": None,
        "summary": summary,
        "findings": {
            "visual_clues": [],
            "uncertainties": [err] + ([floor_reason] if floor_hit and floor_reason else []),
        },
        "sensor_floor_applied": bool(floor_hit),
        "sensor_floor_reason": floor_reason if floor_hit else None,
        "is_fallback": True,
        "provider": provider or get_severity_provider(),
        "model_name": model_name or get_model_name(provider),
        "source": "FAIL_SAFE_FALLBACK",
        "image_ids": list(image_ids or []),
        "latency_ms": int(latency_ms or 0),
        "error_message": err,
    }


def _looks_like_valid_image(raw_bytes, ext):
    """Lightweight header check to skip truncated/dummy frames before calling a VLM."""
    if not raw_bytes or len(raw_bytes) < 64:
        return False
    if ext in (".jpg", ".jpeg"):
        return raw_bytes.startswith(b"\xff\xd8\xff")
    if ext == ".png":
        return raw_bytes.startswith(b"\x89PNG\r\n\x1a\n")
    if ext == ".webp":
        return len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP"
    return False


def _load_encoded_images(image_records, images_dir, max_images=5):
    """Safely read up to max_images valid frames (prioritizing newest) and base64-encode them."""
    if not image_records or not images_dir:
        return [], []
    selected = list(image_records)[-max(1, int(max_images)) :]
    encoded = []
    used_ids = []
    base_abs = os.path.abspath(images_dir)
    for rec in selected:
        fname = str(rec.get("filename") or "").strip()
        if not fname or not _SAFE_FILENAME_RE.fullmatch(fname) or ".." in fname:
            continue
        full_path = os.path.abspath(os.path.join(base_abs, fname))
        if os.path.dirname(full_path) != base_abs or not os.path.isfile(full_path):
            continue
        ext = os.path.splitext(fname)[1].lower()
        mime = _EXT_TO_MIME.get(ext, "image/jpeg")
        try:
            with open(full_path, "rb") as f:
                raw_bytes = f.read()
        except OSError:
            continue
        if not _looks_like_valid_image(raw_bytes, ext):
            continue
        encoded.append(
            {
                "id": rec.get("id"),
                "filename": fname,
                "mime_type": mime,
                "source": rec.get("source") or "ESP32_CAM",
                "b64": base64.b64encode(raw_bytes).decode("ascii"),
            }
        )
        if rec.get("id") is not None:
            used_ids.append(rec["id"])
    return encoded, used_ids


def _build_telemetry_text(acc, encoded_images):
    parts = [
        f"Incident ID: {acc.get('incident_id') or acc.get('id')}",
        f"Frames attached: {len(encoded_images)} (sources: {', '.join(sorted({i['source'] for i in encoded_images})) or 'none'})",
        f"Peak accel (g): {acc.get('accel_g') if acc.get('accel_g') is not None else 'not recorded'}",
        f"Impact delta (g): {acc.get('impact_delta_g') if acc.get('impact_delta_g') is not None else 'not recorded'}",
        f"Gyro (dps): {acc.get('gyro_dps') if acc.get('gyro_dps') is not None else 'not recorded'}",
        f"Tilt (deg): {acc.get('tilt_deg') if acc.get('tilt_deg') is not None else 'not recorded'}",
        f"Trigger reason: {acc.get('trigger_reason') or 'unknown'}",
    ]
    return "\n".join(parts)


def _call_mock(acc, encoded_images):
    """Deterministic zero-cost offline heuristic for tests and demos."""
    accel_g = _safe_float(acc.get("accel_g"))
    tilt_deg = _safe_float(acc.get("tilt_deg"))
    # Allow explicit demo hint via trigger_reason when testing
    trig = str(acc.get("trigger_reason") or "").upper()
    if "MOCK_HIGH" in trig or (accel_g is not None and accel_g >= 6.0) or (tilt_deg is not None and abs(tilt_deg) >= 65.0):
        return {
            "severity": "HIGH",
            "confidence": 0.86,
            "summary": "Mock assessment: high-severity crash cues detected; recommend emergency hospital.",
            "visual_clues": [f"{len(encoded_images)} scene frame(s) inspected (mock)"],
            "uncertainties": ["Offline mock provider — not real image analysis"],
            "recommended_action": "EMERGENCY_HOSPITAL",
        }
    return {
        "severity": "MEDIUM",
        "confidence": 0.72,
        "summary": "Mock assessment: moderate incident indicators; recommend trauma clinic or check-in.",
        "visual_clues": [f"{len(encoded_images)} scene frame(s) inspected (mock)"],
        "uncertainties": ["Offline mock provider — not real image analysis"],
        "recommended_action": "TRAUMA_CLINIC",
    }


def _call_gemini(acc, encoded_images, model_name, api_key, timeout_sec):
    if not api_key:
        raise RuntimeError("Missing GEMINI_API_KEY / SEVERITY_API_KEY for gemini provider.")
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent"
    parts = [{"text": f"{_SYSTEM_PROMPT}\n\nTelemetry:\n{_build_telemetry_text(acc, encoded_images)}"}]
    for img in encoded_images:
        parts.append({"inline_data": {"mime_type": img["mime_type"], "data": img["b64"]}})
    gen_cfg = {
        "temperature": 0.1,
        "responseMimeType": "application/json",
    }
    thinking_level = (os.getenv("GEMINI_THINKING_LEVEL") or ("LOW" if model_name.startswith("gemini-4") else "")).strip().upper()
    if thinking_level in ("LOW", "MEDIUM", "HIGH", "XHIGH"):
        gen_cfg["thinkingConfig"] = {"thinkingLevel": thinking_level}
    body = {
        "contents": [{"parts": parts}],
        "generationConfig": gen_cfg,
    }
    resp = requests.post(
        url,
        headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
        json=body,
        timeout=timeout_sec,
    )
    if not resp.ok:
        detail = ""
        try:
            err_json = resp.json()
            detail = (err_json.get("error") or {}).get("message") or ""
        except Exception:
            detail = (resp.text or "")[:200]
        raise RuntimeError(f"HTTP {resp.status_code}: {detail or resp.reason}")
    data = resp.json()
    candidates = data.get("candidates") or []
    if not candidates:
        raise RuntimeError("Gemini returned no candidates.")
    text_parts = (candidates[0].get("content") or {}).get("parts") or []
    raw_text = "".join(
        p.get("text", "") for p in text_parts if isinstance(p, dict) and not p.get("thought")
    )
    return extract_json_object(raw_text)


def _call_openai(acc, encoded_images, model_name, api_key, timeout_sec):
    if not api_key:
        raise RuntimeError("Missing OPENAI_API_KEY / SEVERITY_API_KEY for openai provider.")
    base_url = (os.getenv("OPENAI_BASE_URL") or "https://api.openai.com/v1").rstrip("/")
    url = f"{base_url}/chat/completions"
    user_content = [{"type": "text", "text": f"Telemetry:\n{_build_telemetry_text(acc, encoded_images)}"}]
    for img in encoded_images:
        user_content.append(
            {
                "type": "image_url",
                "image_url": {"url": f"data:{img['mime_type']};base64,{img['b64']}", "detail": "low"},
            }
        )
    body = {
        "model": model_name,
        "temperature": 0.1,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": _SYSTEM_PROMPT},
            {"role": "user", "content": user_content},
        ],
    }
    resp = requests.post(
        url,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        json=body,
        timeout=timeout_sec,
    )
    resp.raise_for_status()
    data = resp.json()
    choices = data.get("choices") or []
    if not choices:
        raise RuntimeError("OpenAI returned no choices.")
    raw_text = ((choices[0].get("message") or {}).get("content")) or ""
    return extract_json_object(raw_text)


def _call_ollama(acc, encoded_images, model_name, timeout_sec):
    base_url = (os.getenv("OLLAMA_BASE_URL") or "http://127.0.0.1:11434").rstrip("/")
    url = f"{base_url}/api/chat"
    body = {
        "model": model_name,
        "stream": False,
        "format": "json",
        "messages": [
            {"role": "system", "content": _SYSTEM_PROMPT},
            {
                "role": "user",
                "content": f"Telemetry:\n{_build_telemetry_text(acc, encoded_images)}",
                "images": [img["b64"] for img in encoded_images],
            },
        ],
    }
    resp = requests.post(url, json=body, timeout=timeout_sec)
    resp.raise_for_status()
    data = resp.json()
    raw_text = ((data.get("message") or {}).get("content")) or ""
    return extract_json_object(raw_text)


def analyze_incident_severity(acc, image_records, images_dir, trigger_reason="AUTO_UPLOAD"):
    """
    Run photo + sensor crash severity analysis and return a normalized dict.
    NEVER raises; returns a fail-safe FAILED_FALLBACK (effective HIGH) dict on error.
    """
    provider = get_severity_provider()
    model_name = get_model_name(provider)
    api_key = get_api_key(provider)
    timeout_sec = get_timeout_seconds()
    max_images = get_max_images()
    started = time.monotonic()

    encoded_images, used_ids = _load_encoded_images(image_records, images_dir, max_images=max_images)
    if not encoded_images:
        return build_fail_safe_result(
            "No readable crash photos available for severity analysis.",
            sensor_data=acc,
            provider=provider,
            model_name=model_name,
            image_ids=[],
            latency_ms=round((time.monotonic() - started) * 1000),
        )

    try:
        used_model = model_name
        if provider == "mock":
            raw_payload = _call_mock(acc, encoded_images)
            source = "MOCK_TEST"
        elif provider == "gemini":
            candidates = [model_name] + get_fallback_models(provider, model_name)
            last_err = None
            raw_payload = None
            for cand in candidates:
                try:
                    raw_payload = _call_gemini(acc, encoded_images, cand, api_key, timeout_sec)
                    used_model = cand
                    break
                except Exception as cand_exc:
                    last_err = cand_exc
                    err_s = str(cand_exc)
                    # Retry fallback model on transient 503/429/timeout/not-found
                    if any(tok in err_s for tok in ("HTTP 503", "HTTP 429", "HTTP 404", "timed out", "Connection")):
                        continue
                    raise
            if raw_payload is None:
                raise last_err or RuntimeError("All Gemini candidate models failed.")
            source = "AI_VISION"
        elif provider == "openai":
            raw_payload = _call_openai(acc, encoded_images, model_name, api_key, timeout_sec)
            source = "AI_VISION"
        elif provider == "ollama":
            raw_payload = _call_ollama(acc, encoded_images, model_name, timeout_sec)
            source = "AI_VISION"
        else:
            raise RuntimeError(f"Unsupported SEVERITY_PROVIDER: {provider}")

        normalized = normalize_decision(raw_payload, sensor_data=acc)
        normalized.update(
            {
                "provider": provider,
                "model_name": used_model,
                "source": source,
                "trigger_reason": trigger_reason,
                "image_ids": used_ids,
                "latency_ms": round((time.monotonic() - started) * 1000),
            }
        )
        return normalized
    except Exception as exc:
        return build_fail_safe_result(
            f"{provider} severity analysis failed: {exc}",
            sensor_data=acc,
            provider=provider,
            model_name=model_name,
            image_ids=used_ids,
            latency_ms=round((time.monotonic() - started) * 1000),
        )
