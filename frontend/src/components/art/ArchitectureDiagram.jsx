import React from 'react';

/**
 * GuardianPi system architecture, drawn from the implemented prototype only.
 *   motorcycle unit -> Wi-Fi -> Flask + SQLite -> Twilio SMS / restricted gateway (Cloudflare Tunnel)
 *   -> emergency contact viewer and remote dashboard;  rider phone -> server.
 * Two compositions are rendered (wide and stacked); CSS container queries pick one.
 * Colours come from CSS custom properties set by `.ab-diagram` so the figure can be re-themed for print.
 */

const NODES = {
  unit: { tag: 'Motorcycle', title: 'Motorcycle unit', sub: 'ESP32-CAM · MPU6050' },
  phone: { tag: 'Rider', title: "Rider's phone", sub: 'Android companion' },
  server: { tag: 'Server', title: 'Flask backend', sub: 'SQLite digital black box', lines: ['15 s cancellation timer', 'Evidence and telemetry store', 'Nearby hospital lookup'], hero: true },
  sms: { tag: 'Alert', title: 'Twilio SMS', sub: 'Message with secure link' },
  gateway: { tag: 'Access', title: 'Restricted gateway', sub: 'Cloudflare Tunnel' },
  contact: { tag: 'Emergency contact', title: 'Incident viewer', sub: 'Read-only secure link' },
  dash: { tag: 'Rider · operator', title: 'Remote dashboard', sub: 'Signed-in access' }
};

const R = 10; // corner radius for routed edges

/** Horizontal, vertical, horizontal elbow with rounded corners. */
function hvh(x1, y1, xm, x2, y2) {
  if (y1 === y2) return `M${x1} ${y1}H${x2}`;
  const d = y2 > y1 ? 1 : -1;
  return `M${x1} ${y1}H${xm - R}Q${xm} ${y1} ${xm} ${y1 + d * R}V${y2 - d * R}Q${xm} ${y2} ${xm + R} ${y2}H${x2}`;
}
/** Vertical, horizontal, vertical elbow with rounded corners. */
function vhv(x1, y1, ym, x2, y2) {
  if (x1 === x2) return `M${x1} ${y1}V${y2}`;
  const d = x2 > x1 ? 1 : -1;
  return `M${x1} ${y1}V${ym - R}Q${x1} ${ym} ${x1 + d * R} ${ym}H${x2 - d * R}Q${x2} ${ym} ${x2} ${ym + R}V${y2}`;
}

const WIDE = {
  viewBox: '0 0 1120 440',
  nodes: {
    unit: { x: 24, y: 48, w: 200, h: 104 },
    phone: { x: 24, y: 288, w: 200, h: 104 },
    server: { x: 336, y: 128, w: 232, h: 184 },
    sms: { x: 650, y: 48, w: 200, h: 104 },
    gateway: { x: 650, y: 288, w: 200, h: 104 },
    contact: { x: 910, y: 48, w: 186, h: 104 },
    dash: { x: 910, y: 288, w: 186, h: 104 }
  },
  edges: [
    { d: hvh(224, 100, 280, 332, 196), label: 'Wi-Fi', lx: 280, ly: 148 },
    { d: hvh(224, 340, 280, 332, 244), label: 'Mobile GPS', lx: 280, ly: 292 },
    { d: hvh(568, 220, 609, 646, 100) },
    { d: hvh(568, 220, 609, 646, 340) },
    { d: hvh(850, 84, 880, 906, 84), label: 'SMS', lx: 880, ly: 66 },
    { d: hvh(850, 316, 880, 906, 128) },
    { d: hvh(850, 364, 880, 906, 364), label: 'Tunnel', lx: 880, ly: 382 }
  ],
  text: { tagDy: 28, titleDy: 54, subDy: 76, linesDy: 100, lineGap: 24 }
};

const TALL = {
  viewBox: '0 0 360 676',
  nodes: {
    unit: { x: 10, y: 10, w: 160, h: 104 },
    phone: { x: 190, y: 10, w: 160, h: 104 },
    server: { x: 10, y: 178, w: 340, h: 152 },
    sms: { x: 10, y: 394, w: 160, h: 104 },
    gateway: { x: 190, y: 394, w: 160, h: 104 },
    contact: { x: 10, y: 562, w: 160, h: 104 },
    dash: { x: 190, y: 562, w: 160, h: 104 }
  },
  edges: [
    { d: vhv(90, 114, 146, 90, 178), label: 'Wi-Fi', lx: 90, ly: 150 },
    { d: vhv(270, 114, 146, 270, 178), label: 'Mobile GPS', lx: 270, ly: 150 },
    { d: vhv(90, 330, 362, 90, 394) },
    { d: vhv(270, 330, 362, 270, 394) },
    { d: vhv(90, 498, 530, 90, 562), label: 'SMS', lx: 90, ly: 530 },
    { d: vhv(230, 498, 530, 130, 562) },
    { d: vhv(270, 498, 530, 270, 562), label: 'Tunnel', lx: 270, ly: 530 }
  ],
  text: { tagDy: 26, titleDy: 52, subDy: 74, linesDy: 100, lineGap: 22 }
};

const ORDER = ['unit', 'phone', 'server', 'sms', 'gateway', 'contact', 'dash'];

function Layout({ cfg, variant }) {
  const { text } = cfg;
  return (
    <svg className={`ab-d ab-d-${variant}`} viewBox={cfg.viewBox} focusable="false" aria-hidden="true">
      <defs>
        <marker id={`ab-arrow-${variant}`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M1 1.5 8.5 5 1 8.5" className="ab-d-arrow" />
        </marker>
      </defs>

      {cfg.edges.map((e, i) => (
        <path key={i} d={e.d} className="ab-d-edge" markerEnd={`url(#ab-arrow-${variant})`} />
      ))}
      {cfg.edges.filter((e) => e.label).map((e, i) => {
        const w = e.label.length * 6.6 + 14;
        return (
          <g key={`l${i}`}>
            <rect x={e.lx - w / 2} y={e.ly - 10} width={w} height="20" rx="10" className="ab-d-chip" />
            <text x={e.lx} y={e.ly + 4} textAnchor="middle" className="ab-d-edge-label">{e.label}</text>
          </g>
        );
      })}

      {ORDER.map((id) => {
        const n = NODES[id];
        const b = cfg.nodes[id];
        return (
          <g key={id} transform={`translate(${b.x} ${b.y})`}>
            <rect width={b.w} height={b.h} rx="12" className={`ab-d-node ${n.hero ? 'hero' : ''}`} />
            <text x="18" y={text.tagDy} className="ab-d-tag">{n.tag}</text>
            <text x="18" y={text.titleDy} className="ab-d-title">{n.title}</text>
            <text x="18" y={text.subDy} className="ab-d-sub">{n.sub}</text>
            {n.lines && (
              <g>
                <line x1="18" x2={b.w - 18} y1={text.linesDy - 14} y2={text.linesDy - 14} className="ab-d-rule" />
                {n.lines.map((l, i) => (
                  <text key={l} x="18" y={text.linesDy + 6 + i * text.lineGap} className="ab-d-line">{l}</text>
                ))}
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export default function ArchitectureDiagram() {
  return (
    <figure className="ab-diagram" role="group" aria-label="System architecture diagram">
      <div className="ab-diagram-stage">
        <Layout cfg={WIDE} variant="wide" />
        <Layout cfg={TALL} variant="tall" />
      </div>
      <figcaption className="ab-diagram-cap">
        <ol>
          <li>The motorcycle unit sends telemetry and five post-impact frames to the server over Wi-Fi; the rider&apos;s phone sends its GPS position.</li>
          <li>After the 15-second window the server asks Twilio to text the emergency contact a secure link, and the rider&apos;s phone places the emergency call over its own SIM.</li>
          <li>The contact&apos;s read-only viewer and the signed-in remote dashboard are reached through the restricted gateway and a Cloudflare tunnel.</li>
        </ol>
      </figcaption>
    </figure>
  );
}
