import React, { useMemo, useState } from 'react';
import { Search, ArrowLeft, Archive, Camera, ChevronRight } from 'lucide-react';
import IncidentCase from '../components/IncidentCase';
import { Empty, Pill } from '../components/ui';
import { fmtG, incidentState, isDemo, shortDate, clockTime, placeName, whereHeadline } from '../utils/labels';

const OUTCOMES = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'cancelled', label: 'False alarms' }
];

const PAGE_SIZE = 20;

function matches(acc, outcome) {
  const key = incidentState(acc).key;
  if (outcome === 'open') return acc.status === 'ACTIVE';
  if (outcome === 'resolved') return key === 'resolved';
  if (outcome === 'cancelled') return key === 'cancelled';
  return true;
}

export default function IncidentsPage({
  accidents, nowMs, selectedId, onSelectId, isRemote, busy,
  onAcknowledge, onAssist, onResolve, onCancelAlert, onSendSos, onImageClick
}) {
  const [query, setQuery] = useState('');
  const [outcome, setOutcome] = useState('all');
  const [showDemo, setShowDemo] = useState(true);
  const [limit, setLimit] = useState(PAGE_SIZE);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return accidents.filter((a) => {
      if (!showDemo && isDemo(a)) return false;
      if (!matches(a, outcome)) return false;
      if (!q) return true;
      return [a.incident_id, a.location_name, a.vehicle_id].filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  }, [accidents, query, outcome, showDemo]);

  const selected = selectedId != null ? accidents.find((a) => a.id === selectedId) : null;

  if (selected) {
    return (
      <div className="stack">
        <div className="no-print">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSelectId(null)}>
            <ArrowLeft size={16} aria-hidden="true" /> All incidents
          </button>
        </div>
        <div style={{ maxWidth: 860, width: '100%', margin: '0 auto' }}>
          <IncidentCase
            key={selected.id}
            accident={selected}
            nowMs={nowMs}
            isRemote={isRemote}
            busy={busy}
            onAcknowledge={onAcknowledge}
            onAssist={onAssist}
            onResolve={onResolve}
            onCancelAlert={onCancelAlert}
            onSendSos={onSendSos}
            onImageClick={onImageClick}
          />
        </div>
      </div>
    );
  }

  const shown = filtered.slice(0, limit);

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Incidents</h1>
          <p>Every crash and demo recorded by GuardianPi.</p>
        </div>
      </div>

      <section className="card">
        <div className="card-body row-wrap" style={{ gap: 16 }}>
          <div className="field" style={{ flex: '1 1 260px' }}>
            <label className="label sr-only" htmlFor="inc-search">Search incidents</label>
            <div style={{ position: 'relative' }}>
              <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: 13, color: 'var(--text-3)' }} />
              <input
                id="inc-search"
                className="input"
                style={{ paddingLeft: 36 }}
                placeholder="Search by place or incident number"
                value={query}
                onChange={(e) => { setQuery(e.target.value); setLimit(PAGE_SIZE); }}
              />
            </div>
          </div>
          <div className="seg" role="group" aria-label="Filter by outcome">
            {OUTCOMES.map((o) => (
              <button key={o.id} type="button" aria-pressed={outcome === o.id} onClick={() => { setOutcome(o.id); setLimit(PAGE_SIZE); }}>
                {o.label}
              </button>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={showDemo} onChange={(e) => setShowDemo(e.target.checked)} />
            <span>Show demo incidents</span>
          </label>
        </div>
      </section>

      <section className="card" aria-label="Incident list" style={{ overflow: 'hidden' }}>
        {shown.length === 0 ? (
          <Empty icon={Archive} tone="neutral" title={accidents.length === 0 ? 'No incidents yet' : 'Nothing matches'}>
            {accidents.length === 0 ? 'Crashes and demo incidents will be listed here.' : 'Try a different search or filter.'}
          </Empty>
        ) : (
          <ul className="list" style={{ listStyle: 'none' }}>
            {shown.map((a) => {
              const s = incidentState(a);
              const impact = fmtG(a.accel_g);
              return (
                <li key={a.id}>
                  <button type="button" className="list-item" onClick={() => onSelectId(a.id)}>
                    <div style={{ width: 92, flexShrink: 0 }} className="num">
                      <div style={{ fontWeight: 600 }}>{shortDate(a.timestamp)}</div>
                      <div className="hint">{clockTime(a.timestamp)}</div>
                    </div>
                    <div className="grow">
                      <div style={{ fontWeight: 600 }}>
                        {placeName(a) || whereHeadline(a)}
                        {isDemo(a) && <span style={{ marginLeft: 8 }}><Pill tone="demo">Demo</Pill></span>}
                      </div>
                      <div className="hint">
                        {impact ? `Impact ${impact}` : 'Older record, no sensor data'}
                        {' '}
                        <Camera size={13} aria-hidden="true" style={{ verticalAlign: '-2px', marginLeft: 6 }} /> {a.images_count ?? a.images?.length ?? 0}
                      </div>
                    </div>
                    <Pill tone={s.tone}>{s.label}</Pill>
                    <ChevronRight size={16} aria-hidden="true" style={{ color: 'var(--text-3)' }} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {filtered.length > shown.length && (
        <div style={{ textAlign: 'center' }}>
          <button type="button" className="btn btn-secondary" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
            Show more ({filtered.length - shown.length} left)
          </button>
        </div>
      )}
    </div>
  );
}
