import React, { useEffect, useRef, useState } from 'react';
import { LogOut, Play, Info, ChevronDown } from 'lucide-react';
import { Brand } from './ui';
import { NAV } from './nav';


export default function TopBar({ page, onNavigate, health, activeCount, authUser, isRemote, onDemo, onAbout, onLogout }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const go = (e, item) => {
    e.preventDefault();
    onNavigate(item.id);
  };

  const initial = (authUser?.username || 'Local').slice(0, 1).toUpperCase();

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <a href="/dashboard" className="brand" onClick={(e) => go(e, NAV[0])} aria-label="GuardianPi home">
            <Brand />
          </a>

          <nav className="nav" aria-label="Main">
            {NAV.map((item) => (
              <a
                key={item.id}
                href={item.path}
                className="nav-link"
                aria-current={page === item.id ? 'page' : undefined}
                onClick={(e) => go(e, item)}
              >
                {item.label}
                {item.id === 'live' && activeCount > 0 && <span className="nav-count" aria-label={`${activeCount} active`}>{activeCount}</span>}
              </a>
            ))}
          </nav>

          <div className="topbar-end">
            <a
              href="/monitoring"
              className={`health ${health.tone}`}
              onClick={(e) => go(e, NAV[2])}
              title={health.detail}
            >
              <span className="dot" aria-hidden="true" />
              <span className="health-text">{health.text}</span>
              <span className="sr-only">{health.detail}</span>
            </a>

            <div className="menu-wrap" ref={wrapRef}>
              <button
                type="button"
                className="row"
                style={{ gap: 4 }}
                onClick={() => setOpen((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label="Account menu"
              >
                <span className="avatar" aria-hidden="true">{initial}</span>
                <ChevronDown size={14} aria-hidden="true" style={{ color: 'var(--text-3)' }} />
              </button>
              {open && (
                <div className="menu" role="menu">
                  <div className="menu-head">
                    <div style={{ fontWeight: 650 }}>{authUser?.username || 'Local operator'}</div>
                    <div className="hint">{isRemote ? 'Signed in remotely' : 'Using this computer'}</div>
                  </div>
                  {!isRemote && (
                    <button type="button" role="menuitem" className="menu-item" onClick={() => { setOpen(false); onDemo(); }}>
                      <Play size={16} aria-hidden="true" /> Run a demo incident
                    </button>
                  )}
                  <button type="button" role="menuitem" className="menu-item" onClick={() => { setOpen(false); onAbout(); }}>
                    <Info size={16} aria-hidden="true" /> About GuardianPi
                  </button>
                  {authUser && (
                    <button type="button" role="menuitem" className="menu-item" onClick={() => { setOpen(false); onLogout(); }}>
                      <LogOut size={16} aria-hidden="true" /> Sign out
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <nav className="tabbar" aria-label="Main">
        {NAV.map((item) => {
          const Icon = item.icon;
          return (
            <a
              key={item.id}
              href={item.path}
              className="tab"
              aria-current={page === item.id ? 'page' : undefined}
              onClick={(e) => go(e, item)}
            >
              <Icon size={20} aria-hidden="true" />
              {item.label}
              {item.id === 'live' && activeCount > 0 && <span className="nav-count">{activeCount}</span>}
            </a>
          );
        })}
      </nav>
    </>
  );
}
