// Pure helpers for the Emergency Response workspace: queue filtering and sorting,
// wording for raw sensor enums, and clock formatting. No React in here.
import { getIncidentOrigin, parseServerTimestamp } from '../../utils/formatters';
import { clockTime, incidentState, isDemo, messageState, callState, placeName, priority, shortDate } from '../../utils/labels';

export const FRAME_TARGET = 5;

/* ---------------------------------------------------------------- queue */

export const FILTERS = [
  { id: 'active', label: 'Active' },
  { id: 'all', label: 'All incidents' },
  { id: 'attention', label: 'Needs attention' },
  { id: 'seen', label: 'Seen' },
  { id: 'help', label: 'Help arranged' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'cancelled', label: 'False alarm' }
];

export const SORTS = [
  { id: 'attention', label: 'Attention first' },
  { id: 'newest', label: 'Newest first' },
  { id: 'impact', label: 'Highest impact' }
];

export function matchesFilter(acc, filter) {
  const key = incidentState(acc).key;
  switch (filter) {
    case 'active': return acc.status === 'ACTIVE';
    case 'attention': return key === 'new' || key === 'deciding';
    case 'seen': return key === 'seen';
    case 'help': return key === 'help';
    case 'resolved': return key === 'resolved';
    case 'cancelled': return key === 'cancelled';
    default: return true;
  }
}

export function filterCounts(accidents) {
  const out = {};
  FILTERS.forEach((f) => { out[f.id] = accidents.filter((a) => matchesFilter(a, f.id)).length; });
  return out;
}

function ms(ts) {
  const d = parseServerTimestamp(ts);
  return d ? d.getTime() : 0;
}

const newest = (a, b) => ms(b.timestamp) - ms(a.timestamp) || b.id - a.id;

export function sortIncidents(list, sort) {
  const copy = [...list];
  if (sort === 'newest') return copy.sort(newest);
  if (sort === 'impact') {
    return copy.sort((a, b) => {
      const ga = a.accel_g == null ? -1 : Number(a.accel_g);
      const gb = b.accel_g == null ? -1 : Number(b.accel_g);
      return gb - ga || newest(a, b);
    });
  }
  return copy.sort((a, b) => priority(a) - priority(b) || newest(a, b));
}

export function searchHaystack(acc) {
  const state = incidentState(acc);
  return [
    acc.incident_id, `#${acc.id}`, placeName(acc), acc.location_name, acc.vehicle_id, acc.device_id,
    state.label, isDemo(acc) ? 'demo simulation' : 'hardware', messageState(acc).label, callState(acc).label, shortDate(acc.timestamp)
  ].filter(Boolean).join(' ').toLowerCase();
}

/** Highest-priority active incident: the default selection when the user has not picked one. */
export function pickDefault(accidents) {
  const active = accidents.filter((a) => a.status === 'ACTIVE');
  if (!active.length) return null;
  return sortIncidents(active, 'attention')[0];
}

/* ---------------------------------------------------------------- wording */

export function sourceInfo(acc) {
  const origin = getIncidentOrigin(acc);
  if (origin === 'SIMULATED') return { key: 'sim', label: 'Simulation', short: 'Demo' };
  if (origin === 'LEGACY') return { key: 'legacy', label: 'Legacy upload (no sensor readings)', short: 'Legacy' };
  return { key: 'hw', label: 'Motorcycle unit (hardware sensor)', short: 'Hardware' };
}

const TRIGGERS = {
  MPU6050_IMPACT_THRESHOLD: 'Impact threshold exceeded (MPU6050)',
  SIMULATED_CRASH_DEMO: 'Simulated crash (demo)',
  LEGACY_IMAGE_UPLOAD: 'Image upload without sensor data',
  CALL_WORKFLOW_TEST: 'Call workflow test'
};

export function triggerLabel(reason) {
  if (!reason) return null;
  if (TRIGGERS[reason]) return TRIGGERS[reason];
  const words = String(reason).replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function num(value, digits = 1) {
  if (value == null || value === '' || Number.isNaN(Number(value))) return null;
  return Number(value).toFixed(digits);
}

/* ---------------------------------------------------------------- clocks */

export function clockSeconds(ts) {
  const d = parseServerTimestamp(ts);
  if (!d) return '';
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function dayLabel(ts) {
  const d = parseServerTimestamp(ts);
  if (!d) return '';
  return shortDate(ts);
}

export function fullStamp(ts) {
  if (!parseServerTimestamp(ts)) return ts || '';
  return `${shortDate(ts)}, ${clockSeconds(ts)}`;
}

/** Time since detection as T+mm:ss, from real recorded timestamps only. */
export function elapsedFrom(fromTs, toTs) {
  const a = parseServerTimestamp(fromTs);
  const b = parseServerTimestamp(toTs);
  if (!a || !b) return null;
  const s = Math.round((b.getTime() - a.getTime()) / 1000);
  if (s < 0) return null;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `T+${h}:${pad(m)}:${pad(sec)}` : `T+${pad(m)}:${pad(sec)}`;
}

export function shortClock(ts) {
  return clockTime(ts);
}

/* ---------------------------------------------------------------- lifecycle */

export function sigOf(acc) {
  return acc ? `${acc.status}|${acc.response_status}|${acc.sms_status}` : '';
}

export function severityBadgeMeta(acc) {
  const level = String(acc?.severity_level || 'UNASSESSED').toUpperCase();
  if (level === 'HIGH') return { key: 'high', tone: 'bad', label: 'High severity' };
  if (level === 'MEDIUM') return { key: 'medium', tone: 'warn', label: 'Medium severity' };
  if (level === 'PENDING') return { key: 'pending', tone: 'info', label: 'Analyzing photos' };
  if (level === 'FAILED_FALLBACK') return { key: 'fallback', tone: 'bad', label: 'High (fail-safe)' };
  return { key: 'unassessed', tone: '', label: 'Unassessed' };
}

/** What the operator can do now. Mirrors the server's lifecycle; nothing here is automatic. */
export function actionPlan(acc) {
  if (!acc) return { mode: 'none' };
  if (acc.status !== 'ACTIVE') return { mode: 'closed' };
  if (acc.sms_status === 'PENDING') return { mode: 'window' };
  const r = acc.response_status;
  if (r === 'UNACKNOWLEDGED') return { mode: 'work', primary: 'acknowledge', secondary: ['assist', 'resolve'] };
  if (r === 'ACKNOWLEDGED') return { mode: 'work', primary: 'assist', secondary: ['resolve'] };
  return { mode: 'work', primary: 'resolve', secondary: [] };
}
