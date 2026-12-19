import React, { useMemo, useState } from 'react';
import { Cpu, RefreshCw } from 'lucide-react';
import { PageHeader } from '../components/kit';
import { Banner } from '../components/ui';
import { buildTopology, STATE_META } from '../components/topology/model';
import TopologyDiagram, { StateGlyph } from '../components/topology/TopologyDiagram';
import { TopologyLegend, NodeInspector, StatusRegister } from '../components/topology/TopologyRegister';
import { HardwarePanel, CompanionPanel } from '../components/devices/Panels';
import ConfigCenter from '../components/devices/ConfigCenter';
import './devices.css';

const SUMMARY = [
  { id: 'bike', label: 'Motorcycle unit' },
  { id: 'phone', label: "Rider's phone" },
  { id: 'backend', label: 'Backend' },
  { id: 'gateway', label: 'Public gateway' }
];

export default function DevicesPage({ ctx }) {
  const { stats, live, backendOnline, isRemote, accidents, handlers, syncText } = ctx;
  const [selected, setSelected] = useState(null);
  const [verify, setVerify] = useState(null);
  const [tunnelUrl, setTunnelUrl] = useState('');

  // Rebuilt on every poll: cheap, and the page keeps no animation or selection state inside it.
  const model = useMemo(
    () => buildTopology({ stats, live, backendOnline, isRemote, verify, accidents }),
    [stats, live, backendOnline, isRemote, verify, accidents]
  );

  return (
    <div className="dv-page stack-lg">
      <PageHeader
        icon={Cpu}
        eyebrow="System"
        title="Device Monitoring"
        description="How the motorcycle unit, the rider's phone, the backend and the emergency services are connected, and how each one is known to be working."
        actions={(
          <button type="button" className="btn btn-secondary" onClick={() => handlers.refresh(true)}>
            <RefreshCw size={16} aria-hidden="true" /> Refresh
          </button>
        )}
      />

      {!backendOnline && (
        <Banner tone="bad">
          <b>The backend is unreachable.</b>{' '}
          {stats
            ? `Everything below is the last cached reading${live?.lastSyncClock ? ` from ${live.lastSyncClock}` : ''} and is not verified live. Ages keep counting from that reading.`
            : 'No reading has been received yet, so nothing below can be verified.'}
        </Banner>
      )}
      {isRemote && backendOnline && (
        <Banner tone="info">Remote view. Pairing, public URL and testing tools stay on the computer that runs GuardianPi.</Banner>
      )}

      <ul className="dv-summary" aria-label="Connection summary">
        {SUMMARY.map((s) => {
          const n = model.nodes[s.id];
          const m = STATE_META[n.state];
          return (
            <li key={s.id} className={`dv-sum dv-sum-${n.state}`}>
              <div className="dv-sum-label">{s.label}</div>
              <div className="dv-sum-state"><StateGlyph state={n.state} size={18} light />{m.label}</div>
              <div className="dv-sum-detail">{n.detail}</div>
            </li>
          );
        })}
      </ul>

      <section className="instrument dv-topo" aria-labelledby="dv-topo-title">
        <div className="dv-topo-head">
          <div>
            <div className="dv-topo-eyebrow"><span className="rule-brass" aria-hidden="true" />LIVE SYSTEM TOPOLOGY</div>
            <h2 id="dv-topo-title">From the motorcycle to the people who respond</h2>
            <p>Every status comes from a heartbeat, a GPS fix or a check made on this page. Where the backend does not expose a fact, the node says so. Data: {syncText || 'none yet'}.</p>
          </div>
        </div>
        <div className="dv-topo-scroll" tabIndex={0} role="region" aria-label="Topology diagram, scrolls sideways on narrow screens">
          <TopologyDiagram model={model} selected={selected} onSelect={setSelected} />
        </div>
        <TopologyLegend />
        <NodeInspector model={model} selected={selected} />
        <StatusRegister model={model} selected={selected} onSelect={setSelected} />
      </section>

      <div className="dv-grid">
        <HardwarePanel ctx={ctx} model={model} />
        <CompanionPanel ctx={ctx} model={model} />
      </div>

      <ConfigCenter ctx={ctx} verify={verify} setVerify={setVerify} tunnelUrl={tunnelUrl} setTunnelUrl={setTunnelUrl} />
    </div>
  );
}
