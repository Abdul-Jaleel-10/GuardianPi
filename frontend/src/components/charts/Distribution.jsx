import React from 'react';
import './charts.css';

function Legend({ segments }) {
  return (
    <ul className="ch-list">
      {segments.map((s) => (
        <li key={s.key} className={`ch-row ch-t-${s.tone}`}>
          <i aria-hidden="true" />
          <span className="lbl">{s.label}</span>
          <b>{s.value}</b>
        </li>
      ))}
    </ul>
  );
}

const summarize = (segments, total, noun) =>
  `${total} ${noun}: ${segments.map((s) => `${s.value} ${s.label.toLowerCase()}`).join(', ')}`;

/** Ring chart with the total in the centre and a legend that doubles as the text alternative. */
export function Donut({ segments, centerLabel, noun = 'incidents', size = 92, thickness = 11 }) {
  const live = segments.filter((s) => s.value > 0);
  const total = live.reduce((a, s) => a + s.value, 0);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const gap = live.length > 1 ? 2.5 : 0;
  const arcs = live.reduce((list, s) => {
    const start = list.length ? list[list.length - 1].end : 0;
    return [...list, { ...s, start, end: start + (s.value / total) * c }];
  }, []);
  return (
    <div className="ch-dist" style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
      <div className="ch-donut" style={{ width: size, height: size }} role="img" aria-label={summarize(live, total, noun)}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" focusable="false">
          <circle className="track" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={thickness} />
          {arcs.map((s) => {
            const len = Math.max(0, (s.value / total) * c - gap);
            return (
              <circle
                key={s.key} className={`arc ch-t-${s.tone}`} cx={size / 2} cy={size / 2} r={r} strokeWidth={thickness}
                strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-s.start}
              />
            );
          })}
        </svg>
        <div className="ch-donut-center"><b>{total}</b><span>{centerLabel}</span></div>
      </div>
      <Legend segments={live} />
    </div>
  );
}

/** Horizontal segmented bar with a legend. */
export function SegmentBar({ segments, noun = 'incidents' }) {
  const live = segments.filter((s) => s.value > 0);
  const total = live.reduce((a, s) => a + s.value, 0);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className={`ch-segbar ${total ? '' : 'empty'}`} role="img" aria-label={total ? summarize(live, total, noun) : `No ${noun}`}>
        {live.map((s) => <i key={s.key} className={`ch-t-${s.tone}`} style={{ flexGrow: s.value, flexBasis: 0 }} />)}
      </div>
      <Legend segments={live} />
    </div>
  );
}
