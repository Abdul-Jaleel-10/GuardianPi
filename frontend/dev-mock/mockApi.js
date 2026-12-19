// DEV-ONLY mock of the GuardianPi Flask API (Vite plugin).
// Never talks to Twilio, the real SQLite DB, the Flask server, or any network.
// Shapes mirror server.py serializers; see README.md for scenarios.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// ---------------------------------------------------------------- time utils
const pad = (n) => String(n).padStart(2, '0');
const fmt = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};
const ymd = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};
const parseTs = (s) => (s ? new Date(String(s).replace(' ', 'T')).getTime() : NaN);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);
const hex = (n) => crypto.randomBytes(n).toString('hex');
const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;
const MIN = 60;
const HOUR = 3600;
const DAY = 86400;

// ---------------------------------------------------------------- constants
const VEHICLE = 'TN-01-GP-2027';
const DEVICE = 'ESP32-CAM-01';
const DEMO_LAT = '12.8707391';
const DEMO_LON = '80.2221586';
const DEMO_NAME = "St. Paul's Block";
const MASKED_PHONE = '+91******4321';
const CANCEL_WINDOW_SEC = 15;
const OFFLINE_THRESHOLD = 25;
const GPS_MAX_AGE = 30;
const GPS_MAX_ACC = 100;

const LOCS = [
  { name: DEMO_NAME, lat: 12.8707391, lon: 80.2221586 },
  { name: 'Kelambakkam Bus Stand, OMR', lat: 12.7897, lon: 80.2193 },
  { name: 'Padur Signal, Old Mahabalipuram Rd', lat: 12.8261, lon: 80.2263 },
  { name: 'Navalur Toll Plaza, OMR', lat: 12.8452, lon: 80.2265 },
  { name: 'Sholinganallur Signal, OMR', lat: 12.901, lon: 80.2279 },
  { name: 'Thaiyur Junction, OMR', lat: 12.801, lon: 80.221 },
  { name: 'Kolapakkam Link Road, Vandalur-Kelambakkam Rd', lat: 12.824, lon: 80.182 },
];

// Fictional hospitals with obviously fake phone numbers (offsets in km from the query point).
const HOSPITALS = [
  { name: 'Greenfield City Hospital (Demo)', n: 0.9, e: 0.6, emerg: true, phone: '+91 44 5550 0101', operator: 'Greenfield Health Trust', hours: '24/7', addr: '12, OMR Service Road, Kelambakkam, Chengalpattu, 603103' },
  { name: 'Sri Lakshmi Multispeciality Hospital (Demo)', n: -1.8, e: 1.1, emerg: true, phone: '+91 44 5550 0102', operator: 'Sri Lakshmi Medical Foundation', hours: '24/7', addr: '48, Padur Main Road, Padur, Chengalpattu, 603103' },
  { name: 'Little Hearts Children\'s Clinic (Demo)', n: 2.0, e: -1.5, emerg: false, phone: '+91 44 5550 0103', operator: null, hours: 'Mo-Sa 09:00-19:00', addr: '5, Thaiyur Road, Thaiyur, Chengalpattu' },
  { name: 'Primary Health Centre - Padur (Demo)', n: 3.1, e: -0.8, emerg: null, phone: null, operator: 'Government of Tamil Nadu', hours: 'Mo-Sa 08:00-20:00', addr: null },
  { name: 'Bay View Trauma & Orthopaedic Centre (Demo)', n: 4.2, e: 2.4, emerg: true, phone: '+91 44 5550 0104', operator: 'Bay View Care Pvt Ltd', hours: '24/7', addr: '101, East Coast Road, Navalur, Chennai, 600130' },
  { name: 'Government Taluk Hospital (Demo)', n: -5.0, e: -2.0, emerg: true, phone: '+91 44 5550 0105', operator: 'Government of Tamil Nadu', hours: '24/7', addr: 'Hospital Road, Kolapakkam, Chengalpattu, 603202' },
];

const SCENARIOS = {
  idle: 'Eight historic incidents, none active. ESP32 online, phone GPS fresh.',
  countdown: 'One brand-new real incident, SMS PENDING, 15s cancel window restarts on every selection; auto-dispatches if not cancelled.',
  active: 'One ACTIVE incident (SMS DELIVERED, call CALL_INITIATED, UNACKNOWLEDGED) plus history. DEFAULT.',
  degraded: 'ESP32 offline ~3 min, phone GPS stale; incidents with LAST_KNOWN_GPS, LOCATION_UNAVAILABLE and USER_INTERACTION_REQUIRED call.',
  empty: 'No incidents at all (device and phone healthy).',
  offline: 'Every /api call (except /api/auth/session) returns 503: backend-unreachable state.',
  login: 'remote_mode true, unauthenticated. Any username + password "demo" signs in; anything else 401.',
  setup: 'setup_required true (local first-run operator account creation).',
};

// ---------------------------------------------------------------- state
function freshState(name, imagePool) {
  return {
    name,
    builtAt: Date.now(),
    acc: [],
    logs: [],
    imgs: [],
    calls: new Map(), // accident id -> call_request row
    tokens: new Map(), // raw token -> {accident_id, expires_ms, revoked}
    nextAcc: 1,
    nextLog: 1,
    nextImg: 1,
    pendingLogs: [],
    imgCursor: 0,
    imagePool,
    timers: [],
    publicBaseUrl: '',
    pairingToken: `mock-${crypto.randomBytes(18).toString('base64url')}`,
    device: { mode: 'online', lastSeenMs: Date.now(), bootMs: Date.now() - 3 * HOUR * 1000 - 17 * MIN * 1000 },
    mobile: { mode: 'live', sharing: true, lat: 12.8707391, lon: 80.2221586, accuracy: 9.5, receivedMs: Date.now(), gpsMs: Date.now() },
    callPollMs: null, // null = fresh each request
    callPermission: 'granted',
    auth: { requireAuth: false, remote: false, localAuth: false, setupRequired: false, authenticated: true, reason: 'VALID', users: new Map() },
    offline: false,
    hospitalCache: new Set(),
  };
}

function later(ctx, ms, fn) {
  const S = ctx.S;
  const h = setTimeout(() => {
    if (ctx.S !== S) return; // scenario switched meanwhile
    try { fn(); } catch (e) { console.warn('[mock-api] timer error', e?.message); }
  }, ms);
  if (h.unref) h.unref();
  S.timers.push(h);
}

function clearTimers(S) {
  for (const h of S.timers) clearTimeout(h);
  S.timers = [];
}

// ---------------------------------------------------------------- logs / images
function addLogAt(S, accId, ms, type, desc, status = 'info', source = 'SYSTEM') {
  ms = Math.min(ms, Date.now());
  S.pendingLogs.push({ _ms: ms, _seq: S.pendingLogs.length, accident_id: accId, timestamp: fmt(ms), event_type: type, description: desc, status, source });
}

function finalizeLogs(S) {
  S.pendingLogs.sort((a, b) => a._ms - b._ms || a._seq - b._seq);
  for (const l of S.pendingLogs) {
    const { _ms, _seq, ...rest } = l; // eslint-disable-line no-unused-vars
    S.logs.push({ id: S.nextLog++, ...rest });
  }
  S.pendingLogs = [];
}

function logLive(S, accId, type, desc, status = 'info', source = 'SYSTEM') {
  const ms = Date.now();
  S.logs.push({ id: S.nextLog++, accident_id: accId, timestamp: fmt(ms), event_type: type, description: desc, status, source });
}

function addImages(S, accId, count, t0, spreadSec) {
  const out = [];
  const pool = S.imagePool;
  for (let i = 0; i < count; i++) {
    const filename = pool.length ? pool[S.imgCursor % pool.length] : `mock-frame-${S.imgCursor + 1}.svg`;
    S.imgCursor++;
    const ms = Math.min(t0 + (1 + i * spreadSec) * 1000, Date.now());
    const rec = { id: S.nextImg++, accident_id: accId, filename, timestamp: fmt(ms), _ms: ms };
    S.imgs.push(rec);
    out.push(rec);
  }
  return out;
}

const imagesOf = (S, accId) =>
  S.imgs.filter((i) => i.accident_id === accId).map((i) => ({ id: i.id, filename: i.filename, timestamp: i.timestamp, url: `/images/${i.filename}` }));

// ---------------------------------------------------------------- incident builder
function addIncident(S, o) {
  const now = Date.now();
  const kind = o.kind || 'hardware';
  const sim = kind === 'simulated';
  const legacy = kind === 'legacy';
  const t0 = o.t0 ?? now - (o.ageSec ?? 0) * 1000;
  const id = S.nextAcc++;
  const incidentId = `${sim ? 'GPI-SIM' : 'GPI'}-${ymd(t0)}-${String(id).padStart(4, '0')}`;
  const loc = LOCS[o.loc ?? 0];
  const locSource = o.locSource || (sim ? 'SIMULATION_STATIC_DEMO' : legacy ? 'STATIC_DEMO_FALLBACK' : 'MOBILE_GPS');
  const unavailable = locSource === 'LOCATION_UNAVAILABLE';
  const g = sim ? (o.g ?? 3.35) : legacy ? null : (o.g ?? 4.8);
  const smsStatus = o.sms ?? (sim ? 'SKIPPED_SIMULATION' : legacy ? 'SENT' : 'DELIVERED');
  const callStatus = o.call ?? (sim ? 'SKIPPED_SIMULATION' : legacy ? 'UNKNOWN' : 'CALL_INITIATED');
  const cancelled = smsStatus === 'CANCELLED';
  const pending = smsStatus === 'PENDING';
  const dispatched = ['DELIVERED', 'SUBMITTED', 'FAILED'].includes(smsStatus) && !sim;
  const status = o.status ?? (cancelled ? 'CANCELLED' : 'ACTIVE');
  const response = o.response ?? (cancelled ? 'FALSE_ALARM_CANCELLED' : 'UNACKNOWLEDGED');
  const delay = o.dispatchSec ?? 16; // seconds after t0 the SMS left
  const ackSec = o.ackSec ?? 140;
  const assistSec = o.assistSec ?? 420;
  const resolveSec = o.resolveSec ?? 1500;
  const T = (s) => t0 + s * 1000;

  const lat = unavailable ? null : loc.lat.toFixed(7);
  const lon = unavailable ? null : loc.lon.toFixed(7);
  const a = {
    id,
    incident_id: incidentId,
    timestamp: fmt(t0),
    latitude: lat,
    longitude: lon,
    location_name: unavailable ? 'Location unavailable' : loc.name,
    status,
    buzzer_status: sim ? 'NOT_TRIGGERED_SIMULATION' : (status === 'ACTIVE' ? 'LOCAL_PULSE_TRIGGERED' : 'LOCAL_PULSE_COMPLETED'),
    sms_status: smsStatus,
    images_count: 0,
    device_id: sim ? 'SIMULATOR-01' : DEVICE,
    vehicle_id: legacy ? 'GUARDIANPI-BIKE-01' : VEHICLE,
    accel_g: g,
    accel_ms2: g == null ? null : r2(g * 9.80665),
    gyro_dps: g == null ? null : sim ? 218.4 : r1(120 + g * 22),
    tilt_deg: g == null ? null : sim ? 64.2 : r1(35 + g * 5.5),
    impact_delta_g: g == null ? null : sim ? 2.35 : r2(g - 1.02),
    trigger_reason: sim ? 'SIMULATED_CRASH_DEMO' : legacy ? 'LEGACY_IMAGE_UPLOAD' : 'MPU6050_IMPACT_THRESHOLD',
    sensor_data_source: sim ? 'SIMULATION' : legacy ? 'LEGACY_UPLOAD' : 'HARDWARE',
    is_simulated: sim,
    sms_sid: null,
    twilio_raw_status: null,
    sms_error: null,
    cancel_deadline: legacy ? null : fmt(T(CANCEL_WINDOW_SEC)),
    cancelled_at: null,
    sms_dispatched_at: null,
    response_status: response,
    acknowledged_at: null,
    assistance_arranged_at: null,
    resolved_at: null,
    operator_notes: o.notes ?? null,
    location_source: locSource,
    location_accuracy_m: locSource === 'MOBILE_GPS' ? r1(rnd(5, 14)) : null,
    location_timestamp: null,
    location_received_at: null,
    location_age_seconds: null,
    location_fallback_reason: null,
    call_status: callStatus,
    call_request_id: null,
    call_recipient_masked: null,
    call_requested_at: null,
    call_claimed_at: null,
    call_initiated_at: null,
    call_error: null,
  };

  if (locSource === 'MOBILE_GPS') {
    a.location_timestamp = fmt(T(-3));
    a.location_received_at = fmt(T(-2));
    a.location_age_seconds = 2;
  } else if (locSource === 'LAST_KNOWN_GPS') {
    a.location_accuracy_m = 22.4;
    a.location_timestamp = fmt(T(-9 * MIN));
    a.location_received_at = fmt(T(-9 * MIN));
    a.location_age_seconds = 9 * MIN;
    a.location_fallback_reason = 'Mobile GPS fix was older than 30s at impact time; using last known location.';
  } else if (locSource === 'LOCATION_UNAVAILABLE') {
    a.location_fallback_reason = 'No mobile GPS fix has ever been received for this device.';
  } else if (locSource === 'STATIC_DEMO_FALLBACK') {
    a.location_fallback_reason = 'Historical record prior to Mobile GPS integration';
  } else if (locSource === 'SIMULATION_STATIC_DEMO') {
    a.location_fallback_reason = 'Simulated demo coordinates';
  }

  const evSrc = sim ? 'SIMULATION' : 'AUTOMATIC_SENSOR';
  const pre = sim ? '[SIMULATION] ' : '';
  const telem = g == null ? '' : `, Impact: ${g.toFixed(2)} g, Gyro: ${a.gyro_dps} dps, Tilt: ${a.tilt_deg} deg`;
  addLogAt(S, id, T(0), 'ACCIDENT_DETECTED', `${pre}Incident ${incidentId} registered at ${a.location_name} (source: ${a.sensor_data_source})${telem}.`, 'danger', evSrc);
  if (locSource === 'MOBILE_GPS') {
    addLogAt(S, id, T(0), 'LOCATION_SNAPSHOT', `Live mobile GPS snapshot attached to ${incidentId} (accuracy +/-${a.location_accuracy_m}m).`, 'info', 'SYSTEM');
  } else if (locSource === 'LAST_KNOWN_GPS') {
    addLogAt(S, id, T(0), 'LOCATION_LAST_KNOWN', `Mobile GPS stale at impact; last known fix from ${a.location_timestamp} attached to ${incidentId}.`, 'warning', 'SYSTEM');
  } else if (locSource === 'LOCATION_UNAVAILABLE') {
    addLogAt(S, id, T(0), 'LOCATION_UNAVAILABLE', `No usable GPS coordinates available for ${incidentId}; hospital lookup will be skipped.`, 'error', 'SYSTEM');
  } else {
    addLogAt(S, id, T(0), 'LOCATION_FALLBACK', `Static demonstration coordinates attached to ${incidentId}.`, 'warning', 'SYSTEM');
  }
  if (!sim && !legacy) addLogAt(S, id, T(0), 'BUZZER_ACTIVATED', 'Local buzzer pulse triggered on ESP32 (GPIO 12).', 'warning', 'AUTOMATIC_SENSOR');

  const nImg = o.images ?? 5;
  const imgs = addImages(S, id, nImg, t0, 2);
  a.images_count = imgs.length;
  imgs.forEach((im, i) => addLogAt(S, id, im._ms, 'IMAGE_UPLOADED', `${pre}Frame #${i + 1}/5 stored for ${incidentId} (${im.filename}).`, 'info', evSrc));

  if (sim) {
    addLogAt(S, id, T(1), 'SMS_SKIPPED_SIMULATION', `SMS suppressed for simulated incident ${incidentId}.`, 'info', 'SIMULATION');
    addLogAt(S, id, T(1), 'CALL_SKIPPED_SIMULATION', `SIM calling skipped for simulated incident ${incidentId}.`, 'info', 'SIMULATION');
  } else if (!legacy) {
    addLogAt(S, id, T(1), 'SMS_COUNTDOWN_STARTED', `${CANCEL_WINDOW_SEC}-second cancellation window started for ${incidentId}.`, 'warning', 'SYSTEM');
  }

  if (cancelled) {
    const cs = o.cancelSec ?? 9;
    a.cancelled_at = fmt(T(cs));
    addLogAt(S, id, T(cs), 'ALERT_CANCELLED', `False alarm cancelled for ${incidentId}: ${o.cancelReason || 'Rider or operator confirmed safe within cancellation window.'} (Captured images and telemetry preserved; automatic emergency call cancelled).`, 'info', 'OPERATOR_MANUAL');
  }

  if (dispatched || (legacy && smsStatus === 'SENT')) {
    a.sms_dispatched_at = fmt(T(delay));
    a.sms_sid = `SM${hex(16)}`;
    a.twilio_raw_status = smsStatus === 'DELIVERED' ? 'delivered' : smsStatus === 'FAILED' ? 'failed' : legacy ? 'sent' : 'queued';
  }
  if (dispatched) {
    if (o.sos) addLogAt(S, id, T(delay), 'SOS_IMMEDIATE_TRIGGERED', `Operator triggered immediate SOS dispatch for ${incidentId}.`, 'danger', 'OPERATOR_MANUAL');
    else addLogAt(S, id, T(delay), 'CANCEL_WINDOW_EXPIRED', `15-second cancellation window expired with no user cancellation for ${incidentId}. Dispatching emergency SMS.`, 'warning', 'SYSTEM');
    if (smsStatus === 'FAILED') {
      a.sms_error = 'Twilio error 21608: unverified destination number on trial account.';
      addLogAt(S, id, T(delay + 1), 'SMS_FAILED', `Twilio emergency SMS failed for ${incidentId}: ${a.sms_error}`, 'error', 'AUTOMATIC_TWILIO');
    } else {
      addLogAt(S, id, T(delay + 1), 'SMS_SUBMITTED', `Twilio emergency SMS submitted to ${MASKED_PHONE} (SID: ${a.sms_sid}, Twilio status: queued, length: 168 chars, est. 2 trial segments).`, 'success', 'AUTOMATIC_TWILIO');
      if (smsStatus === 'DELIVERED') addLogAt(S, id, T(delay + 5), 'SMS_DELIVERED', `Twilio confirmed SMS delivery for SID ${a.sms_sid} (status: delivered).`, 'success', 'AUTOMATIC_TWILIO');
    }
    // call request
    const hasCall = !['UNKNOWN', 'SKIPPED_SIMULATION', 'DISABLED', 'CANCELLED'].includes(callStatus);
    if (hasCall) {
      const crid = `CALL-${incidentId}`;
      a.call_request_id = crid;
      a.call_recipient_masked = MASKED_PHONE;
      a.call_requested_at = fmt(T(delay + 1));
      const row = {
        id: id,
        call_request_id: crid,
        accident_id: id,
        incident_id: incidentId,
        device_id: DEVICE,
        vehicle_id: VEHICLE,
        recipient_masked: MASKED_PHONE,
        status: callStatus,
        trigger_source: o.sos ? 'MANUAL_IMMEDIATE_SOS' : 'AUTO_TIMEOUT',
        created_at: fmt(T(delay + 1)),
        expires_at: fmt(T(delay + 1 + 120)),
        claimed_at: null,
        claimed_by_device: null,
        initiated_at: null,
        completed_at: null,
        failure_reason: null,
      };
      addLogAt(S, id, T(delay + 1), 'CALL_REQUEST_CREATED', `Emergency SIM call request ${crid} queued for ${incidentId} to ${MASKED_PHONE} (expires ${row.expires_at}).`, 'warning', 'SYSTEM');
      if (callStatus !== 'PENDING') {
        a.call_claimed_at = fmt(T(delay + 4));
        row.claimed_at = a.call_claimed_at;
        row.claimed_by_device = 'ANDROID-COMPANION-01';
        addLogAt(S, id, T(delay + 4), 'CALL_REQUEST_CLAIMED', `Android companion claimed call request ${crid}.`, 'info', 'ANDROID_COMPANION');
      }
      if (callStatus === 'CALL_INITIATED') {
        a.call_initiated_at = fmt(T(delay + 6));
        row.initiated_at = a.call_initiated_at;
        row.completed_at = a.call_initiated_at;
        addLogAt(S, id, T(delay + 6), 'CALL_INITIATED', `SIM call intent launched for ${incidentId} (pickup not verified).`, 'success', 'ANDROID_COMPANION');
      } else if (callStatus === 'USER_INTERACTION_REQUIRED') {
        a.call_error = 'Phone locked or backgrounded: tap emergency notification on rider phone to initiate SIM call.';
        row.failure_reason = a.call_error;
        addLogAt(S, id, T(delay + 6), 'CALL_USER_INTERACTION_REQUIRED', `Android restricted automatic call launch for ${incidentId}; tap-to-call notification posted.`, 'warning', 'ANDROID_COMPANION');
      } else if (callStatus === 'FAILED') {
        a.call_error = 'Android companion reported CALL_PHONE permission was revoked.';
        row.failure_reason = a.call_error;
        row.completed_at = fmt(T(delay + 6));
        addLogAt(S, id, T(delay + 6), 'CALL_FAILED', `SIM call failed for ${incidentId}: ${a.call_error}`, 'error', 'ANDROID_COMPANION');
      }
      S.calls.set(id, row);
    }
  }

  if (legacy && smsStatus === 'SENT') addLogAt(S, id, T(delay), 'SMS_SENT', `Twilio emergency SMS sent to ${MASKED_PHONE} for ${incidentId}.`, 'success', 'AUTOMATIC_TWILIO');

  const ackStates = ['ACKNOWLEDGED', 'ASSISTANCE_ARRANGED', 'RESOLVED'];
  if (ackStates.includes(response)) {
    a.acknowledged_at = fmt(T(ackSec));
    addLogAt(S, id, T(ackSec), 'OPERATOR_ACKNOWLEDGED', `Operator manually acknowledged ${incidentId}${o.ackNote ? `: ${o.ackNote}` : '.'}`, 'info', 'OPERATOR_MANUAL');
  }
  if ((response === 'ASSISTANCE_ARRANGED' || (response === 'RESOLVED' && !o.skipAssist))) {
    a.assistance_arranged_at = fmt(T(assistSec));
    addLogAt(S, id, T(assistSec), 'ASSISTANCE_ARRANGED', `Operator manually recorded that assistance was arranged for ${incidentId}${o.notes ? `: ${o.notes}` : '.'}`, 'warning', 'OPERATOR_MANUAL');
  }
  if (response === 'RESOLVED') {
    a.resolved_at = fmt(T(resolveSec));
    addLogAt(S, id, T(resolveSec), 'ACCIDENT_RESOLVED', `Operator manually marked ${incidentId} as resolved${o.notes ? `: ${o.notes}` : '.'}`, 'success', 'OPERATOR_MANUAL');
  }
  if (pending) a.sms_status = 'PENDING';
  S.acc.push(a);
  return a;
}

// ---------------------------------------------------------------- history sets
const H = {
  legacy9d: { kind: 'legacy', ageSec: 9 * DAY + 3 * HOUR, loc: 0, status: 'RESOLVED', response: 'RESOLVED', skipAssist: true, notes: 'Imported from pre-telemetry prototype run.' },
  hw6d: { ageSec: 6 * DAY + 2 * HOUR, loc: 2, g: 7.8, status: 'RESOLVED', response: 'RESOLVED', notes: 'Rider reached by phone; minor abrasions, no ambulance needed.' },
  sim5d: { kind: 'simulated', ageSec: 5 * DAY + 5 * HOUR, loc: 0, status: 'RESOLVED', response: 'RESOLVED', skipAssist: true },
  cancel3d: { ageSec: 3 * DAY + 40 * MIN, loc: 3, g: 3.1, sms: 'CANCELLED', call: 'CANCELLED', cancelSec: 7, cancelReason: 'Bike dropped while parking; rider confirmed safe.' },
  hw2d: { ageSec: 2 * DAY + 6 * HOUR, loc: 4, g: 9.4, status: 'RESOLVED', response: 'RESOLVED', notes: 'Ambulance dispatched from nearest demo hospital; rider stable.', sos: true, ackSec: 95, assistSec: 260, resolveSec: 2100 },
  smsfail1d: { ageSec: DAY + 4 * HOUR, loc: 1, g: 2.6, sms: 'FAILED', call: 'FAILED', status: 'RESOLVED', response: 'RESOLVED', skipAssist: true, notes: 'SMS failed (trial number unverified); rider contacted via phone call.' },
  sim20h: { kind: 'simulated', ageSec: 20 * HOUR, loc: 0, status: 'RESOLVED', response: 'RESOLVED', skipAssist: true },
  hw5h: { ageSec: 5 * HOUR + 12 * MIN, loc: 5, g: 5.2, status: 'RESOLVED', response: 'RESOLVED', notes: 'Pothole fall; rider taken to clinic by passers-by.' },
};
const HIST_ALL = [H.legacy9d, H.hw6d, H.sim5d, H.cancel3d, H.hw2d, H.smsfail1d, H.sim20h, H.hw5h];
const HIST_SHORT = [H.hw6d, H.sim5d, H.cancel3d, H.hw2d, H.smsfail1d, H.hw5h];

// ---------------------------------------------------------------- scenario builders
function buildScenario(ctx, name) {
  const old = ctx.S;
  if (old) clearTimers(old);
  const S = freshState(name, ctx.imagePool);
  ctx.S = S;
  const now = Date.now();
  const hist = (list) => list.forEach((o) => addIncident(S, o));

  // a few non-incident system logs
  addLogAt(S, null, now - 2 * DAY * 1000, 'AUTH_LOGIN_SUCCESS', "Operator 'rider' signed in (local session).", 'info', 'SYSTEM');
  addLogAt(S, null, now - 30 * HOUR * 1000, 'PAIRING_TOKEN_ROTATED', `Operator rotated mobile GPS pairing token for ${DEVICE}.`, 'info', 'OPERATOR_MANUAL');

  switch (name) {
    case 'idle':
      hist(HIST_ALL);
      break;
    case 'empty':
      break;
    case 'countdown': {
      hist(HIST_SHORT);
      const a = addIncident(S, { t0: now, g: 6.8, loc: 0, sms: 'PENDING', call: 'PENDING', response: 'UNACKNOWLEDGED' });
      a.cancel_deadline = fmt(now + CANCEL_WINDOW_SEC * 1000);
      a._deadlineMs = now + CANCEL_WINDOW_SEC * 1000;
      later(ctx, CANCEL_WINDOW_SEC * 1000 + 150, () => dispatchSms(ctx, a, 'AUTO_TIMEOUT'));
      break;
    }
    case 'degraded': {
      S.device = { mode: 'offline', lastSeenMs: now - 3 * MIN * 1000 - 8000, bootMs: now - 5 * HOUR * 1000 };
      S.mobile = { mode: 'fixed', sharing: true, lat: 12.8707391, lon: 80.2221586, accuracy: 38.5, receivedMs: now - 7 * MIN * 1000 - 20000, gpsMs: now - 7 * MIN * 1000 - 21000 };
      S.callPollMs = now - 6 * MIN * 1000;
      hist([H.hw6d, H.sim5d, H.smsfail1d, H.cancel3d]);
      addIncident(S, { ageSec: 3 * HOUR, loc: 6, g: 8.1, locSource: 'LOCATION_UNAVAILABLE', status: 'ACTIVE', response: 'ACKNOWLEDGED', call: 'FAILED', ackSec: 200, ackNote: 'Rider unreachable; location unknown, trying emergency contact.' });
      addIncident(S, { ageSec: 40 * MIN, loc: 5, g: 6.3, locSource: 'LAST_KNOWN_GPS', sms: 'DELIVERED', call: 'USER_INTERACTION_REQUIRED', status: 'ACTIVE', response: 'UNACKNOWLEDGED' });
      addIncident(S, { ageSec: 14 * MIN, loc: 2, g: 4.4, locSource: 'LAST_KNOWN_GPS', sms: 'SUBMITTED', call: 'CLAIMED', status: 'ACTIVE', response: 'UNACKNOWLEDGED' });
      break;
    }
    case 'login':
      S.auth = { requireAuth: true, remote: true, localAuth: false, setupRequired: false, authenticated: false, reason: 'NO_SESSION', users: new Map() };
      hist(HIST_SHORT);
      addIncident(S, { ageSec: 25 * MIN, loc: 0, g: 5.9, status: 'ACTIVE', response: 'UNACKNOWLEDGED' });
      break;
    case 'setup':
      S.auth = { requireAuth: true, remote: false, localAuth: true, setupRequired: true, authenticated: false, reason: 'NO_SESSION', users: new Map() };
      hist(HIST_SHORT);
      break;
    case 'offline':
    case 'active':
    default:
      hist(HIST_SHORT);
      addIncident(S, { ageSec: 6 * MIN + 12, loc: 0, g: 6.4, status: 'ACTIVE', response: 'UNACKNOWLEDGED', sms: 'DELIVERED', call: 'CALL_INITIATED' });
      if (name === 'offline') S.offline = true;
      break;
  }
  finalizeLogs(S);
  return S;
}

// ---------------------------------------------------------------- serializers
function validCoords(a) {
  if (a.latitude == null || a.longitude == null) return false;
  if (String(a.latitude).trim() === '' || String(a.longitude).trim() === '') return false;
  const la = Number(a.latitude);
  const lo = Number(a.longitude);
  return Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180 && !(la === 0 && lo === 0);
}

function serializeAccident(S, a, extra = {}) {
  const out = { ...a };
  delete out._deadlineMs;
  out.is_simulated = Boolean(out.is_simulated);
  if (validCoords(out)) {
    out.maps_url = `https://www.google.com/maps?q=${out.latitude},${out.longitude}`;
  } else {
    out.latitude = null;
    out.longitude = null;
    out.maps_url = null;
  }
  out.server_time = fmt(Date.now());
  if (!out.call_status) out.call_status = out.is_simulated ? 'SKIPPED_SIMULATION' : 'UNKNOWN';
  let remaining = 0;
  if (out.sms_status === 'PENDING' && out.status === 'ACTIVE') {
    const dl = parseTs(out.cancel_deadline);
    if (Number.isFinite(dl)) remaining = Math.max(0, Math.ceil((dl - Date.now()) / 1000));
  }
  out.remaining_cancel_seconds = remaining;
  if ('call_request' in extra) out.call_request = extra.call_request;
  if (extra.images !== undefined) out.images = extra.images;
  if (extra.timeline !== undefined) out.timeline = extra.timeline;
  return out;
}

const withImages = (S, a) => serializeAccident(S, a, { images: imagesOf(S, a.id) });
const listShape = (S, a) => serializeAccident(S, a, { images: imagesOf(S, a.id), call_request: S.calls.get(a.id) || null });
const detailShape = (S, a) =>
  serializeAccident(S, a, {
    images: imagesOf(S, a.id),
    timeline: S.logs.filter((l) => l.accident_id === a.id),
    call_request: S.calls.get(a.id) || null,
  });

function devicePayload(S) {
  const now = Date.now();
  const d = S.device;
  const lastSeen = d.mode === 'online' ? now - Math.round(rnd(800, 3800)) : d.lastSeenMs;
  const secs = Math.max(0, Math.floor((now - lastSeen) / 1000));
  const online = secs <= OFFLINE_THRESHOLD;
  const lastHw = [...S.acc].reverse().find((x) => !x.is_simulated && x.sensor_data_source === 'HARDWARE' && x.images_count > 0);
  const lastImg = lastHw ? [...S.imgs].reverse().find((i) => i.accident_id === lastHw.id) : null;
  return {
    backend_connected: true,
    esp32_online: online,
    status: online ? 'ONLINE' : 'OFFLINE',
    reason: online ? 'Heartbeat active' : `No communication in last ${OFFLINE_THRESHOLD}s`,
    device_id: DEVICE,
    vehicle_id: VEHICLE,
    last_communication: fmt(lastSeen),
    last_image_upload: lastImg ? lastImg.timestamp : null,
    seconds_since_last_seen: secs,
    offline_threshold_seconds: OFFLINE_THRESHOLD,
    camera_available: true,
    mpu_available: true,
    buzzer_pin_ready: true,
    wifi_rssi: online ? Math.round(rnd(-62, -55)) : -88,
    ip_address: '192.168.1.42',
    firmware_version: 'gpi-esp32cam-2.1.0',
    uptime_ms: Math.max(0, lastSeen - d.bootMs),
    live_accel_g: r2(rnd(0.97, 1.05)),
    live_tilt_deg: r1(rnd(1.2, 3.4)),
  };
}

function mobilePayload(S, includeToken) {
  const now = Date.now();
  const m = S.mobile;
  const pollMs = S.callPollMs ?? now - Math.round(rnd(500, 2800));
  const base = {
    device_id: DEVICE,
    vehicle_id: VEHICLE,
    max_age_seconds: GPS_MAX_AGE,
    max_accuracy_meters: GPS_MAX_ACC,
    companion_gateway_port: 5050,
    auto_call_enabled: true,
    server_auto_call_enabled: true,
    device_auto_call_enabled: true,
    last_call_poll_at: fmt(pollMs),
    android_call_permission: S.callPermission,
    android_sim_ready: true,
    call_expiry_seconds: 120,
  };
  if (includeToken) {
    base.pairing_token = S.pairingToken;
    base.companion_path = `/location-companion?token=${S.pairingToken}`;
    base.public_base_url = S.publicBaseUrl;
    base.public_base_url_configured = Boolean(S.publicBaseUrl);
    base.share_link_test_enabled = true;
    base.hardware_evidence_test_mode = false;
  }
  if (m.mode === 'none') {
    return { ...base, sharing_active: false, latitude: null, longitude: null, accuracy_m: null, location_source: null, gps_timestamp: null, received_at: null, age_seconds: null, is_fresh: false, is_accurate: false, is_usable: false, status_label: 'UNAVAILABLE', reason: 'Mobile location sharing has not been started.' };
  }
  const live = m.mode === 'live' && m.sharing;
  const receivedMs = live ? now - Math.round(rnd(900, 3200)) : m.receivedMs;
  const gpsMs = live ? receivedMs - 600 : m.gpsMs;
  const age = Math.max(0, (now - receivedMs) / 1000);
  const accuracy = live ? r1(m.accuracy + rnd(-1.5, 1.5)) : m.accuracy;
  const fresh = age <= GPS_MAX_AGE;
  const accurate = accuracy <= GPS_MAX_ACC;
  const usable = m.sharing && fresh && accurate;
  let label;
  let reason;
  if (!m.sharing) { label = 'STOPPED'; reason = 'Rider stopped mobile location sharing.'; }
  else if (!fresh) { label = 'STALE'; reason = `Last GPS update was ${Math.floor(age)}s ago (max ${GPS_MAX_AGE}s).`; }
  else if (!accurate) { label = 'POOR_ACCURACY'; reason = `GPS accuracy +/-${accuracy.toFixed(0)}m exceeds ${GPS_MAX_ACC.toFixed(0)}m limit.`; }
  else { label = 'ACTIVE_VALID'; reason = 'Live mobile GPS active, fresh, and within accuracy threshold.'; }
  const jitter = live ? rnd(-0.00002, 0.00002) : 0;
  return {
    ...base,
    sharing_active: m.sharing,
    latitude: r7(m.lat + jitter),
    longitude: r7(m.lon + jitter),
    accuracy_m: accuracy,
    location_source: 'MOBILE_GPS',
    gps_timestamp: fmt(gpsMs),
    received_at: fmt(receivedMs),
    age_seconds: r1(age),
    is_fresh: fresh,
    is_accurate: accurate,
    is_usable: usable,
    status_label: label,
    reason,
  };
}
const r7 = (x) => Math.round(x * 1e7) / 1e7;

function statsPayload(S) {
  const total = S.acc.length;
  const sim = S.acc.filter((a) => a.is_simulated).length;
  const alerts = S.acc.filter((a) => ['SENT', 'SUBMITTED', 'DELIVERED'].includes(a.sms_status)).length;
  const latest = S.acc.length ? S.acc.reduce((m, a) => (a.id > m.id ? a : m)) : null;
  const pendingRows = S.acc.filter((a) => a.sms_status === 'PENDING' && a.status === 'ACTIVE');
  const pending = pendingRows.length ? pendingRows.reduce((m, a) => (a.id > m.id ? a : m)) : null;
  const remote = S.auth.remote;
  return {
    total_accidents: total,
    hardware_accidents: total - sim,
    simulated_accidents: sim,
    total_images: S.imgs.length,
    total_alerts: alerts,
    system_status: 'ONLINE',
    backend_connected: true,
    access_scope: remote ? 'remote' : 'local',
    sms_test_suppressed: false,
    hardware_evidence_test_mode: false,
    device_status: devicePayload(S),
    mobile_location: mobilePayload(S, !remote),
    buzzer_active: false,
    active_buzzer_accident_id: null,
    latest_accident: latest ? withImages(S, latest) : null,
    pending_alert: pending ? withImages(S, pending) : null,
    demo_location: { location_name: DEMO_NAME, latitude: DEMO_LAT, longitude: DEMO_LON },
    prototype_info: {
      current_prototype: 'ESP32-CAM PoC: 5 post-impact JPEG frames over Wi-Fi, MPU6050 impact/gyro/tilt telemetry, preconfigured demo coordinates, Twilio SMS.',
      proposed_final_product: 'Raspberry Pi 5 production unit: continuous 30s video ring buffer (15s pre-crash + 15s post-crash), live GPS module, independent 4G/LTE cellular connectivity.',
    },
  };
}

// ---------------------------------------------------------------- hospitals
function haversineKm(la1, lo1, la2, lo2) {
  const R = 6371.0088;
  const p1 = (la1 * Math.PI) / 180;
  const p2 = (la2 * Math.PI) / 180;
  const dp = p2 - p1;
  const dl = ((lo2 - lo1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const HOSP_DISCLAIMER = 'Data \u00a9 OpenStreetMap contributors (Overpass API). Approximate straight-line distances from stored incident coordinates. Hospital bed availability, emergency department readiness, and ambulance availability are not verified. [MOCK DATA: fictional hospitals and phone numbers]';

function locationMeta(a) {
  return {
    incident_id: a.incident_id,
    location_name: a.location_name,
    location_source: a.location_source || (validCoords(a) ? 'STATIC_DEMO_FALLBACK' : 'LOCATION_UNAVAILABLE'),
    location_accuracy_m: a.location_accuracy_m,
    location_timestamp: a.location_timestamp,
    location_fallback_reason: a.location_fallback_reason,
  };
}

function hospitalsPayload(S, lat, lon, { refresh = false, meta = null } = {}) {
  const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  const cached = !refresh && S.hospitalCache.has(key);
  S.hospitalCache.add(key);
  const kmLat = 110.574;
  const kmLon = 111.32 * Math.cos((lat * Math.PI) / 180);
  const hospitals = HOSPITALS.map((h) => {
    const hLat = r7(lat + h.n / kmLat);
    const hLon = r7(lon + h.e / kmLon);
    const digits = h.phone ? h.phone.replace(/[^\d+]/g, '') : null;
    let label = 'Emergency Dept Not Listed in OSM';
    let tag = null;
    if (h.emerg === true) { label = 'Emergency Dept Reported (OSM)'; tag = 'yes'; }
    else if (h.emerg === false) { label = 'No Emergency Dept (OSM)'; tag = 'no'; }
    return {
      name: h.name,
      distance_km: r2(haversineKm(lat, lon, hLat, hLon)),
      latitude: hLat,
      longitude: hLon,
      address: h.addr,
      phone: h.phone,
      tel_href: digits ? `tel:${digits}` : null,
      emergency_available: h.emerg,
      emergency_label: label,
      emergency_tag: tag,
      operator: h.operator,
      opening_hours: h.hours,
      navigation_url: `https://www.google.com/maps/dir/?api=1&origin=${lat},${lon}&destination=${hLat},${hLon}`,
      osm_url: `https://www.openstreetmap.org/?mlat=${hLat}&mlon=${hLon}#map=16/${hLat}/${hLon}`,
    };
  }).sort((x, y) => x.distance_km - y.distance_km);
  return {
    available: true,
    cached,
    stale_cache: false,
    source_endpoint: 'https://overpass-api.de/api/interpreter',
    query_meta: { http_status: 200, duration_ms: cached ? 0 : Math.round(rnd(900, 2100)), mock: true },
    attribution: 'Data \u00a9 OpenStreetMap contributors (Overpass API)',
    query_location: { latitude: lat, longitude: lon, radius_m: 10000 },
    location_meta: meta,
    hospitals,
    fetched_at: fmt(Date.now()),
    google_maps_search_url: `https://www.google.com/maps/search/hospital/@${lat},${lon},14z`,
    disclaimer: HOSP_DISCLAIMER,
  };
}

function hospitalsForAccident(S, a, refresh) {
  const meta = locationMeta(a);
  if (!validCoords(a)) {
    return {
      available: false,
      hospitals: [],
      query_location: null,
      location_meta: meta,
      cached: false,
      stale_cache: false,
      error: 'Nearby hospital lookup skipped: incident GPS coordinates are unavailable.',
      google_maps_search_url: null,
      attribution: 'Data \u00a9 OpenStreetMap contributors',
      disclaimer: 'Hospital bed availability, emergency department readiness, and ambulance availability are not verified.',
    };
  }
  return hospitalsPayload(S, Number(a.latitude), Number(a.longitude), { refresh, meta });
}

// ---------------------------------------------------------------- SMS dispatch / mutations
function dispatchSms(ctx, a, trigger) {
  const S = ctx.S;
  if (a.sms_status !== 'PENDING' || a.status === 'CANCELLED') return false;
  const now = Date.now();
  a.sms_dispatched_at = fmt(now);
  if (trigger === 'MANUAL_IMMEDIATE_SOS') {
    logLive(S, a.id, 'SOS_IMMEDIATE_TRIGGERED', `Operator triggered immediate SOS dispatch for ${a.incident_id}.`, 'danger', 'OPERATOR_MANUAL');
  } else {
    logLive(S, a.id, 'CANCEL_WINDOW_EXPIRED', `15-second cancellation window expired with no user cancellation for ${a.incident_id}. Dispatching emergency SMS.`, 'warning', 'SYSTEM');
  }
  a.sms_status = 'SUBMITTED';
  a.sms_sid = `SM${hex(16)}`;
  a.twilio_raw_status = 'queued';
  logLive(S, a.id, 'SMS_SUBMITTED', `Twilio emergency SMS submitted to ${MASKED_PHONE} (SID: ${a.sms_sid}, Twilio status: queued, length: 171 chars, est. 2 trial segments).`, 'success', 'AUTOMATIC_TWILIO');

  const crid = `CALL-${a.incident_id}`;
  a.call_request_id = crid;
  a.call_recipient_masked = MASKED_PHONE;
  a.call_requested_at = fmt(now);
  a.call_status = 'PENDING';
  const row = {
    id: a.id,
    call_request_id: crid,
    accident_id: a.id,
    incident_id: a.incident_id,
    device_id: DEVICE,
    vehicle_id: VEHICLE,
    recipient_masked: MASKED_PHONE,
    status: 'PENDING',
    trigger_source: trigger,
    created_at: fmt(now),
    expires_at: fmt(now + 120000),
    claimed_at: null,
    claimed_by_device: null,
    initiated_at: null,
    completed_at: null,
    failure_reason: null,
  };
  S.calls.set(a.id, row);
  logLive(S, a.id, 'CALL_REQUEST_CREATED', `Emergency SIM call request ${crid} queued for ${a.incident_id} to ${MASKED_PHONE} (expires ${row.expires_at}).`, 'warning', 'SYSTEM');

  later(ctx, 2500, () => {
    if (a.call_status !== 'PENDING') return;
    a.call_status = 'CLAIMED';
    a.call_claimed_at = fmt(Date.now());
    row.status = 'CLAIMED';
    row.claimed_at = a.call_claimed_at;
    row.claimed_by_device = 'ANDROID-COMPANION-01';
    logLive(S, a.id, 'CALL_REQUEST_CLAIMED', `Android companion claimed call request ${crid}.`, 'info', 'ANDROID_COMPANION');
  });
  later(ctx, 4000, () => {
    if (a.sms_status !== 'SUBMITTED') return;
    a.sms_status = 'DELIVERED';
    a.twilio_raw_status = 'delivered';
    logLive(S, a.id, 'SMS_DELIVERED', `Twilio confirmed SMS delivery for SID ${a.sms_sid} (status: delivered).`, 'success', 'AUTOMATIC_TWILIO');
  });
  later(ctx, 5000, () => {
    if (!['PENDING', 'CLAIMED'].includes(a.call_status)) return;
    a.call_status = 'CALL_INITIATED';
    a.call_initiated_at = fmt(Date.now());
    row.status = 'CALL_INITIATED';
    row.initiated_at = a.call_initiated_at;
    row.completed_at = a.call_initiated_at;
    logLive(S, a.id, 'CALL_INITIATED', `SIM call intent launched for ${a.incident_id} (pickup not verified).`, 'success', 'ANDROID_COMPANION');
  });
  return true;
}

function createLiveIncident(ctx, o) {
  const S = ctx.S;
  const a = addIncident(S, o);
  // addIncident queued logs in pendingLogs; flush them with live ids (already chronological).
  finalizeLogs(S);
  return a;
}

// ---------------------------------------------------------------- http helpers
function send(res, code, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-GuardianPi-Mock', '1');
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    if (req.method === 'GET' || req.method === 'HEAD') return resolve({});
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size <= 1024 * 1024) chunks.push(c);
    });
    req.on('end', () => {
      try {
        const txt = Buffer.concat(chunks).toString('utf8');
        const v = txt ? JSON.parse(txt) : {};
        resolve(v && typeof v === 'object' ? v : {});
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function mockSvg(n) {
  const hue = (n * 47) % 360;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},35%,18%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360},30%,8%)"/></linearGradient></defs>
  <rect width="640" height="480" fill="url(#g)"/>
  <g stroke="#38BDF8" stroke-opacity=".5" stroke-width="1.5" fill="none"><path d="M320 200v80M280 240h80"/><circle cx="320" cy="240" r="54"/><rect x="24" y="24" width="592" height="432" rx="6"/></g>
  <text x="320" y="352" text-anchor="middle" fill="#E2E8F0" font-family="monospace" font-size="22">MOCK EVIDENCE FRAME #${n}</text>
  <text x="320" y="382" text-anchor="middle" fill="#94A3B8" font-family="monospace" font-size="14">GuardianPi dev-mock placeholder (no JPEGs in /images)</text>
</svg>`;
}

function sendImage(res, ctx, filename) {
  const base = path.basename(String(filename || ''));
  const m = /^mock-frame-(\d+)\.svg$/.exec(base);
  if (m) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-GuardianPi-Mock', '1');
    return res.end(mockSvg(Number(m[1])));
  }
  if (base === filename && ctx.imageSet.has(base)) {
    const ext = path.extname(base).toLowerCase();
    const ct = ext === '.png' ? 'image/png' : 'image/jpeg';
    return fs.readFile(path.join(ctx.imagesDir, base), (err, buf) => {
      if (err) return send(res, 404, { success: false, error: 'Evidence image file is unavailable on disk.' });
      res.statusCode = 200;
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-GuardianPi-Mock', '1');
      res.end(buf);
    });
  }
  return send(res, 404, { success: false, error: 'Image not found.' });
}

// ---------------------------------------------------------------- shared-incident token resolution
function resolveToken(ctx, token) {
  const S = ctx.S;
  const t = String(token || '');
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(t)) return { err: 'Invalid or malformed incident access link.', code: 404 };
  const lower = t.toLowerCase();
  if (lower.startsWith('missing')) return { err: 'Incident link is invalid or does not exist.', code: 404 };
  if (lower.startsWith('expired')) return { err: 'This incident access link has expired.', code: 410 };
  if (lower.startsWith('revoked')) return { err: 'This incident access link has been revoked.', code: 403 };
  if (lower.startsWith('cancelled')) return { err: 'This emergency alert was cancelled.', code: 403 };
  let acc = null;
  let expiresMs = Date.now() + 23 * HOUR * 1000;
  if (lower.startsWith('demo')) {
    const live = S.acc.filter((a) => a.status !== 'CANCELLED' && !a.is_simulated && a.images_count > 0);
    acc = live.length ? live[live.length - 1] : S.acc.filter((a) => a.status !== 'CANCELLED').pop() || null;
    if (!acc) return { err: 'Incident link is invalid or does not exist.', code: 404 };
  } else if (S.tokens.has(t)) {
    const rec = S.tokens.get(t);
    if (rec.revoked) return { err: 'This incident access link has been revoked.', code: 403 };
    if (rec.expires_ms <= Date.now()) return { err: 'This incident access link has expired.', code: 410 };
    acc = S.acc.find((a) => a.id === rec.accident_id) || null;
    expiresMs = rec.expires_ms;
    if (!acc) return { err: 'Associated incident record was not found.', code: 404 };
    if (acc.status === 'CANCELLED') return { err: 'This emergency alert was cancelled.', code: 403 };
  } else {
    return { err: 'Incident link is invalid or does not exist.', code: 404 };
  }
  return { acc, expiresMs };
}

function sharedIncidentPayload(S, a, token, expiresMs) {
  const sms = a.sms_status || 'UNKNOWN';
  const smsNote =
    sms === 'DELIVERED' ? 'Emergency SMS delivery confirmed by Twilio.'
    : sms === 'SUBMITTED' ? 'Emergency SMS submitted to Twilio carrier queue; handset delivery not yet verified.'
    : sms === 'SKIPPED_TEST_MODE' ? 'SMS suppressed in isolated credit-free test mode.'
    : sms === 'SKIPPED_SIMULATION' ? 'SMS skipped for simulated incident.'
    : sms === 'FAILED' ? 'Emergency SMS dispatch failed.'
    : `SMS status: ${sms}.`;
  const call = a.call_status || 'UNKNOWN';
  const callNotes = {
    CALL_INITIATED: 'SIM call intent launched from companion phone; recipient pickup/answer is not verified.',
    CLAIMED: 'Companion phone claimed call request and is initiating the SIM dialer.',
    PENDING: 'SIM call request queued for paired Android companion.',
    FAILED: a.call_error || 'Automatic SIM call failed.',
    USER_INTERACTION_REQUIRED: a.call_error || 'User tap required on emergency notification (Android restricted background/locked call launch).',
    NOTIFICATION_TAPPED: 'User tapped the emergency notification; revalidating call request with backend.',
    CALL_BLOCKED: a.call_error || 'Automatic call launch was blocked by Android background policy.',
    PERMISSION_UNAVAILABLE: a.call_error || 'CALL_PHONE permission missing on companion phone.',
    EXPIRED: 'Call request expired before an active companion phone claimed it.',
    DISABLED: 'Automatic SIM calling was disabled in companion or server settings.',
    SKIPPED_TEST_MODE: a.call_error || 'Skipped - Test Mode: automatic SIM calling was intentionally suppressed.',
    SKIPPED_SIMULATION: 'SIM calling skipped for simulated incident.',
  };
  const ok = validCoords(a);
  const imgs = S.imgs.filter((i) => i.accident_id === a.id);
  return {
    incident_id: a.incident_id,
    timestamp: a.timestamp,
    vehicle_id: a.vehicle_id,
    status: a.status,
    is_simulated: Boolean(a.is_simulated),
    latitude: ok ? a.latitude : null,
    longitude: ok ? a.longitude : null,
    location_name: a.location_name,
    location_source: a.location_source || (ok ? 'STATIC_DEMO_FALLBACK' : 'LOCATION_UNAVAILABLE'),
    location_accuracy_m: a.location_accuracy_m,
    location_timestamp: a.location_timestamp,
    location_fallback_reason: a.location_fallback_reason,
    maps_url: ok ? `https://www.google.com/maps?q=${a.latitude},${a.longitude}` : null,
    accel_g: a.accel_g,
    accel_ms2: a.accel_ms2,
    gyro_dps: a.gyro_dps,
    tilt_deg: a.tilt_deg,
    impact_delta_g: a.impact_delta_g,
    trigger_reason: a.trigger_reason,
    sensor_data_source: a.sensor_data_source,
    sms_status: sms,
    sms_status_note: smsNote,
    call_status: call,
    call_recipient_masked: a.call_recipient_masked,
    call_initiated_at: a.call_initiated_at,
    call_status_note: callNotes[call] || 'SIM call status unavailable.',
    images_count: imgs.length,
    images: imgs.map((i) => ({ id: i.id, timestamp: i.timestamp, url: `/api/shared-incidents/${token}/images/${i.id}` })),
    expires_at: fmt(expiresMs),
    server_time: fmt(Date.now()),
    read_only: true,
  };
}

function mintToken(ctx, a, expiryHours, purpose) {
  const S = ctx.S;
  const token = crypto.randomBytes(16).toString('base64url');
  const hours = expiryHours ?? 24;
  const expires = Date.now() + hours * HOUR * 1000;
  S.tokens.set(token, { accident_id: a.id, expires_ms: expires, revoked: false, purpose });
  logLive(S, a.id, 'INCIDENT_SHARE_TOKEN_ISSUED', `Scoped read-only incident share token issued for ${a.incident_id} (${purpose}, expires ${fmt(expires)}).`, 'info', 'SYSTEM');
  return { token, expires: fmt(expires) };
}

// ---------------------------------------------------------------- router
async function route(ctx, req, res, url, body) {
  const S = ctx.S;
  const method = req.method;
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const q = url.searchParams;
  const get = method === 'GET';
  const post = method === 'POST';
  let m;

  // auth ---------------------------------------------------------------
  if (p === '/api/auth/session' && get) {
    const au = S.auth;
    if (au.authenticated) {
      return send(res, 200, {
        authenticated: true,
        reason: 'VALID',
        setup_required: false,
        remote_mode: au.remote,
        local_auth_required: au.localAuth,
        user: { id: 1, username: au.username || 'rider', role: 'RIDER_OPERATOR' },
        csrf_token: 'mock-csrf-token',
        expires_at: fmt(Date.now() + 12 * HOUR * 1000),
      });
    }
    return send(res, 200, { authenticated: false, reason: au.reason, setup_required: au.setupRequired, remote_mode: au.remote, local_auth_required: au.localAuth });
  }
  if (p === '/api/auth/login' && post) {
    const username = String(body.username || '').trim();
    const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password) return send(res, 400, { success: false, error: 'Username and password are required.' });
    const known = S.auth.users.get(username.toLowerCase());
    if (!(password === 'demo' || (known !== undefined && known === password))) {
      logLive(S, null, 'AUTH_LOGIN_FAILED', `Failed login attempt for '${username}'.`, 'warning', 'SYSTEM');
      return send(res, 401, { success: false, error: 'Invalid username or password.' });
    }
    S.auth.authenticated = true;
    S.auth.username = username;
    S.auth.reason = 'VALID';
    logLive(S, null, 'AUTH_LOGIN_SUCCESS', `Operator '${username}' signed in.`, 'info', 'SYSTEM');
    return send(res, 200, {
      success: true,
      authenticated: true,
      remote_mode: S.auth.remote,
      user: { id: 1, username, role: 'RIDER_OPERATOR' },
      csrf_token: 'mock-csrf-token',
      expires_at: fmt(Date.now() + 12 * HOUR * 1000),
    });
  }
  if (p === '/api/auth/logout' && post) {
    S.auth.authenticated = false;
    S.auth.reason = 'LOGGED_OUT';
    return send(res, 200, { success: true });
  }
  if (p === '/api/auth/setup' && post) {
    if (S.auth.remote) return send(res, 403, { success: false, error: 'Forbidden: initial account setup is strictly local-only.' });
    if (!S.auth.setupRequired) return send(res, 403, { success: false, error: 'Initial setup already completed. Use the host CLI (--setup-user) to manage accounts.' });
    const username = String(body.username || '').trim();
    const password = typeof body.password === 'string' ? body.password : '';
    if (username.length < 3) return send(res, 400, { success: false, error: 'Username must be at least 3 characters.' });
    if (password.length < 6) return send(res, 400, { success: false, error: 'Password must be at least 6 characters.' });
    S.auth.users.set(username.toLowerCase(), password);
    S.auth.setupRequired = false;
    logLive(S, null, 'AUTH_USER_CREATED', `Operator account '${username}' created.`, 'info', 'SYSTEM');
    return send(res, 201, { success: true, message: 'Operator account created.', user: { id: 1, username, role: 'RIDER_OPERATOR' } });
  }

  // companion phone (pairing token auth, never gated by operator login) -----
  if (p === '/api/mobile-location/session' && get) {
    const tok = req.headers['x-pairing-token'] || q.get('token');
    if (tok !== S.pairingToken) return send(res, 401, { valid: false, error: 'Invalid or missing pairing token.' });
    return send(res, 200, { ...mobilePayload(S, false), valid: true });
  }
  if (p === '/api/mobile-location' && post) {
    const tok = req.headers['x-pairing-token'] || body.pairing_token || body.token;
    if (tok !== S.pairingToken) return send(res, 401, { success: false, error: 'Unauthorized: invalid or missing pairing token.' });
    const lat = Number(body.latitude ?? body.lat);
    const lon = Number(body.longitude ?? body.lon ?? body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return send(res, 400, { success: false, error: 'Latitude and longitude must be numeric.' });
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return send(res, 400, { success: false, error: 'Latitude/longitude out of range.' });
    const acc = Number(body.accuracy_m ?? body.accuracy);
    if (!Number.isFinite(acc) || acc <= 0) return send(res, 400, { success: false, error: 'Accuracy must be a positive number in metres.' });
    const now = Date.now();
    S.mobile = { mode: 'fixed', sharing: true, lat, lon, accuracy: r2(acc), receivedMs: now, gpsMs: now - 500 };
    return send(res, 200, {
      success: true,
      device_id: DEVICE,
      vehicle_id: VEHICLE,
      latitude: lat,
      longitude: lon,
      accuracy_m: r2(acc),
      location_source: 'MOBILE_GPS',
      gps_timestamp: fmt(now - 500),
      received_at: fmt(now),
      sharing_active: true,
      is_accurate: acc <= GPS_MAX_ACC,
      max_accuracy_meters: GPS_MAX_ACC,
    });
  }
  if (p === '/api/mobile-location/stop' && post) {
    const tok = req.headers['x-pairing-token'] || body.pairing_token || body.token;
    if (tok !== S.pairingToken) return send(res, 401, { success: false, error: 'Unauthorized: invalid or missing pairing token.' });
    const cur = mobilePayload(S, false);
    S.mobile = { ...S.mobile, mode: 'fixed', sharing: false, receivedMs: parseTs(cur.received_at) || Date.now(), gpsMs: parseTs(cur.gps_timestamp) || Date.now(), lat: cur.latitude ?? S.mobile.lat, lon: cur.longitude ?? S.mobile.lon, accuracy: cur.accuracy_m ?? S.mobile.accuracy };
    return send(res, 200, { success: true, device_id: DEVICE, vehicle_id: VEHICLE, sharing_active: false });
  }

  // shared incidents (token auth, no operator login) -----------------------
  if ((m = /^\/api\/shared-incidents\/([^/]+)$/.exec(p)) && get) {
    const token = decodeURIComponent(m[1]);
    const r = resolveToken(ctx, token);
    if (r.err) return send(res, r.code, { success: false, error: r.err });
    return send(res, 200, { success: true, incident: sharedIncidentPayload(S, r.acc, token, r.expiresMs) });
  }
  if ((m = /^\/api\/shared-incidents\/([^/]+)\/hospitals$/.exec(p)) && get) {
    const r = resolveToken(ctx, decodeURIComponent(m[1]));
    if (r.err) return send(res, r.code, { success: false, error: r.err });
    const refresh = ['1', 'true', 'yes'].includes((q.get('refresh') || '').toLowerCase());
    if (validCoords(r.acc) && (refresh || !S.hospitalCache.has(`${Number(r.acc.latitude).toFixed(5)},${Number(r.acc.longitude).toFixed(5)}`))) await sleep(500);
    return send(res, 200, hospitalsForAccident(S, r.acc, refresh));
  }
  if ((m = /^\/api\/shared-incidents\/([^/]+)\/images\/(\d+)$/.exec(p)) && get) {
    const r = resolveToken(ctx, decodeURIComponent(m[1]));
    if (r.err) return send(res, r.code, { success: false, error: r.err });
    const img = S.imgs.find((i) => i.id === Number(m[2]) && i.accident_id === r.acc.id);
    if (!img) return send(res, 404, { success: false, error: 'Image not found for this shared incident.' });
    return sendImage(res, ctx, img.filename);
  }

  // operator gate (login/setup scenarios) ------------------------------------
  if (S.auth.requireAuth && !S.auth.authenticated) {
    return send(res, 401, { success: false, error: 'Authentication required.', reason: S.auth.reason === 'LOGGED_OUT' ? 'LOGGED_OUT' : 'NO_SESSION' });
  }

  // read endpoints --------------------------------------------------------
  if (p === '/api/stats' && get) return send(res, 200, statsPayload(S));
  if (p === '/api/accidents' && get) return send(res, 200, { accidents: [...S.acc].sort((a, b) => b.id - a.id).map((a) => listShape(S, a)) });
  if ((m = /^\/api\/accidents\/(\d+)$/.exec(p)) && get) {
    const a = S.acc.find((x) => x.id === Number(m[1]));
    if (!a) return send(res, 404, { error: `Accident #${m[1]} not found` });
    return send(res, 200, { accident: detailShape(S, a) });
  }
  if (p === '/api/images' && get) {
    const items = [...S.imgs].sort((a, b) => b.id - a.id).map((i) => {
      const a = S.acc.find((x) => x.id === i.accident_id);
      return { id: i.id, accident_id: i.accident_id, incident_id: a?.incident_id ?? null, is_simulated: Boolean(a?.is_simulated), filename: i.filename, timestamp: i.timestamp, location_name: a?.location_name ?? null, url: `/images/${i.filename}` };
    });
    return send(res, 200, { images: items });
  }
  if (p === '/api/logs' && get) {
    const limitRaw = parseInt(q.get('limit') || '100', 10);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 100;
    const type = q.get('type');
    const aid = q.get('accident_id') ? parseInt(q.get('accident_id'), 10) : null;
    let logs = S.logs;
    if (type) logs = logs.filter((l) => l.event_type === type);
    if (aid) logs = logs.filter((l) => l.accident_id === aid);
    return send(res, 200, { logs: [...logs].sort((a, b) => b.id - a.id).slice(0, limit) });
  }
  if (p === '/api/device/status' && get) return send(res, 200, devicePayload(S));

  // hospitals ---------------------------------------------------------------
  if (p === '/api/hospitals' && get) {
    const lat = Number.isFinite(Number(q.get('lat'))) && q.get('lat') ? Number(q.get('lat')) : Number(DEMO_LAT);
    const lon = Number.isFinite(Number(q.get('lon'))) && q.get('lon') ? Number(q.get('lon')) : Number(DEMO_LON);
    const refresh = ['1', 'true', 'yes'].includes((q.get('refresh') || '').toLowerCase());
    if (refresh || !S.hospitalCache.has(`${lat.toFixed(5)},${lon.toFixed(5)}`)) await sleep(500);
    return send(res, 200, hospitalsPayload(S, lat, lon, { refresh }));
  }
  if ((m = /^\/api\/accidents\/(\d+)\/hospitals$/.exec(p)) && get) {
    const a = S.acc.find((x) => x.id === Number(m[1]));
    if (!a) return send(res, 404, { error: `Accident #${m[1]} not found` });
    const refresh = ['1', 'true', 'yes'].includes((q.get('refresh') || '').toLowerCase());
    if (validCoords(a) && (refresh || !S.hospitalCache.has(`${Number(a.latitude).toFixed(5)},${Number(a.longitude).toFixed(5)}`))) await sleep(500);
    const payload = hospitalsForAccident(S, a, refresh);
    const lastHosp = [...S.logs].reverse().find((l) => l.accident_id === a.id && l.event_type === 'HOSPITAL_LOOKUP_SUCCESS');
    if (payload.available && (refresh || !lastHosp || Date.now() - parseTs(lastHosp.timestamp) > 60000)) {
      logLive(S, a.id, 'HOSPITAL_LOOKUP_SUCCESS', `Identified ${payload.hospitals.length} nearby hospital(s) within 10 km via mock Overpass (HTTP 200)${a.incident_id ? ` for ${a.incident_id}` : ''}.`, 'info', 'SYSTEM');
    }
    return send(res, 200, payload);
  }

  // location companion admin --------------------------------------------------
  if (p === '/api/location/status' && get) return send(res, 200, mobilePayload(S, true));
  if (p === '/api/location/rotate-token' && post) {
    S.pairingToken = `mock-${crypto.randomBytes(18).toString('base64url')}`;
    const cur = mobilePayload(S, false);
    S.mobile = { ...S.mobile, mode: 'fixed', sharing: false, receivedMs: parseTs(cur.received_at) || Date.now(), gpsMs: parseTs(cur.gps_timestamp) || Date.now(), lat: cur.latitude ?? S.mobile.lat, lon: cur.longitude ?? S.mobile.lon, accuracy: cur.accuracy_m ?? S.mobile.accuracy };
    logLive(S, null, 'PAIRING_TOKEN_ROTATED', `Operator rotated mobile GPS pairing token for ${DEVICE}.`, 'info', 'OPERATOR_MANUAL');
    return send(res, 200, { success: true, mobile_location: mobilePayload(S, true) });
  }
  if (p === '/api/location/public-url' && post) {
    const raw = String(body.public_base_url ?? '').trim();
    if (!raw) {
      S.publicBaseUrl = '';
      logLive(S, null, 'PUBLIC_URL_CLEARED', 'Operator cleared configured public HTTPS tunnel URL.', 'info', 'OPERATOR_MANUAL');
      return send(res, 200, { success: true, public_base_url: '', configured: false, reachability: { reachable: false, status_code: null, error: null }, mobile_location: mobilePayload(S, true) });
    }
    if (/\s/.test(raw)) return send(res, 400, { success: false, error: 'Public base URL must not contain whitespace.' });
    let u;
    try { u = new URL(raw); } catch { return send(res, 400, { success: false, error: 'Invalid URL syntax.' }); }
    if (u.protocol !== 'https:') return send(res, 400, { success: false, error: 'Public base URL must use HTTPS (https://...).' });
    if (['localhost', '127.0.0.1', '::1'].includes(u.hostname) || u.hostname.endsWith('.localhost')) return send(res, 400, { success: false, error: 'Public base URL cannot point to a local hostname.' });
    if ((u.pathname && u.pathname !== '/') || u.search || u.hash) return send(res, 400, { success: false, error: 'Enter only the base HTTPS origin (e.g. https://xxxx.trycloudflare.com) without paths or query strings.' });
    S.publicBaseUrl = u.origin;
    logLive(S, null, 'PUBLIC_URL_UPDATED', `Operator configured trusted public HTTPS tunnel URL (${S.publicBaseUrl}).`, 'info', 'OPERATOR_MANUAL');
    return send(res, 200, { success: true, public_base_url: S.publicBaseUrl, configured: true, reachability: { reachable: true, status_code: 200, error: null }, mobile_location: mobilePayload(S, true) });
  }
  if (p === '/api/location/public-url/check' && get) {
    if (!S.publicBaseUrl) return send(res, 200, { configured: false, public_base_url: '', reachable: false, status_code: null, error: 'Public HTTPS URL is not configured.' });
    return send(res, 200, { configured: true, public_base_url: S.publicBaseUrl, reachable: true, status_code: 200, error: null });
  }

  // mutations -----------------------------------------------------------------
  if ((m = /^\/api\/accidents\/(\d+)\/(cancel|send-sos|verify-sms|acknowledge|assistance-arranged|resolve|share-link|revoke-share-tokens|silence-buzzer)$/.exec(p)) && post) {
    const id = Number(m[1]);
    const action = m[2];
    const a = S.acc.find((x) => x.id === id);
    const notFoundBody = ['acknowledge', 'assistance-arranged', 'resolve'].includes(action)
      ? { error: `Accident #${id} not found` }
      : { success: false, error: action === 'verify-sms' ? 'Accident not found' : `Accident #${id} not found` };
    if (!a) return send(res, 404, notFoundBody);
    const now = Date.now();
    const nowStr = fmt(now);
    const notes = body.notes != null && String(body.notes).trim() ? String(body.notes).trim() : null;

    if (action === 'cancel') {
      if (a.sms_status !== 'PENDING') return send(res, 409, { success: false, error: `Cannot cancel alert: current SMS status is ${a.sms_status}.`, sms_status: a.sms_status });
      const reason = String(body.reason || '').trim() || 'Rider or operator confirmed safe within cancellation window.';
      a.sms_status = 'CANCELLED';
      a.status = 'CANCELLED';
      a.call_status = 'CANCELLED';
      a.response_status = 'FALSE_ALARM_CANCELLED';
      a.cancelled_at = nowStr;
      if (a.buzzer_status === 'ACTIVATED') a.buzzer_status = 'LOCAL_PULSE_COMPLETED';
      logLive(S, a.id, 'ALERT_CANCELLED', `False alarm cancelled for ${a.incident_id}: ${reason} (Captured images and telemetry preserved; automatic emergency call cancelled).`, 'info', 'OPERATOR_MANUAL');
      return send(res, 200, { success: true, message: 'Emergency alert cancelled; evidence preserved.', accident: withImages(S, a) });
    }
    if (action === 'send-sos') {
      if (a.sms_status !== 'PENDING') return send(res, 409, { success: false, error: `Immediate SOS unavailable: current SMS status is ${a.sms_status}.`, sms_status: a.sms_status });
      if (!dispatchSms(ctx, a, 'MANUAL_IMMEDIATE_SOS')) return send(res, 409, { success: false, error: 'Alert was already handled or cancelled.' });
      return send(res, 200, { success: true, message: 'SOS SMS dispatch initiated.', accident: withImages(S, a) });
    }
    if (action === 'verify-sms') {
      let err = null;
      if (!a.sms_sid) err = 'No Twilio SID recorded for this accident';
      else if (a.sms_status === 'SUBMITTED') {
        a.sms_status = 'DELIVERED';
        a.twilio_raw_status = 'delivered';
        logLive(S, a.id, 'SMS_DELIVERED', `Twilio confirmed SMS delivery for SID ${a.sms_sid} (status: delivered).`, 'success', 'AUTOMATIC_TWILIO');
      }
      return send(res, 200, { success: err === null, error: err, accident: serializeAccident(S, a) });
    }
    if (action === 'acknowledge') {
      a.response_status = 'ACKNOWLEDGED';
      a.acknowledged_at = a.acknowledged_at || nowStr;
      if (notes) a.operator_notes = notes;
      logLive(S, a.id, 'OPERATOR_ACKNOWLEDGED', `Operator manually acknowledged ${a.incident_id}${notes ? `: ${notes}` : '.'}`, 'info', 'OPERATOR_MANUAL');
      return send(res, 200, { success: true, message: 'Incident acknowledged by operator', accident: withImages(S, a) });
    }
    if (action === 'assistance-arranged') {
      a.response_status = 'ASSISTANCE_ARRANGED';
      a.acknowledged_at = a.acknowledged_at || nowStr;
      a.assistance_arranged_at = nowStr;
      if (notes) a.operator_notes = notes;
      logLive(S, a.id, 'ASSISTANCE_ARRANGED', `Operator manually recorded that assistance was arranged for ${a.incident_id}${notes ? `: ${notes}` : '.'}`, 'warning', 'OPERATOR_MANUAL');
      return send(res, 200, { success: true, message: 'Assistance arranged recorded', accident: withImages(S, a) });
    }
    if (action === 'resolve') {
      a.status = 'RESOLVED';
      a.response_status = 'RESOLVED';
      a.resolved_at = nowStr;
      a.acknowledged_at = a.acknowledged_at || nowStr;
      if (notes) a.operator_notes = notes;
      if (a.buzzer_status === 'ACTIVATED') a.buzzer_status = 'LOCAL_PULSE_COMPLETED';
      logLive(S, a.id, 'ACCIDENT_RESOLVED', `Operator manually marked ${a.incident_id} as resolved${notes ? `: ${notes}` : '.'}`, 'success', 'OPERATOR_MANUAL');
      return send(res, 200, { success: true, message: 'Accident marked resolved', accident: withImages(S, a) });
    }
    if (action === 'share-link') {
      if (a.status === 'CANCELLED') return send(res, 409, { success: false, error: 'Cannot generate a shared incident link for a cancelled alert.' });
      let hours = null;
      if (body.expiry_hours != null) {
        const n = parseInt(body.expiry_hours, 10);
        if (!Number.isFinite(n)) return send(res, 400, { success: false, error: 'expiry_hours must be an integer between 1 and 168.' });
        hours = Math.max(1, Math.min(168, n));
      }
      const { token, expires } = mintToken(ctx, a, hours, 'OPERATOR_MANUAL');
      logLive(S, a.id, 'INCIDENT_SHARE_CREATED', `Operator generated a scoped read-only incident link for ${a.incident_id} (expires ${expires}).`, 'info', 'OPERATOR_MANUAL');
      const sharePath = `/i/${token}`;
      return send(res, 201, {
        success: true,
        accident_id: a.id,
        incident_id: a.incident_id,
        share_path: sharePath,
        share_url: S.publicBaseUrl ? `${S.publicBaseUrl}${sharePath}` : '',
        public_base_url: S.publicBaseUrl,
        public_base_url_configured: Boolean(S.publicBaseUrl),
        expires_at: expires,
        location_source: a.location_source,
      });
    }
    if (action === 'revoke-share-tokens') {
      let n = 0;
      for (const rec of S.tokens.values()) if (rec.accident_id === a.id && !rec.revoked) { rec.revoked = true; n++; }
      logLive(S, a.id, 'INCIDENT_SHARE_REVOKED', `Operator revoked ${n} shared incident link(s) for ${a.incident_id}.`, 'warning', 'OPERATOR_MANUAL');
      return send(res, 200, { success: true, revoked_count: n });
    }
    if (action === 'silence-buzzer') {
      return send(res, 200, { success: false, supported: false, message: 'Remote buzzer mute is not supported. Buzzer on ESP32 GPIO 12 auto-stops locally after a 1.5s pulse.' });
    }
  }

  if (p === '/api/simulate-accident' && post) {
    if (body.confirm_real_sms) {
      return send(res, 403, { success: false, error: 'Real SMS during simulation is disabled on the server (set ENABLE_SIMULATION_SMS=true to allow).' });
    }
    const a = createLiveIncident(ctx, { kind: 'simulated', t0: Date.now(), loc: 0, g: 3.35, status: 'ACTIVE', response: 'UNACKNOWLEDGED' });
    return send(res, 200, {
      success: true,
      message: 'Simulated 5-image accident recorded cleanly.',
      accident_id: a.id,
      incident_id: a.incident_id,
      is_simulated: true,
      sms_status: a.sms_status,
      cancel_deadline: a.cancel_deadline,
      statuses: [200, 200, 200, 200, 200],
    });
  }

  if (p === '/api/test/incident-share-link' && post) {
    if (!body.confirm_test_link) return send(res, 400, { success: false, error: 'Explicit confirm_test_link=true is required.' });
    let a;
    if (body.accident_id != null) {
      a = S.acc.find((x) => x.id === Number(body.accident_id));
      if (!a) return send(res, 404, { success: false, error: `Accident #${body.accident_id} not found` });
      if (a.status === 'CANCELLED') return send(res, 409, { success: false, error: 'Cannot generate share link for a cancelled incident.' });
    } else {
      a = createLiveIncident(ctx, { t0: Date.now(), loc: 0, g: 3.6, sms: 'SKIPPED_TEST_MODE', call: 'SKIPPED_TEST_MODE', status: 'ACTIVE', response: 'UNACKNOWLEDGED' });
      a.trigger_reason = 'ISOLATED_SHARE_LINK_TEST';
      a.sensor_data_source = 'SHARE_LINK_TEST';
      a.sms_error = 'Credit-free incident link test (SMS skipped).';
      a.call_error = 'Skipped - Test Mode (credit-free incident link test suppressed SIM calling).';
    }
    const { token, expires } = mintToken(ctx, a, null, 'CREDIT_FREE_TEST');
    const sharePath = `/i/${token}`;
    const shareUrl = S.publicBaseUrl ? `${S.publicBaseUrl}${sharePath}` : '';
    const lat = validCoords(a) ? a.latitude : '';
    const lon = validCoords(a) ? a.longitude : '';
    const smsPreview = [
      'GuardianPi SOS: Possible accident detected.',
      `Vehicle: ${a.vehicle_id}`,
      `Impact: ${a.accel_g != null ? Number(a.accel_g).toFixed(2) + ' g' : 'N/A'}`,
      lat ? `Location: https://maps.google.com/?q=${lat},${lon}` : 'Location: Unavailable (No GPS fix)',
      ...(shareUrl ? [`Incident: ${shareUrl}`] : []),
      'Please contact the rider immediately.',
    ].join('\n');
    const total = smsPreview.length + 38;
    return send(res, 201, {
      success: true,
      accident_id: a.id,
      incident_id: a.incident_id,
      share_path: sharePath,
      share_url: shareUrl,
      public_base_url: S.publicBaseUrl,
      expires_at: expires,
      sms_preview: smsPreview,
      sms_metrics: { body_length: smsPreview.length, trial_total_length: total, estimated_segments: total <= 160 ? 1 : Math.ceil(total / 153), is_gsm7: true },
      notice: 'No real SMS was sent and no SIM call was triggered.',
    });
  }

  console.warn(`[mock-api] route not implemented: ${method} ${p}`);
  return send(res, 404, { success: false, error: `Mock API: route not implemented (${method} ${p}).` });
}

// ---------------------------------------------------------------- plugin
export default function mockApi() {
  return {
    name: 'guardianpi-mock-api',
    apply: 'serve',
    configureServer(server) {
      const imagesDir = path.resolve(server.config.root, '..', 'images');
      let files = [];
      try {
        files = fs.readdirSync(imagesDir).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort();
      } catch {
        files = [];
      }
      const ctx = { S: null, imagesDir, imagePool: files, imageSet: new Set(files) };
      buildScenario(ctx, 'active');
      console.log(`[mock-api] enabled. Scenario "active". ${files.length ? `${files.length} real image(s) from ${imagesDir}` : 'no images found - using SVG placeholders'}. No Twilio / DB / Flask access.`);

      // Registered directly (not via returned hook) so it runs before Vite's SPA fallback.
      server.middlewares.use(async (req, res, next) => {
        let url;
        try {
          url = new URL(req.url, 'http://mock.local');
        } catch {
          return next();
        }
        const p = url.pathname;
        try {
          // scenario control (no delay) ------------------------------------------------
          if (p === '/__mock/scenarios') {
            return send(res, 200, { current: ctx.S.name, scenarios: Object.entries(SCENARIOS).map(([name, description]) => ({ name, description })) });
          }
          if (p === '/__mock/scenario') {
            const name = url.searchParams.get('name');
            if (name) {
              if (!Object.prototype.hasOwnProperty.call(SCENARIOS, name)) {
                return send(res, 400, { success: false, error: `Unknown scenario "${name}".`, scenarios: Object.keys(SCENARIOS) });
              }
              buildScenario(ctx, name);
              console.log(`[mock-api] scenario -> ${name}`);
            }
            return send(res, 200, { success: true, scenario: ctx.S.name, description: SCENARIOS[ctx.S.name], built_at: fmt(ctx.S.builtAt), incidents: ctx.S.acc.length, scenarios: Object.keys(SCENARIOS) });
          }
          if (p.startsWith('/__mock')) return send(res, 404, { success: false, error: 'Unknown mock control route.' });

          // images ---------------------------------------------------------------------
          if (p.startsWith('/images/') && (req.method === 'GET' || req.method === 'HEAD')) {
            return sendImage(res, ctx, decodeURIComponent(p.slice('/images/'.length)));
          }

          // api ------------------------------------------------------------------------
          if (p.startsWith('/api/')) {
            const body = await readBody(req);
            await sleep(Math.round(rnd(150, 400)));
            if (ctx.S.offline && p !== '/api/auth/session') {
              return send(res, 503, { success: false, error: 'Backend unreachable (mock "offline" scenario).', reason: 'MOCK_OFFLINE' });
            }
            if (req.method === 'OPTIONS') {
              res.statusCode = 204;
              return res.end();
            }
            return await route(ctx, req, res, url, body);
          }
        } catch (err) {
          console.warn('[mock-api] handler error:', err?.stack || err);
          if (!res.headersSent) return send(res, 500, { success: false, error: `Mock API internal error: ${err?.message || err}` });
          return res.end();
        }
        return next();
      });
    },
  };
}
