import React, { useMemo, useState } from 'react';
import {
  History, Search, ArrowUp, ArrowDown, ChevronsUpDown, ChevronLeft, ChevronRight, Siren, Archive, FilterX, FolderOpen
} from 'lucide-react';
import { PageHeader, Skeleton } from '../components/kit';
import { Empty, Pill } from '../components/ui';
import { evidenceCount, newestFirst, num, originOf } from '../components/evidence/evidenceModel';
import { callState, clockTime, fmtG, incidentState, locationState, messageState, shortDate } from '../utils/labels';
import './history.css';

const PAGE_SIZES = [15, 25, 50];

const ORIGINS = [
  { id: 'hardware', label: 'Hardware' },
  { id: 'demo', label: 'Demo' },
  { id: 'test', label: 'Test' },
  { id: 'legacy', label: 'Legacy' }
];

const STATUS_OPTIONS = [
  { id: 'new', label: 'Needs attention' },
  { id: 'deciding', label: 'Waiting for cancel' },
  { id: 'seen', label: 'Seen' },
  { id: 'help', label: 'Help arranged' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'cancelled', label: 'False alarm' }
];

const COLUMNS = [
  { id: 'incident', label: 'Incident ID' },
  { id: 'detected', label: 'Detected' },
  { id: 'bike', label: 'Motorcycle' },
  { id: 'impact', label: 'Impact', align: 'right' },
  { id: 'gps', label: 'GPS source' },
  { id: 'frames', label: 'Frames', align: 'right' },
  { id: 'sms', label: 'SMS' },
  { id: 'call', label: 'SIM call' },
  { id: 'status', label: 'Response' }
];

/** One row's derived, display-ready values. Computed once per accident list update. */
function describe(a) {
  return {
    a,
    id: a.id,
    day: String(a.timestamp || '').slice(0, 10),
    origin: originOf(a),
    state: incidentState(a),
    sms: messageState(a),
    call: callState(a),
    loc: locationState(a),
    impact: num(a.accel_g),
    frames: evidenceCount(a)
  };
}

function sortValue(r, key) {
  switch (key) {
    case 'incident': return r.id;
    case 'detected': return r.a.timestamp ? `${r.a.timestamp}#${String(r.id).padStart(9, '0')}` : null;
    case 'bike': return r.a.vehicle_id || null;
    case 'impact': return r.impact;
    case 'gps': return r.loc.label;
    case 'frames': return r.frames;
    case 'sms': return r.sms.label;
    case 'call': return r.call.label;
    case 'status': return r.state.label;
    default: return r.id;
  }
}

function compareRows(key, dir) {
  const sign = dir === 'asc' ? 1 : -1;
  return (x, y) => {
    const a = sortValue(x, key);
    const b = sortValue(y, key);
    // Missing values go last whichever way the column is sorted.
    if (a == null && b == null) return y.id - x.id;
    if (a == null) return 1;
    if (b == null) return -1;
    const c = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'en', { numeric: true });
    return c === 0 ? y.id - x.id : c * sign;
  };
}

/** Distinct labels present in the data, so raw codes that read the same (Sent, Submitted) are one option. */
function labelOptions(rows, pick) {
  const seen = new Map();
  rows.forEach((r) => { const s = pick(r); if (!seen.has(s.label)) seen.set(s.label, s.label); });
  return Array.from(seen.keys()).sort((p, q) => p.localeCompare(q));
}

function SortIcon({ active, dir }) {
  if (!active) return <ChevronsUpDown size={13} aria-hidden="true" />;
  return dir === 'asc' ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />;
}

function pageWindow(page, pages) {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out = new Set([1, pages, page, page - 1, page + 1]);
  return Array.from(out).filter((n) => n >= 1 && n <= pages).sort((x, y) => x - y);
}

export default function HistoryPage({ ctx }) {
  const { accidents, loaded } = ctx;

  // Filters, sort and page live here, so the 2 s refresh never resets them.
  const [query, setQuery] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState('all');
  const [origin, setOrigin] = useState('all');
  const [sms, setSms] = useState('all');
  const [call, setCall] = useState('all');
  const [sortKey, setSortKey] = useState('detected');
  const [sortDir, setSortDir] = useState('desc');
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  const [page, setPage] = useState(1);

  const rows = useMemo(() => newestFirst(accidents).map(describe), [accidents]);
  const smsOptions = useMemo(() => labelOptions(rows, (r) => r.sms), [rows]);
  const callOptions = useMemo(() => labelOptions(rows, (r) => r.call), [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (status !== 'all' && r.state.key !== status) return false;
      if (origin !== 'all' && r.origin.key !== origin) return false;
      if (sms !== 'all' && r.sms.label !== sms) return false;
      if (call !== 'all' && r.call.label !== call) return false;
      if (from && (!r.day || r.day < from)) return false;
      if (to && (!r.day || r.day > to)) return false;
      if (!q) return true;
      return [r.a.incident_id, r.a.vehicle_id, r.a.device_id, r.a.location_name, r.a.timestamp, r.state.label, r.origin.label, r.loc.label]
        .filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  }, [rows, query, from, to, status, origin, sms, call]);

  const sorted = useMemo(() => [...filtered].sort(compareRows(sortKey, sortDir)), [filtered, sortKey, sortDir]);

  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const current = Math.min(page, pages);
  const start = (current - 1) * pageSize;
  const visible = sorted.slice(start, start + pageSize);

  const filtersActive = Boolean(query || from || to || status !== 'all' || origin !== 'all' || sms !== 'all' || call !== 'all');
  const reset = () => { setQuery(''); setFrom(''); setTo(''); setStatus('all'); setOrigin('all'); setSms('all'); setCall('all'); setPage(1); };
  const change = (setter) => (e) => { setter(e.target.value); setPage(1); };

  const toggleSort = (key) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(key); setSortDir(key === 'detected' || key === 'impact' || key === 'frames' || key === 'incident' ? 'desc' : 'asc'); }
    setPage(1);
  };

  const open = (id) => ctx.openIncident(id, 'blackbox');
  const openEmergency = (e, id) => { e.stopPropagation(); ctx.openIncident(id, 'emergency'); };

  const header = (
    <PageHeader
      icon={History}
      eyebrow="Workspace"
      title="Incident History"
      description="Every incident GuardianPi has recorded. Open a row to inspect its evidence in the Digital Black Box."
    />
  );

  if (!loaded) {
    return (
      <div className="hi">
        {header}
        <Skeleton height={56} style={{ marginBottom: 12 }} />
        <Skeleton height={360} />
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="hi">
        {header}
        <div className="card">
          <Empty icon={FolderOpen} tone="neutral" title="No incidents recorded yet">
            When the motorcycle detects an impact, or a demo is started, the record appears here and is kept permanently.
          </Empty>
        </div>
      </div>
    );
  }

  const sortLabel = COLUMNS.find((c) => c.id === sortKey)?.label || 'Detected';
  const summary = sorted.length === 0
    ? `No records match${filtersActive ? ' these filters' : ''}.`
    : `Showing ${start + 1} to ${start + visible.length} of ${sorted.length} records${filtersActive ? ` (filtered from ${rows.length})` : ''}, sorted by ${sortLabel} ${sortDir === 'asc' ? 'ascending' : 'descending'}.`;

  return (
    <div className="hi">
      {header}

      <form className="hi-filters" role="search" aria-label="Filter incident records" onSubmit={(e) => e.preventDefault()}>
        <div className="field hi-f-search">
          <label className="label" htmlFor="hi-q">Search</label>
          <div className="search">
            <Search size={16} aria-hidden="true" />
            <input id="hi-q" className="input" type="search" placeholder="Incident ID, motorcycle, place" value={query} onChange={change(setQuery)} autoComplete="off" />
          </div>
        </div>
        <div className="field">
          <label className="label" htmlFor="hi-from">From date</label>
          <input id="hi-from" className="input" type="date" value={from} max={to || undefined} onChange={change(setFrom)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="hi-to">To date</label>
          <input id="hi-to" className="input" type="date" value={to} min={from || undefined} onChange={change(setTo)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="hi-status">Response</label>
          <select id="hi-status" className="select" value={status} onChange={change(setStatus)}>
            <option value="all">All responses</option>
            {STATUS_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor="hi-origin">Record type</label>
          <select id="hi-origin" className="select" value={origin} onChange={change(setOrigin)}>
            <option value="all">All record types</option>
            {ORIGINS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor="hi-sms">SMS status</label>
          <select id="hi-sms" className="select" value={sms} onChange={change(setSms)}>
            <option value="all">Any text status</option>
            {smsOptions.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        <div className="field">
          <label className="label" htmlFor="hi-call">SIM call status</label>
          <select id="hi-call" className="select" value={call} onChange={change(setCall)}>
            <option value="all">Any call status</option>
            {callOptions.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        <div className="field hi-f-sort">
          <label className="label" htmlFor="hi-sort">Sort by</label>
          <select id="hi-sort" className="select" value={`${sortKey}:${sortDir}`} onChange={(e) => { const [k, d] = e.target.value.split(':'); setSortKey(k); setSortDir(d); setPage(1); }}>
            {COLUMNS.flatMap((c) => [
              <option key={`${c.id}:desc`} value={`${c.id}:desc`}>{c.label}, high to low</option>,
              <option key={`${c.id}:asc`} value={`${c.id}:asc`}>{c.label}, low to high</option>
            ])}
          </select>
        </div>
        <div className="hi-f-reset">
          <button type="button" className="btn btn-ghost btn-sm" onClick={reset} disabled={!filtersActive}>
            <FilterX size={15} aria-hidden="true" /> Clear filters
          </button>
        </div>
      </form>

      <div className="hi-summary" role="status" aria-live="polite">
        <span>{summary}</span>
      </div>

      {sorted.length === 0 ? (
        <div className="card">
          <Empty icon={Archive} tone="neutral" title="No records match" action={<button type="button" className="btn btn-secondary btn-sm" onClick={reset}>Clear filters</button>}>
            Nothing in the history fits the current search and filters. All {rows.length} records are still kept.
          </Empty>
        </div>
      ) : (
        <>
          <div className="hi-table card">
            <div className="table-wrap">
              <table className="table hi-t">
                <caption className="sr-only">Incident records. Select a column heading to sort. Select an incident ID to open its evidence.</caption>
                <thead>
                  <tr>
                    {COLUMNS.map((c) => (
                      <th key={c.id} scope="col" className={c.align === 'right' ? 'r' : ''} aria-sort={sortKey === c.id ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                        <button type="button" onClick={() => toggleSort(c.id)}>
                          {c.label} <SortIcon active={sortKey === c.id} dir={sortDir} />
                        </button>
                      </th>
                    ))}
                    <th scope="col" className="hi-th-act"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => {
                    const g = fmtG(r.a.accel_g);
                    return (
                      <tr key={r.id} className="click" onClick={() => open(r.id)}>
                        <td>
                          <button type="button" className="hi-idbtn mono" onClick={(e) => { e.stopPropagation(); open(r.id); }} aria-label={`Open evidence for ${r.a.incident_id}`}>
                            {r.a.incident_id || `Incident ${r.id}`}
                          </button>
                          <div className="hi-origin"><Pill tone={r.origin.tone}>{r.origin.label}</Pill></div>
                        </td>
                        <td className="nowrap">
                          <div>{shortDate(r.a.timestamp)}</div>
                          <div className="mono muted">{clockTime(r.a.timestamp) || r.a.timestamp}</div>
                        </td>
                        <td className="mono bike">{r.a.vehicle_id || <span className="muted">Not recorded</span>}</td>
                        <td className="r mono nowrap">{g || <span className="muted hi-none">Not recorded</span>}</td>
                        <td><span className="hi-gps">{r.loc.label}</span></td>
                        <td className="r mono nowrap"><span className={r.frames < 5 ? 'hi-short' : ''}>{r.frames}/5</span></td>
                        <td><Pill tone={r.sms.tone}>{r.sms.label}</Pill></td>
                        <td><Pill tone={r.call.tone}>{r.call.label}</Pill></td>
                        <td><Pill tone={r.state.tone} dot>{r.state.label}</Pill></td>
                        <td className="hi-act">
                          {r.a.status === 'ACTIVE' && (
                            <button type="button" className="btn btn-ghost btn-sm" onClick={(e) => openEmergency(e, r.id)} aria-label={`Open ${r.a.incident_id} in Emergency Response`} data-tip="Emergency Response">
                              <Siren size={15} aria-hidden="true" />
                            </button>
                          )}
                          <button type="button" className="btn btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); open(r.id); }} aria-label={`Open ${r.a.incident_id} in the Black Box`} data-tip="Black Box">
                            <Archive size={15} aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <ul className="hi-cards" aria-label="Incident records">
            {visible.map((r) => {
              const g = fmtG(r.a.accel_g);
              return (
                <li key={r.id} className="hi-card">
                  <button type="button" className="hi-card-main" onClick={() => open(r.id)}>
                    <span className="hi-card-top">
                      <span className="mono hi-card-id">{r.a.incident_id || `Incident ${r.id}`}</span>
                      <Pill tone={r.state.tone} dot>{r.state.label}</Pill>
                    </span>
                    <span className="hi-card-when">{shortDate(r.a.timestamp)}, {clockTime(r.a.timestamp) || r.a.timestamp} · <span className="mono">{r.a.vehicle_id || 'No motorcycle ID'}</span></span>
                    <span className="hi-card-facts">
                      <span><i>Impact</i><b className="mono">{g || 'Not recorded'}</b></span>
                      <span><i>Evidence</i><b className="mono">{r.frames}/5</b></span>
                      <span><i>GPS</i><b>{r.loc.label}</b></span>
                      <span><i>Type</i><b>{r.origin.label}</b></span>
                    </span>
                    <span className="hi-card-pills">
                      <Pill tone={r.sms.tone}>Text: {r.sms.label}</Pill>
                      <Pill tone={r.call.tone}>Call: {r.call.label}</Pill>
                    </span>
                  </button>
                  {r.a.status === 'ACTIVE' && (
                    <button type="button" className="btn btn-secondary btn-sm hi-card-act" onClick={(e) => openEmergency(e, r.id)}>
                      <Siren size={15} aria-hidden="true" /> Open in Emergency Response
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          <nav className="hi-pager" aria-label="Pagination">
            <label className="hi-size">
              <span className="hint">Rows per page</span>
              <select className="select" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
                {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <div className="hi-pages">
              <button type="button" className="btn btn-secondary btn-sm" disabled={current <= 1} onClick={() => setPage(current - 1)}>
                <ChevronLeft size={15} aria-hidden="true" /> Previous
              </button>
              <span className="hi-numbers">
                {pageWindow(current, pages).map((n, i, arr) => (
                  <React.Fragment key={n}>
                    {i > 0 && n - arr[i - 1] > 1 && <span className="hi-gap" aria-hidden="true">…</span>}
                    <button type="button" className="hi-num mono" aria-current={n === current ? 'page' : undefined} aria-label={`Page ${n}`} onClick={() => setPage(n)}>{n}</button>
                  </React.Fragment>
                ))}
              </span>
              <button type="button" className="btn btn-secondary btn-sm" disabled={current >= pages} onClick={() => setPage(current + 1)}>
                Next <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          </nav>
        </>
      )}
    </div>
  );
}
