// Pure helpers shared by the Black Box page, the History table and the printable report.
// Nothing here invents data: a missing value stays null and is shown as "Not recorded".
import { getIncidentOrigin, maskSensitiveText, parseServerTimestamp } from '../../utils/formatters';
import { eventLabel } from '../../utils/labels';

/** Number or null (null, '', NaN and non-numeric strings all mean "not recorded"). */
export function num(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function fixed(v, digits = 1) {
  const n = num(v);
  return n == null ? null : n.toFixed(digits);
}

/** Newest first, by database id (the server's own order). */
export function newestFirst(list) {
  return [...(list || [])].sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
}

const TEST_SOURCES = new Set(['SHARE_LINK_TEST', 'CALL_WORKFLOW_TEST']);

/**
 * Where a record came from, in the words shown to people.
 * key: hardware | demo | test | legacy
 */
export function originOf(acc) {
  const src = String(acc?.sensor_data_source || '');
  if (acc?.is_simulated || getIncidentOrigin(acc) === 'SIMULATED') return { key: 'demo', label: 'Demo', long: 'Demo incident (simulated)', tone: 'demo' };
  if (TEST_SOURCES.has(src) || /_TEST$/.test(src) || /_TEST$/.test(String(acc?.trigger_reason || ''))) {
    return { key: 'test', label: 'Test', long: 'Test record (not a real crash)', tone: 'warn' };
  }
  if (getIncidentOrigin(acc) === 'LEGACY') return { key: 'legacy', label: 'Legacy', long: 'Legacy upload (before sensor logging)', tone: '' };
  return { key: 'hardware', label: 'Hardware', long: 'Motorcycle hardware', tone: 'info' };
}

function humanize(code) {
  return String(code)
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}

/** Fallback title for an event type that has no entry in labels.js. */
export function humanizeEvent(type) {
  if (!type) return 'Event';
  return humanize(type).replace(/\b(sms|sos|gps|sim|esp32|mpu6050)\b/gi, (m) => m.toUpperCase());
}

const TRIGGERS = {
  MPU6050_IMPACT_THRESHOLD: 'Impact threshold exceeded on the MPU6050 motion sensor',
  ACCEL_THRESHOLD_EXCEEDED: 'Acceleration threshold exceeded on the motion sensor',
  SIMULATED_CRASH_DEMO: 'Simulated crash started from the dashboard (demo)',
  LEGACY_UPLOAD_TRIGGER: 'Photos were uploaded before sensor logging existed',
  LEGACY_IMAGE_UPLOAD: 'Photos were uploaded before sensor logging existed',
  ISOLATED_SHARE_LINK_TEST: 'Test record created to try the secure link',
  ISOLATED_CALL_WORKFLOW_TEST: 'Test record created to try the call workflow'
};

const SOURCES = {
  HARDWARE: 'Motorcycle hardware (ESP32-CAM and MPU6050)',
  SIMULATION: 'Simulation, no real sensor was involved',
  LEGACY_UPLOAD: 'Legacy upload, no sensor readings attached',
  SHARE_LINK_TEST: 'Test record, no real sensor was involved',
  CALL_WORKFLOW_TEST: 'Test record, no real sensor was involved'
};

export function triggerText(acc) {
  const code = acc?.trigger_reason;
  if (!code) return 'Not recorded';
  return TRIGGERS[code] || humanize(code);
}

export function sensorSourceText(acc) {
  const code = acc?.sensor_data_source;
  if (!code) return 'Not recorded';
  return SOURCES[code] || humanize(code);
}

/** Frame slots: always at least five, never padded with anything that looks like a picture. */
export function frameSlots(images) {
  const list = images || [];
  const total = Math.max(5, list.length);
  return Array.from({ length: total }, (_, i) => ({ n: i + 1, image: list[i] || null }));
}

export function frameKey(image, i) {
  return image?.id != null ? `img-${image.id}` : image?.filename || `slot-${i}`;
}

export function evidenceCount(acc) {
  const fromList = Array.isArray(acc?.images) ? acc.images.length : null;
  if (fromList != null) return fromList;
  const n = num(acc?.images_count);
  return n == null ? 0 : n;
}

/**
 * Reference ranges for the gauges: the highest value recorded across every incident in the database.
 * This is only a comparison against the rider's own records. It is not a safety threshold.
 */
const REF_FIELDS = ['accel_g', 'gyro_dps', 'impact_delta_g'];

export function referenceRanges(accidents) {
  const out = {};
  REF_FIELDS.forEach((field) => {
    const points = [];
    let demo = 0;
    (accidents || []).forEach((a) => {
      const v = num(a[field]);
      if (v == null) return;
      points.push({ id: a.id, value: v, demo: originOf(a).key === 'demo' });
      if (originOf(a).key === 'demo') demo += 1;
    });
    out[field] = {
      n: points.length,
      max: points.length ? Math.max(...points.map((p) => p.value)) : null,
      demoCount: demo,
      points
    };
  });
  return out;
}

export function fullDateTime(ts) {
  const d = parseServerTimestamp(ts);
  if (!d) return ts || 'Not recorded';
  return `${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}`;
}

export function clock(ts, seconds = false) {
  const d = parseServerTimestamp(ts);
  if (!d) return '';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), hour12: false });
}

export function dateOnly(ts) {
  const d = parseServerTimestamp(ts);
  if (!d) return ts || '';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Trigger a browser download for a same-origin file. */
export function downloadFile(url, name) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name || '';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function frameFileName(acc, image, n) {
  const base = (acc?.incident_id || 'incident').replace(/[^A-Za-z0-9_-]/g, '');
  const ext = (image?.filename || '').match(/\.[A-Za-z0-9]+$/)?.[0] || '.jpg';
  return `${base}-frame-${n}${ext}`;
}

/**
 * Free text from the server (event descriptions, notes, errors) made safe to show or print:
 * phone numbers and SIDs masked, and any secure-link or pairing token removed even if one slipped in.
 */
export function safeText(text) {
  if (!text) return '';
  return maskSensitiveText(String(text))
    .replace(/\/i\/[A-Za-z0-9_-]{12,}/g, '/i/[link hidden]')
    .replace(/\b(token|pairing[_ -]?token|x-pairing-token)\s*[=:]\s*[A-Za-z0-9_\-.]{8,}/gi, '$1=[hidden]');
}

/**
 * Secondary line for a timeline entry. Known events already read clearly from their title, so the raw
 * server text is kept only for events without a title and for operator-written notes.
 */
export function eventDetail(log) {
  if (/SHARE/i.test(log?.event_type || '')) return '';
  if (eventLabel(log) && log?.source !== 'OPERATOR_MANUAL') return '';
  return safeText(log?.description);
}
