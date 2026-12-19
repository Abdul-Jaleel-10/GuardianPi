import React, { useEffect, useState } from 'react';
import { Menu, ChevronRight, Siren } from 'lucide-react';
import { NAV } from './nav';

function useMinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export default function AppHeader({ page, connectivity, activeCount, syncText, onOpenMenu, onNavigate }) {
  const now = useMinuteClock();
  const item = NAV.find((n) => n.id === page) || NAV[0];
  const date = now.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  const time = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });

  return (
    <header className="app-header">
      <div className="row" style={{ minWidth: 0 }}>
        <button type="button" className="btn btn-icon menu-btn-mobile" onClick={onOpenMenu} aria-label="Open menu"><Menu size={20} /></button>
        <nav className="crumbs" aria-label="Breadcrumb">
          <span className="crumb-parent">GuardianPi</span>
          <ChevronRight size={14} className="crumb-parent" aria-hidden="true" />
          <span className="crumb-parent">{item.group}</span>
          <ChevronRight size={14} className="crumb-parent" aria-hidden="true" />
          <b aria-current="page">{item.label}</b>
        </nav>
      </div>

      <div className="header-end">
        {activeCount > 0 && (
          <a href="/emergency" className="chip bad" onClick={(e) => { e.preventDefault(); onNavigate('emergency'); }}>
            <Siren size={14} aria-hidden="true" />
            {activeCount} active <span className="chip-text-long">{activeCount === 1 ? 'emergency' : 'emergencies'}</span>
          </a>
        )}
        {connectivity.map((c) => (
          <span key={c.id} className={`chip ${c.tone}`} title={c.detail}>
            <span className={`dot ${c.dot || ''}`} aria-hidden="true" />
            <span><span className="chip-text-long">{c.label}: </span>{c.value}</span>
          </span>
        ))}
        <span className="header-divider" aria-hidden="true" />
        <div className="header-clock" aria-label="Current date and time">
          {time}
          <span>{date}{syncText ? `, ${syncText}` : ''}</span>
        </div>
      </div>
    </header>
  );
}
