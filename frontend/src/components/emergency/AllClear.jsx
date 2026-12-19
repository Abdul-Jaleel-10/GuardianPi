import React from 'react';
import { ArrowRight, History } from 'lucide-react';
import MotorcycleArt from '../art/MotorcycleArt';
import { incidentState, timeAgo } from '../../utils/labels';
import { clockSeconds, dayLabel, sortIncidents } from './model';

function readiness(ctx) {
  const { live, stats, loaded, backendOnline } = ctx;
  const mob = stats?.mobile_location || {};
  const unit = !loaded ? { v: 'Checking', t: 'off' }
    : !live.backendConnected ? { v: 'Not verified', t: 'warn' }
      : live.esp32Online ? { v: 'Online', t: 'ok' } : { v: 'Offline', t: 'bad' };
  const phone = !loaded ? { v: 'Checking', t: 'off' }
    : !live.backendConnected ? { v: 'Not verified', t: 'warn' }
      : mob.sharing_active && live.mobIsFresh ? { v: 'Live GPS', t: 'ok' }
        : mob.sharing_active ? { v: 'GPS is stale', t: 'warn' } : { v: 'Not sharing', t: 'off' };
  const server = !loaded && backendOnline ? { v: 'Checking', t: 'off' } : backendOnline ? { v: 'Reachable', t: 'ok' } : { v: 'Unreachable', t: 'bad' };
  return [
    { id: 'unit', label: 'Motorcycle unit', sub: 'ESP32-CAM heartbeat', ...unit },
    { id: 'phone', label: 'Rider phone GPS', sub: 'Companion app', ...phone },
    { id: 'server', label: 'GuardianPi server', sub: ctx.syncText || '', ...server }
  ];
}

/** Calm idle state: nothing needs attention. Shows only what the system can actually verify. */
export default function AllClear({ ctx, accidents, onSelect, onBrowse }) {
  const rows = readiness(ctx);
  const recent = sortIncidents(accidents, 'newest').slice(0, 3);
  const unverified = rows.some((r) => r.t === 'bad' || r.t === 'warn');

  return (
    <section className="em-clear" aria-labelledby="em-clear-title">
      <div className="em-clear-hero">
        <div className="em-clear-copy">
          <div className="em-eyebrow">Emergency response</div>
          <h2 id="em-clear-title">No active incidents</h2>
          <p>
            {unverified
              ? 'Nothing needs a response right now, but not every part of the system is verified. Check readiness below.'
              : 'Nothing needs a response. The motorcycle unit, the rider\u2019s phone and the server are all reporting in.'}
          </p>
          <div className="row-wrap">
            {accidents.length > 0 && (
              <button type="button" className="btn btn-primary" onClick={onBrowse}>
                <History size={16} aria-hidden="true" /> Browse recent incidents
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={() => ctx.go('devices')}>Open device monitoring</button>
          </div>
        </div>
        <div className="em-clear-art" aria-hidden="true"><MotorcycleArt tone="light" /></div>
      </div>

      <div className="em-ready">
        <h3 className="em-ready-title">System readiness</h3>
        <ul className="em-ready-grid">
          {rows.map((r) => (
            <li key={r.id} className="em-ready-item">
              <span className={`dot ${r.t}`} aria-hidden="true" />
              <div>
                <div className="em-ready-label">{r.label}</div>
                <div className="em-ready-sub">{r.sub}</div>
              </div>
              <span className={`em-ready-v ${r.t}`}>{r.v}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="em-recent">
        <h3 className="em-ready-title">Most recent incidents</h3>
        {recent.length === 0 ? (
          <p className="em-note-line">No incidents have been recorded yet. When the motorcycle unit detects a crash it appears here immediately.</p>
        ) : (
          <ul className="em-recent-list">
            {recent.map((a) => {
              const st = incidentState(a);
              return (
                <li key={a.id}>
                  <button type="button" className="em-recent-row" onClick={() => onSelect(a.id)}>
                    <span className="em-row-id">{a.incident_id || `#${a.id}`}</span>
                    <span className="em-recent-when">{dayLabel(a.timestamp)} {clockSeconds(a.timestamp)} · {timeAgo(a.timestamp, ctx.nowMs)}</span>
                    <span className="em-recent-state">{st.label}</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
