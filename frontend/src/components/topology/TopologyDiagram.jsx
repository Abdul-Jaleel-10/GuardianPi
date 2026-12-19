import React from 'react';
import { Cpu, Activity, Smartphone, Server, Database, ShieldCheck, Cloud, MessageSquare, Monitor, Eye } from 'lucide-react';
import { MotorcycleIcon } from '../art/MotorcycleArt';
import { STATE_META } from './model';

// Fixed drawing grid (viewBox units). Nodes are 200 x 76.
const NW = 200;
const NH = 76;
const COL = { c1: 126, c3: 626, c4: 876, c5: 1126 };
const ROW = { r1: 112, r2: 242, r3: 372, r4: 506 };

const POS = {
  mpu: [COL.c1, ROW.r1],
  esp32: [COL.c1, ROW.r2],
  phone: [COL.c1, ROW.r4],
  sqlite: [COL.c3, ROW.r1],
  backend: [COL.c3, ROW.r2],
  gateway: [COL.c3, ROW.r3],
  twilio: [COL.c4, ROW.r2],
  tunnel: [COL.c4, ROW.r3],
  dashboard: [COL.c5, ROW.r3],
  viewer: [COL.c5, ROW.r4]
};

const ICONS = {
  mpu: Activity,
  esp32: Cpu,
  phone: Smartphone,
  sqlite: Database,
  backend: Server,
  gateway: ShieldCheck,
  twilio: MessageSquare,
  tunnel: Cloud,
  dashboard: Monitor,
  viewer: Eye
};

const FRAMES = [
  { id: 'unit', x: 14, y: 28, w: 224, h: 272, caption: 'MOTORCYCLE' },
  { id: 'phone', x: 14, y: 434, w: 224, h: 126, caption: "RIDER'S PHONE" },
  { id: 'host', x: 514, y: 28, w: 224, h: 404, caption: 'GUARDIANPI HOST' },
  { id: 'ext', x: 764, y: 174, w: 224, h: 258, caption: 'EXTERNAL SERVICES' },
  { id: 'dest', x: 1014, y: 296, w: 224, h: 264, caption: 'DESTINATIONS' }
];

// Connection geometry: [path, label x, label y, anchor]
const LINK_GEO = {
  'mpu-esp32': { d: 'M126 150V204', lx: 136, ly: 182, anchor: 'start' },
  'esp32-backend': { d: 'M226 242H526', lx: 376, ly: 230, anchor: 'middle', sub: 'heartbeats and crash photos' },
  'backend-sqlite': { d: 'M626 204V150', lx: 636, ly: 181, anchor: 'start' },
  'backend-twilio': { d: 'M726 242H776', lx: 751, ly: 230, anchor: 'middle' },
  'gateway-backend': { d: 'M626 334V280', lx: 636, ly: 311, anchor: 'start' },
  'tunnel-gateway': { d: 'M776 372H726', lx: 751, ly: 360, anchor: 'middle' },
  'phone-tunnel': { d: 'M226 506H830V410', lx: 528, ly: 494, anchor: 'middle' },
  'tunnel-dashboard': { d: 'M976 372H1026', lx: 1001, ly: 360, anchor: 'middle' },
  'tunnel-viewer': { d: 'M922 410V506H1026', lx: 932, ly: 460, anchor: 'start' }
};

const DASH = {
  online: undefined,
  derived: undefined,
  stale: '7 5',
  offline: '2 6',
  unverified: '3 7',
  not_configured: '1 8'
};

/** Glyph drawn inside a 24 x 24 box centred on 0,0. Shape differs per state so colour is never the only cue. */
function Glyph({ state, bg = '#17212e', light = false }) {
  const meta = STATE_META[state] || STATE_META.unverified;
  const c = light ? meta.ink : meta.color;
  const filled = state === 'online' || state === 'offline' || state === 'stale';
  return (
    <g aria-hidden="true">
      <circle r="11" fill={filled ? c : bg} stroke={c} strokeWidth="1.6" strokeDasharray={state === 'not_configured' ? '2.5 2.5' : undefined} />
      {state === 'online' && <path d="M-4.5 0.5 -1.5 3.5 4.5 -3" fill="none" stroke={bg} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
      {state === 'offline' && <path d="M-3.5 -3.5 3.5 3.5M3.5 -3.5-3.5 3.5" fill="none" stroke={bg} strokeWidth="2" strokeLinecap="round" />}
      {state === 'stale' && <path d="M0 -4.5V0l3 2" fill="none" stroke={bg} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}
      {state === 'unverified' && <text y="4.4" textAnchor="middle" fontSize="13" fontWeight="700" fill={c} style={{ fontFamily: 'var(--font)' }}>?</text>}
      {state === 'not_configured' && <path d="M-4 0H4" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" />}
      {state === 'derived' && <circle r="3" fill={c} />}
    </g>
  );
}

export function StateGlyph({ state, size = 18, light = false }) {
  return (
    <svg width={size} height={size} viewBox="-12 -12 24 24" focusable="false" aria-hidden="true">
      <Glyph state={state} bg={light ? '#ffffff' : '#17212e'} light={light} />
    </svg>
  );
}

function Node({ node, selected, dim, onSelect }) {
  const [cx, cy] = POS[node.id];
  const x = cx - NW / 2;
  const y = cy - NH / 2;
  const Icon = ICONS[node.id];
  const meta = STATE_META[node.state] || STATE_META.unverified;
  const toggle = () => onSelect(selected ? null : node.id);
  return (
    <g
      className={`dv-node${selected ? ' is-selected' : ''}${dim ? ' is-dim' : ''}`}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${node.name}: ${meta.label}. ${node.detail}. Press to ${selected ? 'hide' : 'show'} how this status is determined.`}
      onClick={toggle}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
      }}
    >
      <title>{`${node.name} — ${meta.label}. ${node.detail}`}</title>
      <rect className="dv-node-box" x={x} y={y} width={NW} height={NH} rx="10" />
      <rect x={x} y={y + 12} width="3" height={NH - 24} rx="1.5" fill={meta.color} />
      <g transform={`translate(${x + 16} ${cy - 18})`} className="dv-node-icon">
        <rect width="36" height="36" rx="8" className="dv-node-iconbox" />
        <g transform="translate(8 8)"><Icon size={20} strokeWidth={1.7} /></g>
      </g>
      <text className="dv-node-name" x={x + 62} y={cy - 9}>{node.short}</text>
      <text className="dv-node-role" x={x + 62} y={cy + 7}>{node.role}</text>
      <text className="dv-node-state" x={x + 62} y={cy + 24} fill={meta.color}>{node.detailShort || node.detail}</text>
      <g transform={`translate(${x + NW - 4} ${y + 4})`}><Glyph state={node.state} /></g>
    </g>
  );
}

export default function TopologyDiagram({ model, selected, onSelect }) {
  const { nodes, links } = model;
  const touching = selected
    ? new Set(links.filter((l) => l.from === selected || l.to === selected).flatMap((l) => [l.from, l.to]))
    : null;
  const bike = nodes.bike;
  const bikeMeta = STATE_META[bike.state];
  const summary = Object.values(nodes).map((n) => `${n.name}: ${STATE_META[n.state].label}`).join('. ');

  return (
    <svg className="dv-topo-svg" viewBox="0 0 1260 580" role="group" aria-label={`System topology diagram. ${summary}. The same information is listed in the status register below.`} focusable="false">
      {FRAMES.map((f) => (
        <g key={f.id} aria-hidden="true">
          <rect className="dv-frame" x={f.x} y={f.y} width={f.w} height={f.h} rx="14" />
          {f.id !== 'unit' && <text className="dv-frame-caption" x={f.x + 16} y={f.y + 21}>{f.caption}</text>}
        </g>
      ))}

      {/* Motorcycle unit header doubles as a selectable node */}
      <g
        className={`dv-node dv-unit${selected === 'bike' ? ' is-selected' : ''}`}
        role="button"
        tabIndex={0}
        aria-pressed={selected === 'bike'}
        aria-label={`Motorcycle unit: ${bikeMeta.label}. ${bike.detail}. Press to show how this status is determined.`}
        onClick={() => onSelect(selected === 'bike' ? null : 'bike')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(selected === 'bike' ? null : 'bike'); }
        }}
      >
        <title>{`Motorcycle unit — ${bikeMeta.label}. ${bike.detail}`}</title>
        <rect className="dv-unit-hit" x="14" y="28" width="224" height="40" rx="14" />
        <g transform="translate(30 37)" className="dv-node-icon"><MotorcycleIcon size={22} strokeWidth={1.6} /></g>
        <text className="dv-frame-caption" x="60" y="53">MOTORCYCLE UNIT</text>
        <g transform="translate(218 48)"><Glyph state={bike.state} /></g>
      </g>

      {/* Connections */}
      <g>
        {links.map((l) => {
          const g = LINK_GEO[l.id];
          const meta = STATE_META[l.state];
          const dim = selected && l.from !== selected && l.to !== selected;
          return (
            <g key={l.id} className={`dv-link${dim ? ' is-dim' : ''}`}>
              <path d={g.d} fill="none" stroke={meta.color} strokeWidth={l.state === 'online' ? 1.8 : 1.4} strokeDasharray={DASH[l.state]} strokeLinecap="round" strokeLinejoin="round" opacity={l.state === 'derived' ? 0.7 : 0.9} />
              {l.animated && <path key={`${l.id}-flow`} className="dv-flow" d={g.d} fill="none" stroke="#e9fff6" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="3 17" opacity="0.9" />}
              <text className="dv-link-label" x={g.lx} y={g.ly} textAnchor={g.anchor}>{l.label}</text>
              {g.sub && <text className="dv-link-label dv-link-sub" x={g.lx} y={g.ly + 30} textAnchor={g.anchor}>{g.sub}</text>}
            </g>
          );
        })}
      </g>

      {Object.keys(POS).map((id) => (
        <Node key={id} node={nodes[id]} selected={selected === id} dim={Boolean(touching) && !touching.has(id)} onSelect={onSelect} />
      ))}
    </svg>
  );
}
