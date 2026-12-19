import React from 'react';

/** Page title block used by every workspace page. */
export function PageHeader({ title, description, eyebrow, actions, icon: Icon }) {
  return (
    <div className="page-header">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>
          {Icon && <Icon size={24} aria-hidden="true" style={{ color: 'var(--brass)' }} />}
          {title}
        </h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function SectionHeader({ title, sub, actions, id }) {
  return (
    <div className="section-header">
      <div>
        <h2 id={id}>{title}</h2>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {actions}
    </div>
  );
}

/** One figure with a label. `tone`: '', 'ok', 'bad'. `unavailable` shows a dash and the reason. */
export function Kpi({ label, value, unit, sub, tone = '', icon: Icon, mono = false, unavailable = false }) {
  return (
    <div className={`kpi ${tone}`}>
      <div className="kpi-label">{Icon && <Icon size={15} aria-hidden="true" />}{label}</div>
      <div className={`kpi-value ${mono ? 'mono' : ''}`}>
        {unavailable ? <span className="muted">Unavailable</span> : <>{value}{unit && <small>{unit}</small>}</>}
      </div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}

/** A measured value from the sensors. Pass value=null when it was not recorded. */
export function Metric({ label, value, unit, note }) {
  const missing = value == null || value === '';
  return (
    <div className="metric">
      <div className="metric-label">{label}</div>
      <div className="metric-value">
        {missing ? <span className="muted" style={{ fontFamily: 'var(--font)', fontSize: 'var(--fs-md)' }}>Not recorded</span> : <>{value}{unit && <small>{unit}</small>}</>}
      </div>
      {note && <div className="metric-note">{note}</div>}
    </div>
  );
}

export function Skeleton({ width = '100%', height = 14, style }) {
  return <div className="skeleton" style={{ width, height, ...style }} aria-hidden="true" />;
}

export function Tabs({ tabs, value, onChange, label = 'Sections' }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" className="tab-btn" aria-selected={value === t.id} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function StatusDot({ tone = 'off', live = false, label }) {
  return <span className={`dot ${tone} ${live ? 'live' : ''}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'} />;
}
