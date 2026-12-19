import React, { useEffect } from 'react';
import { ShieldCheck, Bike, Smartphone, Server, ChevronRight } from 'lucide-react';
import IncidentCase from '../components/IncidentCase';
import { Empty, Pill } from '../components/ui';
import { formatRelativeAge } from '../utils/formatters';
import { incidentState, incidentTitle, isDemo, priority, timeAgo, whenText, fmtG } from '../utils/labels';

const TONE = { success: 'ok', warning: 'warn', danger: 'bad', info: 'info', muted: '' };

function HealthCell({ icon: Icon, title, value, tone, sub }) {
  return (
    <div className="health-cell">
      <div className="t"><Icon size={16} aria-hidden="true" /> {title}</div>
      <div className="v"><Pill tone={tone} dot>{value}</Pill></div>
      <div className="s">{sub}</div>
    </div>
  );
}

export function SystemHealth({ stats, live, vertical = false }) {
  const dev = stats?.device_status || {};
  const mob = stats?.mobile_location || {};
  if (!stats) {
    return (
      <div className={`health-list ${vertical ? 'vertical' : ''}`} role="status">
        {[['Bike unit', Bike], ["Rider's phone", Smartphone], ['Server', Server]].map(([t, Icon]) => (
          <HealthCell key={t} icon={Icon} title={t} value="Checking…" tone="" sub="" />
        ))}
      </div>
    );
  }
  const bikeValue = !live.backendConnected ? 'Not checked' : live.esp32Online ? 'Online' : 'Offline';
  const bikeTone = !live.backendConnected ? 'warn' : live.esp32Online ? 'ok' : 'bad';
  const bikeSub = dev.last_communication ? `Last heard ${formatRelativeAge(dev.last_communication)}` : 'Not heard from yet';

  const phoneValue = !live.backendConnected
    ? 'Not checked'
    : mob.sharing_active && live.mobIsFresh
      ? 'Sharing location'
      : mob.sharing_active
        ? 'Signal is old'
        : 'Not sharing';
  const phoneTone = !live.backendConnected ? 'warn' : mob.sharing_active && live.mobIsFresh ? 'ok' : 'warn';
  const phoneSub = mob.sharing_active && mob.accuracy_m != null
    ? `Accurate to about ${Math.round(mob.accuracy_m)} m`
    : 'A crash would use the last known position';

  return (
    <div className={`health-list ${vertical ? 'vertical' : ''}`}>
      <HealthCell icon={Bike} title="Bike unit" value={bikeValue} tone={bikeTone} sub={bikeSub} />
      <HealthCell icon={Smartphone} title="Rider's phone" value={phoneValue} tone={phoneTone} sub={phoneSub} />
      <HealthCell icon={Server} title="Server" value={live.backendConnected ? 'Connected' : 'Unreachable'} tone={live.backendConnected ? 'ok' : 'bad'} sub={!live.backendConnected ? 'Cannot send messages right now' : stats?.hardware_evidence_test_mode ? 'Test mode: messages are switched off' : 'Messages can be sent'} />
    </div>
  );
}

function QueueItem({ acc, selected, onSelect, nowMs }) {
  const state = incidentState(acc);
  const impact = fmtG(acc.accel_g);
  return (
    <button
      type="button"
      className={`list-item ${acc.status === 'ACTIVE' && state.tone === 'bad' && !isDemo(acc) ? 'urgent' : ''}`}
      aria-selected={selected}
      onClick={() => onSelect(acc.id)}
    >
      <div className="grow">
        <div style={{ fontWeight: 600 }}>{incidentTitle(acc)}</div>
        <div className="hint">{timeAgo(acc.timestamp, nowMs)}{impact ? `, ${impact}` : ''}</div>
      </div>
      <Pill tone={state.tone}>{state.label}</Pill>
    </button>
  );
}

export default function LivePage({
  stats, live, accidents, nowMs, selectedId, onSelectId, isRemote, busy,
  onAcknowledge, onAssist, onResolve, onCancelAlert, onSendSos, onImageClick, onOpenIncident
}) {
  const active = accidents.filter((a) => a.status === 'ACTIVE').sort((a, b) => priority(a) - priority(b) || b.id - a.id);
  const recent = accidents.slice(0, 5);

  const selected = active.find((a) => a.id === selectedId) || active[0] || null;

  useEffect(() => {
    if (active.length && selectedId == null) onSelectId(active[0].id);
  }, [active, selectedId, onSelectId]);

  if (!selected) {
    return (
      <div className="stack-lg">
        <div className="page-head">
          <div>
            <h1>Live</h1>
            <p>Watching for crashes from the bike unit.</p>
          </div>
        </div>
        <div className="calm">
          <section className="card" aria-labelledby="calm-title">
            <div className="hero-calm">
              <span className="big-icon" aria-hidden="true"><ShieldCheck size={32} /></span>
              <div>
                <h2 id="calm-title">All clear</h2>
                <p className="muted">No active incidents. This page will switch to the incident as soon as a crash is detected.</p>
              </div>
            </div>
            <SystemHealth stats={stats} live={live} />
          </section>

          <section className="card" aria-labelledby="recent-title">
            <div className="card-head">
              <h3 id="recent-title">Recent incidents</h3>
            </div>
            {recent.length === 0 ? (
              <Empty icon={ShieldCheck} tone="neutral" title="Nothing yet">Incidents will appear here after the first crash or demo.</Empty>
            ) : (
              <ul className="list" style={{ listStyle: 'none' }}>
                {recent.map((a) => {
                  const s = incidentState(a);
                  return (
                    <li key={a.id}>
                      <button type="button" className="list-item" onClick={() => onOpenIncident(a.id)}>
                        <div className="grow">
                          <div style={{ fontWeight: 600 }}>{incidentTitle(a)}</div>
                          <div className="hint">{whenText(a.timestamp, nowMs)}</div>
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
        </div>
      </div>
    );
  }

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Live</h1>
          <p>{active.length === 1 ? '1 active incident' : `${active.length} active incidents`}</p>
        </div>
      </div>

      <div className="live-grid">
        <aside className="stack" aria-label="Active incidents and system status">
          <section className={`card ${active.length === 1 ? 'queue-single' : ''}`} style={{ overflow: 'hidden' }}>
            <div className="card-head"><h3>Active</h3></div>
            <div className="list queue-scroll">
              {active.map((a) => (
                <QueueItem key={a.id} acc={a} selected={a.id === selected.id} onSelect={onSelectId} nowMs={nowMs} />
              ))}
            </div>
          </section>
          <section className="card" aria-label="System status">
            <div className="card-head"><h3>System</h3></div>
            <SystemHealth stats={stats} live={live} vertical />
          </section>
        </aside>
        <div style={{ minWidth: 0 }}>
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
    </div>
  );
}

export { TONE };
