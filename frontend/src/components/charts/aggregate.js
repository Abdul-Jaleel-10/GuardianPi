// Pure aggregation helpers for the Overview charts. Everything is derived from the incident
// records passed in; nothing here invents data.
import { parseServerTimestamp } from '../../utils/formatters';

const DAY = 86400000;

/** Local calendar day key (server timestamps are naive local strings). */
export function localDayKey(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function startOfDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

function dayDiff(a, b) {
  return Math.round((startOfDay(a).getTime() - startOfDay(b).getTime()) / DAY);
}

const fmtDay = (d) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export const RANGES = [
  { id: '7', days: 7, label: '7 days', long: 'the last 7 days' },
  { id: '30', days: 30, label: '30 days', long: 'the last 30 days' },
  { id: '90', days: 90, label: '90 days', long: 'the last 90 days' },
  { id: 'all', days: null, label: 'All time', long: 'all recorded time' }
];

/** Rows with a parseable timestamp, newest first, restricted to the selected range. */
export function filterByRange(accidents, rangeId, todayKey) {
  const range = RANGES.find((r) => r.id === rangeId) || RANGES[1];
  const today = parseServerTimestamp(`${todayKey}T12:00:00`) || new Date();
  const startMs = range.days ? addDays(startOfDay(today), -(range.days - 1)).getTime() : -Infinity;
  const rows = [];
  accidents.forEach((a) => {
    const d = parseServerTimestamp(a.timestamp);
    if (!d) {
      if (!range.days) rows.push({ a, d: null, ms: 0 });
      return;
    }
    if (d.getTime() >= startMs) rows.push({ a, d, ms: d.getTime() });
  });
  rows.sort((x, y) => y.ms - x.ms || (y.a.id || 0) - (x.a.id || 0));
  return { range, today, rows };
}

/**
 * Buckets incidents by local day (or by 7-day block for long all-time ranges).
 * Returns { unit, buckets: [{ key, label, tickLabel, real, demo }] }.
 */
export function bucketByTime(rows, range, today) {
  const dated = rows.filter((r) => r.d);
  let spanDays = range.days;
  if (!spanDays) {
    const earliest = dated.reduce((m, r) => (r.ms < m ? r.ms : m), Infinity);
    spanDays = dated.length ? dayDiff(today, new Date(earliest)) + 1 : 7;
    spanDays = Math.max(7, spanDays);
  }
  const weekly = spanDays > 100;
  const count = weekly ? Math.ceil(spanDays / 7) : spanDays;
  const step = weekly ? 7 : 1;
  const buckets = [];
  for (let i = 0; i < count; i += 1) {
    const endOff = (count - 1 - i) * step; // days before today the bucket ends
    const end = addDays(today, -endOff);
    const start = addDays(end, -(step - 1));
    buckets.push({
      key: localDayKey(start),
      label: weekly ? `${fmtDay(start)} to ${fmtDay(end)}` : end.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }),
      tickLabel: weekly ? fmtDay(start) : fmtDay(end),
      real: 0,
      demo: 0
    });
  }
  dated.forEach((r) => {
    const off = dayDiff(today, r.d);
    if (off < 0) return;
    const idx = count - 1 - Math.floor(off / step);
    if (idx < 0 || idx >= count) return;
    if (r.a.is_simulated) buckets[idx].demo += 1;
    else buckets[idx].real += 1;
  });
  return { unit: weekly ? 'week' : 'day', buckets };
}

const BIN_STEPS = [0.25, 0.5, 1, 2, 5, 10];

/** Histogram bins over measured (non-demo, non-legacy) impact magnitudes. */
export function impactHistogram(rows) {
  const vals = rows
    .filter((r) => !r.a.is_simulated && r.a.accel_g != null && !Number.isNaN(Number(r.a.accel_g)))
    .map((r) => Number(r.a.accel_g));
  if (!vals.length) return { bins: [], count: 0, step: 0 };
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  let step = 0.5;
  if (max - min > 0) {
    step = BIN_STEPS.find((s) => Math.ceil((max - min) / s) + 1 <= 8) || 10;
  }
  const lo = Math.floor(min / step) * step;
  const n = Math.max(1, Math.floor((max - lo) / step + 1e-9) + 1);
  const bins = Array.from({ length: n }, (_, i) => ({ lo: lo + i * step, hi: lo + (i + 1) * step, count: 0 }));
  vals.forEach((v) => {
    const i = Math.min(n - 1, Math.max(0, Math.floor((v - lo) / step + 1e-9)));
    bins[i].count += 1;
  });
  return { bins, count: vals.length, step, min, max };
}

export const fmtEdge = (v, step) => (step < 0.5 ? v.toFixed(2) : v.toFixed(1));
