import React, { useState } from 'react';
import { STATE_META, STATE_ORDER } from './model';
import { StateGlyph } from './TopologyDiagram';

export function TopologyLegend() {
  return (
    <div className="dv-legend" role="group" aria-label="Legend">
      <ul className="dv-legend-list">
        {STATE_ORDER.map((s) => (
          <li key={s}>
            <StateGlyph state={s} size={16} />
            <span><b>{STATE_META[s].label}</b> <span className="dv-legend-note">{STATE_META[s].meaning}</span></span>
          </li>
        ))}
      </ul>
      <p className="dv-legend-flow">
        <svg width="34" height="8" viewBox="0 0 34 8" aria-hidden="true" focusable="false">
          <path d="M1 4H33" stroke="#4fd1a0" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          <path className="dv-flow" d="M1 4H33" stroke="#e9fff6" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="3 17" fill="none" />
        </svg>
        Moving dashes appear only on a connection whose two ends are both verified live. They never imitate traffic.
      </p>
    </div>
  );
}

/** What the selected node is, why it has this status, and which connections touch it. */
export function NodeInspector({ model, selected }) {
  if (!selected) {
    return <p className="dv-inspector dv-inspector-empty">Select a node to see exactly how its status is determined.</p>;
  }
  const n = model.nodes[selected];
  const meta = STATE_META[n.state];
  const touching = model.links.filter((l) => l.from === selected || l.to === selected);
  return (
    <div className="dv-inspector" aria-live="polite">
      <div className="dv-inspector-head">
        <StateGlyph state={n.state} size={20} />
        <h3>{n.name}</h3>
        <span className="dv-inspector-state">{meta.label}</span>
      </div>
      <p className="dv-inspector-detail">{n.detail}</p>
      <dl className="dv-inspector-kv">
        <dt>How this is determined</dt>
        <dd>{n.basis}</dd>
        {touching.length > 0 && (
          <>
            <dt>Connections</dt>
            <dd>
              <ul>
                {touching.map((l) => (
                  <li key={l.id}>
                    {model.nodes[l.from].short} to {model.nodes[l.to].short}: <b>{STATE_META[l.state].label}</b>
                    {l.animated ? ' (both ends verified live)' : ''}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}

/** The accessible text alternative: the same statuses as the drawing, in a list. */
export function StatusRegister({ model, selected, onSelect }) {
  // Open by default only on narrow screens, where the drawing needs sideways scrolling.
  const [startOpen] = useState(() => typeof window !== 'undefined' && window.innerWidth < 900);
  return (
    <details className="dv-register" open={startOpen}>
      <summary>Status register <span className="dv-register-sub">Text view of the same statuses</span></summary>
      <div className="dv-register-body">
        <h3 className="dv-register-h">Components</h3>
        <ul className="dv-reg-list">
          {model.order.map((id) => {
            const n = model.nodes[id];
            const meta = STATE_META[n.state];
            return (
              <li key={id} className={`dv-reg-row${selected === id ? ' is-selected' : ''}`}>
                <button type="button" className="dv-reg-name" onClick={() => onSelect(selected === id ? null : id)} aria-pressed={selected === id}>
                  {n.name}
                </button>
                <span className="dv-reg-state"><StateGlyph state={n.state} size={16} /> {meta.label}</span>
                <span className="dv-reg-detail">{n.detail}</span>
              </li>
            );
          })}
        </ul>
        <h3 className="dv-register-h">Connections</h3>
        <ul className="dv-reg-list">
          {model.links.map((l) => (
            <li key={l.id} className="dv-reg-row dv-reg-link">
              <span className="dv-reg-name dv-reg-linkname">{model.nodes[l.from].short} to {model.nodes[l.to].short}</span>
              <span className="dv-reg-state"><StateGlyph state={l.state} size={16} /> {STATE_META[l.state].label}</span>
              <span className="dv-reg-detail">{l.note}{l.animated ? ' · both ends verified live' : ''}</span>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
