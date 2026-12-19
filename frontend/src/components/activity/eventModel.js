// Event model for the System Activity screen: category mapping, severity mapping, masking and grouping.
//
// CATEGORY MAPPING TABLE
// The backend stores an `event_type` string and a `source` per event (server.py `_log_event`). It has no
// category field, so categories are derived here. Rules run top to bottom; the first match wins.
//   exact names   ACCIDENT_DETECTED, ACCIDENT_REGISTERED, SMS_COUNTDOWN_STARTED, CANCEL_WINDOW_EXPIRED -> Accident detection
//                 ALERT_CANCELLED, SOS_IMMEDIATE_TRIGGERED, ACCIDENT_RESOLVED, ASSISTANCE_ARRANGED     -> Incident response
//                 SERVER_ERROR                                                                         -> System warnings and errors
//   prefixes      AUTH_ -> Authentication              PAIRING_, PUBLIC_URL_, GATEWAY, TUNNEL -> Gateway connectivity
//                 LOCATION_, GPS_, MOBILE_LOCATION -> GPS synchronization      IMAGE_, EVIDENCE_ -> Evidence capture
//                 SMS_ -> Emergency SMS                CALL_ (includes dynamic CALL_<status> names) -> SIM calling
//                 OPERATOR_, HOSPITAL_LOOKUP_, INCIDENT_SHARE_, SHARE_LINK -> Incident response
//                 BUZZER_, DEVICE_, HEARTBEAT, ESP32, CAMERA_, MPU -> Hardware      ACCIDENT_ -> Accident detection
//   fallbacks     event_type containing ERROR, or any other event whose status is warning, error or danger
//                 -> System warnings and errors. Everything else is "Other".
// Known gaps: the backend does not log GPS "sync" or gateway up/down events as such. GPS synchronization only
// holds the location snapshot events written when a crash is recorded; Gateway connectivity only holds
// pairing and public URL configuration changes.
import { maskSensitiveText, parseServerTimestamp } from '../../utils/formatters';
import { eventLabel } from '../../utils/labels';

export const CATEGORIES = [
  { id: 'hardware', label: 'Hardware' },
  { id: 'detection', label: 'Accident detection' },
  { id: 'gps', label: 'GPS synchronization' },
  { id: 'evidence', label: 'Evidence capture' },
  { id: 'sms', label: 'Emergency SMS' },
  { id: 'call', label: 'SIM calling' },
  { id: 'response', label: 'Incident response' },
  { id: 'auth', label: 'Authentication' },
  { id: 'gateway', label: 'Gateway connectivity' },
  { id: 'system', label: 'System warnings and errors' },
  { id: 'other', label: 'Other' }
];
export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label]));

export const SEVERITIES = [
  { id: 'info', label: 'Info' },
  { id: 'success', label: 'Success' },
  { id: 'warning', label: 'Warning' },
  { id: 'error', label: 'Error' }
];
export const SEVERITY_LABEL = Object.fromEntries(SEVERITIES.map((s) => [s.id, s.label]));

const EXACT = {
  ACCIDENT_DETECTED: 'detection',
  ACCIDENT_REGISTERED: 'detection',
  SMS_COUNTDOWN_STARTED: 'detection',
  CANCEL_WINDOW_EXPIRED: 'detection',
  ALERT_CANCELLED: 'response',
  SOS_IMMEDIATE_TRIGGERED: 'response',
  ACCIDENT_RESOLVED: 'response',
  ASSISTANCE_ARRANGED: 'response',
  SERVER_ERROR: 'system'
};
const PREFIX = [
  ['AUTH_', 'auth'],
  ['PAIRING_', 'gateway'],
  ['PUBLIC_URL_', 'gateway'],
  ['GATEWAY', 'gateway'],
  ['TUNNEL', 'gateway'],
  ['LOCATION_', 'gps'],
  ['GPS_', 'gps'],
  ['MOBILE_LOCATION', 'gps'],
  ['IMAGE_', 'evidence'],
  ['EVIDENCE_', 'evidence'],
  ['SMS_', 'sms'],
  ['CALL_', 'call'],
  ['OPERATOR_', 'response'],
  ['HOSPITAL_LOOKUP_', 'response'],
  ['INCIDENT_SHARE_', 'response'],
  ['SHARE_LINK', 'response'],
  ['BUZZER_', 'hardware'],
  ['DEVICE_', 'hardware'],
  ['HEARTBEAT', 'hardware'],
  ['ESP32', 'hardware'],
  ['CAMERA_', 'hardware'],
  ['MPU', 'hardware'],
  ['ACCIDENT_', 'detection']
];

export function severityOf(log) {
  const s = String(log?.status || '').toLowerCase();
  if (s === 'error' || s === 'danger') return 'error';
  if (s === 'warning' || s === 'warn') return 'warning';
  if (s === 'success' || s === 'ok') return 'success';
  return 'info';
}

export function categoryOf(log) {
  const et = String(log?.event_type || '').toUpperCase();
  if (EXACT[et]) return EXACT[et];
  for (const [p, c] of PREFIX) if (et.startsWith(p)) return c;
  if (et.includes('ERROR')) return 'system';
  const sev = severityOf(log);
  if (sev === 'warning' || sev === 'error') return 'system';
  return 'other';
}

/** "CALL_CALL_BLOCKED" -> "Call blocked": lower-case, drop repeated words, capitalise. */
export function humanize(eventType) {
  const words = String(eventType || 'Event').toLowerCase().split('_').filter(Boolean);
  const out = words.filter((w, i) => w !== words[i - 1]);
  const s = out.join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const SOURCE_LABEL = {
  AUTOMATIC_SENSOR: 'Motorcycle unit',
  AUTOMATIC_TWILIO: 'Twilio',
  ANDROID_COMPANION: 'Android companion',
  OPERATOR_MANUAL: 'Operator',
  SIMULATION: 'Demo',
  SYSTEM: 'System',
  AUTH: 'Sign-in',
  CLI: 'Command line'
};
export function sourceLabel(src) {
  const key = String(src || 'SYSTEM').toUpperCase();
  return SOURCE_LABEL[key] || humanize(key);
}

/**
 * Everything shown from an event goes through here. The backend already masks phone numbers and SIDs;
 * this repeats that and also hides share and pairing tokens, which maskSensitiveText does not know about.
 */
export function safeText(text) {
  // The shared phone-number masker also matches long digit runs such as "2026-12-19 19:38:11".
  // Park timestamps while it runs so readable times survive and real phone numbers are still masked.
  const stamps = [];
  const parked = String(text ?? '').replace(/\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?/g, (m) => {
    stamps.push(m);
    return `\uE000${stamps.length - 1}\uE000`;
  });
  return maskSensitiveText(parked)
    .replace(/\uE000(\d+)\uE000/g, (_, i) => stamps[Number(i)])
    .replace(/(\/i\/|\/api\/shared-incidents\/)([A-Za-z0-9_-]{8,})/g, (_, p, t) => `${p}${t.slice(0, 4)}…${t.slice(-4)}`)
    .replace(/([?&]token=|pairing[-_ ]token[:=]\s*|X-Pairing-Token:?\s*)[A-Za-z0-9._~-]{6,}/gi, '$1••••••••');
}

const dayFmt = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

function dayLabel(d) {
  if (!d) return 'Unknown date';
  const now = new Date();
  const base = dayFmt.format(d);
  if (d.toDateString() === now.toDateString()) return `Today · ${base}`;
  const y = new Date(now.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) return `Yesterday · ${base}`;
  return base;
}

/** Decorate raw log rows once per poll. Rows keep their id as a stable key. */
export function buildEvents(logs, accidentsById) {
  const items = (logs || []).map((log) => {
    const d = parseServerTimestamp(log.timestamp);
    const acc = log.accident_id != null ? accidentsById.get(log.accident_id) : null;
    const title = eventLabel(log) || humanize(log.event_type);
    const text = safeText(log.description);
    const incidentLabel = log.accident_id != null ? (acc?.incident_id || `#${log.accident_id}`) : '';
    const severity = severityOf(log);
    const category = categoryOf(log);
    return {
      log,
      id: log.id,
      ms: d ? d.getTime() : null,
      dayKey: d ? d.toDateString() : 'unknown',
      day: dayLabel(d),
      title,
      text,
      incidentLabel,
      incidentKnown: Boolean(acc),
      incidentActive: acc?.status === 'ACTIVE',
      demo: String(log.source || '').toUpperCase() === 'SIMULATION' || Boolean(acc?.is_simulated),
      severity,
      critical: String(log.status || '').toLowerCase() === 'danger',
      category,
      source: sourceLabel(log.source),
      hay: `${title} ${text} ${log.event_type || ''} ${log.source || ''} ${incidentLabel} ${log.timestamp || ''} ${CATEGORY_LABEL[category]}`.toLowerCase()
    };
  });
  items.sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0) || (b.id ?? 0) - (a.id ?? 0));
  return items;
}

export function groupByDay(items) {
  const groups = [];
  for (const it of items) {
    const last = groups[groups.length - 1];
    if (last && last.key === it.dayKey) last.items.push(it);
    else groups.push({ key: it.dayKey, label: it.day, items: [it] });
  }
  return groups;
}

/** Value for <input type="datetime-local"> in local time. */
export function toLocalInput(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
}
