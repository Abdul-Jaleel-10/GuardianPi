import React, { useMemo, useRef } from 'react';
import { Search, Camera, MessageSquare, PhoneCall, FlaskConical, Cpu, FileClock } from 'lucide-react';
import { incidentState, isDemo, messageState, callState, fmtG, timeAgo } from '../../utils/labels';
import { FILTERS, SORTS, FRAME_TARGET, clockSeconds, dayLabel, filterCounts, matchesFilter, searchHaystack, severityBadgeMeta, sortIncidents, sourceInfo } from './model';

const TONE_CLASS = { bad: 'bad', warn: 'warn', ok: 'ok', info: 'info', '': 'off' };

function SourceTag({ acc }) {
  const src = sourceInfo(acc);
  if (src.key === 'sim') return <span className="pill demo em-tag"><FlaskConical size={11} aria-hidden="true" /> Demo</span>;
  if (src.key === 'legacy') return <span className="em-tag-plain"><FileClock size={12} aria-hidden="true" /> Legacy</span>;
  return <span className="em-tag-plain"><Cpu size={12} aria-hidden="true" /> Hardware</span>;
}

const Row = React.memo(function Row({ acc, selected, nowMs, onSelect }) {
  const state = incidentState(acc);
  const msg = messageState(acc);
  const call = callState(acc);
  const frames = acc.images?.length ?? acc.images_count ?? 0;
  const urgent = acc.status === 'ACTIVE' && !isDemo(acc) && (state.key === 'new' || state.key === 'deciding');
  const impact = fmtG(acc.accel_g);
  const sev = severityBadgeMeta(acc);

  return (
    <li>
      <button
        type="button"
        className={`em-row ${selected ? 'is-selected' : ''} ${urgent ? 'is-urgent' : ''}`}
        aria-current={selected ? 'true' : undefined}
        onClick={() => onSelect(acc.id)}
      >
        <span className="em-row-top">
          <span className="em-row-id">{acc.incident_id || `#${acc.id}`}</span>
          <span className="em-row-time" title={`Detected ${dayLabel(acc.timestamp)} ${clockSeconds(acc.timestamp)}`}>
            {dayLabel(acc.timestamp)} {clockSeconds(acc.timestamp).slice(0, 5)}
          </span>
        </span>
        <span className="em-row-mid">
          <span className={`em-state ${TONE_CLASS[state.tone] || 'off'}`}>
            <span className="dot" aria-hidden="true" />{state.label}
          </span>
          <span className="em-row-impact" title="Peak impact recorded by the motorcycle unit">
            {impact ? <><b>{impact.replace(' g', '')}</b><small>g</small></> : <span className="muted">No reading</span>}
          </span>
        </span>
        <span className="em-row-meta">
          <span className="em-meta" title={`${frames} of ${FRAME_TARGET} evidence frames`}>
            <Camera size={13} aria-hidden="true" /><span className="sr-only">Evidence frames: </span>{frames}/{FRAME_TARGET}
          </span>
          <span className={`em-meta ${msg.tone}`} title={`Text message: ${msg.label}`}>
            <MessageSquare size={13} aria-hidden="true" /><span className="sr-only">Text message: </span><span className="em-meta-t">{msg.label}</span>
          </span>
          <span className={`em-meta ${call.tone}`} title={`SIM call: ${call.label}`}>
            <PhoneCall size={13} aria-hidden="true" /><span className="sr-only">Call: </span><span className="em-meta-t">{call.label}</span>
          </span>
        </span>
        <span className="em-row-foot">
          <SourceTag acc={acc} />
          {sev.key !== 'unassessed' && <span className={`pill em-tag ${sev.tone}`}>{sev.key === 'high' || sev.key === 'fallback' ? 'HIGH' : sev.key === 'medium' ? 'MEDIUM' : '…'}</span>}
          {acc.status === 'ACTIVE' && <span className="em-ago">{timeAgo(acc.timestamp, nowMs)}</span>}
        </span>
      </button>
    </li>
  );
});

export default function IncidentQueue({
  accidents, selectedId, nowMs, filter, onFilter, sort, onSort, query, onQuery, onSelect, searchRef, hiddenSelection
}) {
  const listRef = useRef(null);
  const counts = useMemo(() => filterCounts(accidents), [accidents]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = accidents.filter((a) => matchesFilter(a, filter) && (!q || searchHaystack(a).includes(q)));
    return sortIncidents(filtered, sort);
  }, [accidents, filter, sort, query]);

  const onKeyDown = (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const rows = Array.from(listRef.current?.querySelectorAll('.em-row') || []);
    if (!rows.length) return;
    const at = rows.indexOf(document.activeElement);
    let next = at;
    if (e.key === 'ArrowDown') next = Math.min(rows.length - 1, at + 1);
    if (e.key === 'ArrowUp') next = Math.max(0, at <= 0 ? 0 : at - 1);
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = rows.length - 1;
    e.preventDefault();
    rows[next]?.focus();
  };

  return (
    <aside className="em-queue" id="em-queue" aria-labelledby="em-queue-title">
      <div className="em-queue-head">
        <div className="em-queue-titles">
          <h2 id="em-queue-title">Incident queue</h2>
          <span className="em-queue-count" aria-live="polite">
            <b>{counts.active}</b> active <span aria-hidden="true">·</span> {accidents.length} total
          </span>
        </div>
        <div className="search">
          <Search size={15} aria-hidden="true" />
          <input
            ref={searchRef}
            className="input em-search"
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Search ID, place, device"
            aria-label="Search incidents"
          />
        </div>
        <div className="em-selects">
          <label className="em-select">
            <span className="sr-only">Show</span>
            <select className="select" value={filter} onChange={(e) => onFilter(e.target.value)} aria-label="Show incidents">
              {FILTERS.map((f) => <option key={f.id} value={f.id}>{f.label} ({counts[f.id]})</option>)}
            </select>
          </label>
          <label className="em-select">
            <span className="sr-only">Sort by</span>
            <select className="select" value={sort} onChange={(e) => onSort(e.target.value)} aria-label="Sort incidents">
              {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
        </div>
      </div>

      <div className="em-queue-scroll">
        {visible.length === 0 ? (
          <div className="em-queue-empty">
            <p>
              {accidents.length === 0
                ? 'No incidents have been recorded yet.'
                : filter === 'active' && !query ? 'No active incidents right now.' : 'No incidents match.'}
            </p>
            {accidents.length > 0 && (filter !== 'all' || query) && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onFilter('all'); onQuery(''); }}>Show all incidents</button>
            )}
          </div>
        ) : (
          <ul className="em-list" ref={listRef} onKeyDown={onKeyDown} aria-label="Incidents">
            {visible.map((a) => (
              <Row key={a.id} acc={a} selected={a.id === selectedId} nowMs={nowMs} onSelect={onSelect} />
            ))}
          </ul>
        )}
      </div>

      {hiddenSelection && visible.length > 0 && (
        <div className="em-queue-note" role="note">
          The incident on the right is hidden by this filter.
          <button type="button" className="em-link" onClick={() => { onFilter('all'); onQuery(''); }}>Show all</button>
        </div>
      )}
    </aside>
  );
}
