import React, { useRef } from 'react';

/**
 * Tabs with the full ARIA pattern (ids, aria-controls, roving tabindex, arrow/Home/End keys).
 * The shared kit Tabs has none of these, so this local wrapper reuses its `.tabs` / `.tab-btn` styles.
 * Panels are always rendered (inactive ones are `hidden`) so typed values and results survive a tab switch.
 */
export default function ConfigTabs({ idBase, tabs, value, onChange, label, children }) {
  const refs = useRef({});
  const onKey = (e, index) => {
    let next = null;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next == null) return;
    e.preventDefault();
    const t = tabs[next];
    onChange(t.id);
    refs.current[t.id]?.focus();
  };
  return (
    <div>
      <div className="tabs" role="tablist" aria-label={label}>
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => { refs.current[t.id] = el; }}
            type="button"
            role="tab"
            id={`${idBase}-tab-${t.id}`}
            aria-controls={`${idBase}-panel-${t.id}`}
            aria-selected={value === t.id}
            tabIndex={value === t.id ? 0 : -1}
            className="tab-btn"
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`${idBase}-panel-${t.id}`}
          aria-labelledby={`${idBase}-tab-${t.id}`}
          hidden={value !== t.id}
          tabIndex={0}
          className="dv-tabpanel"
        >
          {children[t.id]}
        </div>
      ))}
    </div>
  );
}
