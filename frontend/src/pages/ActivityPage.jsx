import React, { useMemo, useState } from 'react';
import { Pause, Play, RefreshCw, ScrollText, Search } from 'lucide-react';
import { Empty } from '../components/ui';
import { maskSensitiveText } from '../utils/formatters';
import { clockTime, eventLabel, incidentTitle, shortDate } from '../utils/labels';

function tone(log) {
  if (log.status === 'danger' || log.status === 'error') return 'bad';
  if (log.status === 'warning') return 'warn';
  if (log.status === 'success') return 'ok';
  return 'info';
}

export default function ActivityPage({ logs, accidents, paused, onTogglePause, onRefresh, onOpenIncident }) {
  const [query, setQuery] = useState('');
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [limit, setLimit] = useState(60);

  const byId = useMemo(() => new Map(accidents.map((a) => [a.id, a])), [accidents]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((l) => {
      if (onlyProblems && tone(l) !== 'bad' && tone(l) !== 'warn') return false;
      if (!q) return true;
      const acc = byId.get(l.accident_id);
      return [eventLabel(l), l.description, acc?.incident_id, acc?.location_name].filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  }, [logs, query, onlyProblems, byId]);

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Activity</h1>
          <p>A record of everything GuardianPi and its operators did. Phone numbers are hidden.</p>
        </div>
        <div className="row-wrap">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onTogglePause}>
            {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
            {paused ? 'Resume updates' : 'Pause updates'}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRefresh}>
            <RefreshCw size={15} aria-hidden="true" /> Refresh
          </button>
        </div>
      </div>

      <section className="card">
        <div className="card-body row-wrap" style={{ gap: 16 }}>
          <div className="field" style={{ flex: '1 1 260px' }}>
            <label className="sr-only" htmlFor="act-search">Search activity</label>
            <div style={{ position: 'relative' }}>
              <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: 13, color: 'var(--text-3)' }} />
              <input id="act-search" className="input" style={{ paddingLeft: 36 }} placeholder="Search activity" value={query} onChange={(e) => { setQuery(e.target.value); setLimit(60); }} />
            </div>
          </div>
          <label className="check">
            <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
            <span>Only problems and warnings</span>
          </label>
        </div>
      </section>

      <section className="card" style={{ overflow: 'hidden' }} aria-label="Activity list">
        {rows.length === 0 ? (
          <Empty icon={ScrollText} tone="neutral" title="No activity to show">Events will appear here as they happen.</Empty>
        ) : (
          <ul className="list" style={{ listStyle: 'none' }}>
            {rows.slice(0, limit).map((l) => {
              const acc = byId.get(l.accident_id);
              const t = tone(l);
              return (
                <li key={l.id} className="list-item" style={{ alignItems: 'flex-start' }}>
                  <span className={`step-icon ${t === 'info' ? '' : t}`} style={{ width: 12, height: 12, marginTop: 7, border: 0, background: t === 'bad' ? 'var(--danger)' : t === 'warn' ? '#f79009' : t === 'ok' ? 'var(--ok)' : 'var(--line-strong)' }} aria-hidden="true" />
                  <div style={{ width: 92, flexShrink: 0 }} className="num">
                    <div style={{ fontWeight: 600 }}>{clockTime(l.timestamp)}</div>
                    <div className="hint">{shortDate(l.timestamp)}</div>
                  </div>
                  <div className="grow">
                    <div style={{ fontWeight: 600 }}>{eventLabel(l) || maskSensitiveText(l.description)}</div>
                    {eventLabel(l) && l.description && l.source === 'OPERATOR_MANUAL' && <div className="hint">{maskSensitiveText(l.description)}</div>}
                    {acc && (
                      <button type="button" className="btn btn-ghost btn-sm" style={{ padding: 0, minHeight: 24, color: 'var(--primary)' }} onClick={() => onOpenIncident(acc.id)}>
                        {incidentTitle(acc)}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {rows.length > limit && (
        <div style={{ textAlign: 'center' }}>
          <button type="button" className="btn btn-secondary" onClick={() => setLimit((n) => n + 60)}>Show more</button>
        </div>
      )}
    </div>
  );
}
