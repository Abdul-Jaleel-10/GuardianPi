import React, { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ScrollText, Search, Pause, Play, RefreshCw, Info, CircleCheck, TriangleAlert, OctagonAlert, ChevronRight,
  ListFilter, ShieldCheck, X
} from 'lucide-react';
import { PageHeader, Skeleton } from '../components/kit';
import { Banner, Empty } from '../components/ui';
import {
  CATEGORIES, CATEGORY_LABEL, SEVERITIES, SEVERITY_LABEL, buildEvents, groupByDay, toLocalInput
} from '../components/activity/eventModel';
import { formatDateTimeString } from '../utils/formatters';
import './activity.css';

const SEV_ICON = { info: Info, success: CircleCheck, warning: TriangleAlert, error: OctagonAlert };
const PAGE = 60;

function SeverityMark({ severity, critical }) {
  const Icon = SEV_ICON[severity];
  return (
    <span className={`ac-sev ac-sev-${severity}`}>
      <Icon size={16} aria-hidden="true" />
      <span className="ac-sev-label">{SEVERITY_LABEL[severity]}</span>
      {critical && <span className="ac-crit">Critical</span>}
    </span>
  );
}

function clock(ev) {
  const ts = ev.log.timestamp || '';
  const m = /(\d{2}:\d{2}:\d{2})/.exec(ts);
  return m ? m[1] : ts;
}

function sameRow(a, b) {
  return a.ev.id === b.ev.id && a.expanded === b.expanded && a.ev.incidentKnown === b.ev.incidentKnown
    && a.ev.incidentLabel === b.ev.incidentLabel && a.ev.incidentActive === b.ev.incidentActive && a.onToggle === b.onToggle && a.onOpen === b.onOpen;
}

const EventRow = memo(function EventRow({ ev, expanded, onToggle, onOpen }) {
  const uid = useId();
  const panelId = `ac-d-${uid}`;
  const { log } = ev;
  return (
    <li className={`ac-ev ac-ev-${ev.severity}${expanded ? ' is-open' : ''}`}>
      <div className="ac-ev-row">
        <button type="button" className="ac-ev-head" aria-expanded={expanded} aria-controls={panelId} onClick={() => onToggle(ev.id)}>
          <ChevronRight size={16} className="ac-chev" aria-hidden="true" />
          <SeverityMark severity={ev.severity} critical={ev.critical} />
          <time className="ac-time mono" dateTime={log.timestamp}>{clock(ev)}</time>
          <span className="ac-body">
            <span className="ac-title">{ev.title}{ev.demo && <span className="ac-demo">Demo</span>}</span>
            <span className="ac-desc">{ev.text}</span>
          </span>
          <span className="ac-chips">
            <span className="ac-chip">{CATEGORY_LABEL[ev.category]}</span>
          </span>
        </button>
        {ev.incidentLabel && (
          ev.incidentKnown ? (
            <button type="button" className="ac-incident" onClick={() => onOpen(log.accident_id, ev.incidentActive ? 'emergency' : 'blackbox')} aria-label={`Open incident ${ev.incidentLabel}`}>
              {ev.incidentLabel}
            </button>
          ) : (
            <span className="ac-incident ac-incident-plain mono" title="This incident is not in the loaded list">{ev.incidentLabel}</span>
          )
        )}
      </div>
      {expanded && (
        <div className="ac-detail" id={panelId} role="region" aria-label={`Details of ${ev.title}`}>
          <dl>
            <dt>Description</dt>
            <dd className="ac-pre">{ev.text || 'No description recorded.'}</dd>
            <dt>Timestamp</dt>
            <dd><span className="mono">{log.timestamp || 'Not recorded'}</span>{ev.ms != null && <span className="muted"> · {formatDateTimeString(log.timestamp)}</span>}</dd>
            <dt>Category</dt>
            <dd>{CATEGORY_LABEL[ev.category]}</dd>
            <dt>Severity</dt>
            <dd>{SEVERITY_LABEL[ev.severity]} <span className="muted">(recorded as </span><span className="mono">{log.status || 'none'}</span><span className="muted">)</span></dd>
            <dt>Source</dt>
            <dd>{ev.source} <span className="mono muted">{log.source || 'SYSTEM'}</span></dd>
            <dt>Event type</dt>
            <dd className="mono">{log.event_type || 'Not recorded'}</dd>
            <dt>Incident</dt>
            <dd>
              {ev.incidentLabel ? (
                <span className="row-wrap">
                  <b className="mono">{ev.incidentLabel}</b>
                  {ev.incidentKnown ? (
                    <>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpen(log.accident_id, 'emergency')}>Emergency Response</button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpen(log.accident_id, 'blackbox')}>Digital Black Box</button>
                    </>
                  ) : <span className="muted">Not in the loaded incident list</span>}
                </span>
              ) : <span className="muted">Not linked to an incident</span>}
            </dd>
            <dt>Log entry</dt>
            <dd className="mono">#{log.id}</dd>
          </dl>
        </div>
      )}
    </li>
  );
}, sameRow);

function FilterCount({ children }) {
  return <span className="ac-count num">{children}</span>;
}

export default function ActivityPage({ ctx }) {
  const { logs, accidents, loaded, logsPaused, setLogsPaused, backendOnline, handlers, openIncident } = ctx;

  const [query, setQuery] = useState('');
  const [sevSel, setSevSel] = useState([]);
  const [catSel, setCatSel] = useState([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [openIds, setOpenIds] = useState(() => new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);

  const accById = useMemo(() => new Map((accidents || []).map((a) => [a.id, a])), [accidents]);
  const events = useMemo(() => buildEvents(logs, accById), [logs, accById]);

  const q = query.trim().toLowerCase();
  const fromMs = from ? new Date(from).getTime() : null;
  const toMs = to ? new Date(to).getTime() + 59999 : null;

  const passes = useCallback((e, skip) => {
    if (q && !e.hay.includes(q)) return false;
    if (skip !== 'sev' && sevSel.length && !sevSel.includes(e.severity)) return false;
    if (skip !== 'cat' && catSel.length && !catSel.includes(e.category)) return false;
    if (fromMs != null && (e.ms == null || e.ms < fromMs)) return false;
    if (toMs != null && (e.ms == null || e.ms > toMs)) return false;
    return true;
  }, [q, sevSel, catSel, fromMs, toMs]);

  const filtered = useMemo(() => events.filter((e) => passes(e)), [events, passes]);
  const sevCounts = useMemo(() => {
    const c = {};
    for (const e of events) if (passes(e, 'sev')) c[e.severity] = (c[e.severity] || 0) + 1;
    return c;
  }, [events, passes]);
  const catCounts = useMemo(() => {
    const c = {};
    for (const e of events) if (passes(e, 'cat')) c[e.category] = (c[e.category] || 0) + 1;
    return c;
  }, [events, passes]);

  const visible = filtered.slice(0, shown);
  const groups = useMemo(() => groupByDay(visible), [visible]);

  const totals = useMemo(() => {
    const t = { error: 0, warning: 0 };
    for (const e of events) if (e.severity === 'error' || e.severity === 'warning') t[e.severity] += 1;
    return t;
  }, [events]);
  const newest = events[0];
  const oldest = events[events.length - 1];

  const activeFilters = (q ? 1 : 0) + sevSel.length + catSel.length + (from ? 1 : 0) + (to ? 1 : 0);

  const reset = () => { setShown(PAGE); };
  const toggleIn = (setter) => (id) => { reset(); setter((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])); };
  const toggleSev = toggleIn(setSevSel);
  const toggleCat = toggleIn(setCatSel);
  const clearAll = () => { setQuery(''); setSevSel([]); setCatSel([]); setFrom(''); setTo(''); reset(); };

  const preset = (hours) => {
    reset();
    setTo('');
    if (hours === 'today') {
      const d = new Date(); d.setHours(0, 0, 0, 0); setFrom(toLocalInput(d));
    } else if (hours) {
      setFrom(toLocalInput(new Date(Date.now() - hours * 3600000)));
    } else setFrom('');
  };

  const onToggle = useCallback((id) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);
  // App rebuilds openIncident every render; keep a stable callback so rows do not re-render on each poll.
  const openRef = useRef(openIncident);
  useEffect(() => { openRef.current = openIncident; });
  const onOpen = useCallback((id, target) => openRef.current(id, target), []);

  const limited = logs.length >= 200;

  const filterPanel = (
    <div className="ac-filters-body">
      <div className="field">
        <label className="label" htmlFor="ac-q">Search</label>
        <div className="search">
          <Search size={15} aria-hidden="true" />
          <input id="ac-q" className="input" type="search" placeholder="Event, description, incident…" value={query} autoComplete="off" onChange={(e) => { reset(); setQuery(e.target.value); }} />
        </div>
      </div>

      <fieldset className="ac-fieldset">
        <legend>Severity</legend>
        <div className="ac-sevs">
          {SEVERITIES.map((s) => {
            const on = sevSel.includes(s.id);
            const Icon = SEV_ICON[s.id];
            return (
              <button key={s.id} type="button" className={`ac-sevbtn ac-sev-${s.id}`} aria-pressed={on} onClick={() => toggleSev(s.id)}>
                <Icon size={15} aria-hidden="true" /> {s.label} <FilterCount>{sevCounts[s.id] || 0}</FilterCount>
              </button>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="ac-fieldset">
        <legend>Event category</legend>
        <ul className="ac-cats">
          {CATEGORIES.map((c) => {
            const on = catSel.includes(c.id);
            return (
              <li key={c.id}>
                <label className={`ac-cat${on ? ' is-on' : ''}`}>
                  <input type="checkbox" checked={on} onChange={() => toggleCat(c.id)} />
                  <span>{c.label}</span>
                  <FilterCount>{catCounts[c.id] || 0}</FilterCount>
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>

      <fieldset className="ac-fieldset">
        <legend>Date and time</legend>
        <div className="seg ac-presets" role="group" aria-label="Quick ranges">
          <button type="button" onClick={() => preset(1)}>1 h</button>
          <button type="button" onClick={() => preset('today')}>Today</button>
          <button type="button" onClick={() => preset(24)}>24 h</button>
          <button type="button" onClick={() => preset(0)}>All</button>
        </div>
        <div className="field">
          <label className="label" htmlFor="ac-from">From</label>
          <input id="ac-from" className="input" type="datetime-local" value={from} onChange={(e) => { reset(); setFrom(e.target.value); }} />
        </div>
        <div className="field">
          <label className="label" htmlFor="ac-to">To</label>
          <input id="ac-to" className="input" type="datetime-local" value={to} onChange={(e) => { reset(); setTo(e.target.value); }} />
        </div>
      </fieldset>

      <div className="ac-privacy"><ShieldCheck size={15} aria-hidden="true" /> Phone numbers, Twilio SIDs, pairing codes and share tokens are masked everywhere on this screen.</div>
      <button type="button" className="btn btn-secondary btn-block" disabled={!activeFilters} onClick={clearAll}><X size={15} aria-hidden="true" /> Clear all filters</button>
    </div>
  );

  return (
    <div className="ac-page stack-lg">
      <PageHeader
        icon={ScrollText}
        eyebrow="System"
        title="System Activity"
        description="An audit trail of everything GuardianPi recorded: detection, evidence, messages, calls, operator actions and sign-ins."
        actions={(
          <>
            <span className={`pill ${logsPaused ? 'warn' : backendOnline ? 'ok' : 'bad'}`}>
              <span className={`dot ${!logsPaused && backendOnline ? 'live' : ''}`} aria-hidden="true" />
              {logsPaused ? 'Auto-refresh paused' : backendOnline ? 'Live · every 2 s' : 'Backend unreachable'}
            </span>
            <button type="button" className={`btn ${logsPaused ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={logsPaused} onClick={() => setLogsPaused(!logsPaused)}>
              {logsPaused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />} {logsPaused ? 'Resume' : 'Pause'}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => handlers.refresh(true)}>
              <RefreshCw size={16} aria-hidden="true" /> Refresh now
            </button>
          </>
        )}
      />

      {logsPaused && <Banner tone="info">Auto-refresh is paused so the list stays still while you read. Choose Resume or Refresh now to load newer events.</Banner>}
      {!backendOnline && <Banner tone="bad"><b>The backend is unreachable.</b> These are the events loaded before the connection was lost.</Banner>}

      <ul className="ac-stats" aria-label="Summary of loaded events">
        <li><span className="ac-stat-label">Events loaded</span><b className="num">{events.length}</b><span className="ac-stat-sub">{limited ? 'Latest 200 only' : 'All recorded'}</span></li>
        <li className="is-error"><span className="ac-stat-label">Errors</span><b className="num">{totals.error}</b><span className="ac-stat-sub">In the loaded events</span></li>
        <li className="is-warning"><span className="ac-stat-label">Warnings</span><b className="num">{totals.warning}</b><span className="ac-stat-sub">In the loaded events</span></li>
        <li><span className="ac-stat-label">Covers</span><b className="ac-cover mono">{oldest ? oldest.log.timestamp : 'No events'}</b><span className="ac-stat-sub">{newest ? `to ${newest.log.timestamp}` : ' '}</span></li>
      </ul>

      <div className="ac-layout">
        <aside className="ac-filters card" aria-label="Filters">
          <button type="button" className="ac-filters-toggle" aria-expanded={filtersOpen} aria-controls="ac-filters-panel" onClick={() => setFiltersOpen((v) => !v)}>
            <ListFilter size={16} aria-hidden="true" /> Filters{activeFilters ? <span className="ac-badge">{activeFilters}</span> : null}
            <ChevronRight size={16} className="ac-chev-r" aria-hidden="true" />
          </button>
          <div id="ac-filters-panel" className={`ac-filters-panel${filtersOpen ? ' is-open' : ''}`}>
            <div className="ac-filters-title"><ListFilter size={15} aria-hidden="true" /> Filters{activeFilters ? <span className="ac-badge">{activeFilters}</span> : null}</div>
            {filterPanel}
          </div>
        </aside>

        <section className="ac-main" aria-label="Events">
          <div className="ac-results-head" aria-live="polite">
            <b className="num">{filtered.length}</b> of <span className="num">{events.length}</span> loaded events
            {activeFilters > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={clearAll}>Clear filters</button>}
          </div>
          {limited && <p className="hint ac-scope">Search and date filters apply to the {events.length} most recent events loaded. Older events are not searched.</p>}

          {!loaded ? (
            <div className="card card-pad stack">
              {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} height={44} />)}
            </div>
          ) : events.length === 0 ? (
            <div className="card"><Empty icon={ScrollText} tone="neutral" title="No events recorded yet">Events appear here as soon as the motorcycle unit, the phone or an operator does something.</Empty></div>
          ) : filtered.length === 0 ? (
            <div className="card">
              <Empty icon={Search} tone="neutral" title="No events match these filters" action={<button type="button" className="btn btn-secondary" onClick={clearAll}>Clear all filters</button>}>
                Try a wider time range or fewer categories.
              </Empty>
            </div>
          ) : (
            <div className="ac-timeline">
              {groups.map((g) => (
                <section key={g.key} className="ac-day" aria-label={g.label}>
                  <h2 className="ac-day-head">{g.label}<span className="ac-day-count num">{g.items.length}{shown < filtered.length ? '+' : ''}</span></h2>
                  <ul className="ac-list">
                    {g.items.map((ev) => (
                      <EventRow key={ev.id} ev={ev} expanded={openIds.has(ev.id)} onToggle={onToggle} onOpen={onOpen} />
                    ))}
                  </ul>
                </section>
              ))}
              {filtered.length > shown && (
                <div className="ac-more">
                  <button type="button" className="btn btn-secondary" onClick={() => setShown((n) => n + PAGE)}>
                    Show {Math.min(PAGE, filtered.length - shown)} more <span className="muted">({filtered.length - shown} remaining)</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
