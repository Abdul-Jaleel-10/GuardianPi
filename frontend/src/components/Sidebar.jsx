import React, { useEffect, useRef, useState } from 'react';
import { PanelLeftClose, PanelLeftOpen, Play, LogOut, X, ChevronsUpDown } from 'lucide-react';
import Logo from './brand/Logo';
import { NAV_GROUPS } from './nav';
import { THEMES, useTheme } from './theme';

export default function Sidebar({
  page, onNavigate, collapsed, onToggle, mobileOpen, onCloseMobile,
  activeCount, healthRows, authUser, isRemote, onDemo, onLogout
}) {
  const [menu, setMenu] = useState(false);
  const theme = useTheme();
  const wrap = useRef(null);

  useEffect(() => {
    if (!menu) return undefined;
    const down = (e) => { if (wrap.current && !wrap.current.contains(e.target)) setMenu(false); };
    const key = (e) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [menu]);

  const go = (e, id) => {
    e.preventDefault();
    onNavigate(id);
    if (mobileOpen) onCloseMobile();
  };

  const name = authUser?.username || 'Local operator';

  return (
    <>
      {mobileOpen && <div className="sb-scrim" onClick={onCloseMobile} aria-hidden="true" />}
      <aside className="sidebar" aria-label="Primary">
        <div className="sb-brand">
          <a href="/dashboard" onClick={(e) => go(e, 'overview')} aria-label="GuardianPi overview" style={{ textDecoration: 'none' }}>
            <Logo size={32} tone={theme.meta.lightSidebar ? 'dark' : 'light'} version />
          </a>
          <button type="button" className="sb-collapse" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} data-tip={collapsed ? 'Expand' : 'Collapse'}>
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
          {mobileOpen && (
            <button type="button" className="sb-collapse" style={{ display: 'grid' }} onClick={onCloseMobile} aria-label="Close menu"><X size={18} /></button>
          )}
        </div>

        <nav className="sb-nav" aria-label="Main">
          {NAV_GROUPS.map((group) => (
            <div key={group.id}>
              <div className="sb-group-label">{group.label}</div>
              <div className="sb-items">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const count = item.id === 'emergency' ? activeCount : 0;
                  return (
                    <a
                      key={item.id}
                      href={item.path}
                      className="sb-link"
                      aria-current={page === item.id ? 'page' : undefined}
                      onClick={(e) => go(e, item.id)}
                      title={collapsed ? item.label : undefined}
                    >
                      <Icon size={18} aria-hidden="true" />
                      <span className="sb-label">{item.label}</span>
                      {count > 0 && <span className="sb-badge" aria-label={`${count} active`}>{count}</span>}
                    </a>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="sb-health" aria-label="System health">
          <h4>System</h4>
          {healthRows.map((r) => (
            <div key={r.id} className="sb-health-row" title={`${r.label}: ${r.value}`}>
              <span className={`dot ${r.tone}`} aria-hidden="true" />
              <span>{r.label}</span>
              <span className="v">{r.value}</span>
              <span className="sr-only">{r.label}: {r.value}</span>
            </div>
          ))}
        </div>

        <div className="sb-user" ref={wrap}>
          <button type="button" className="sb-user-btn" onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu}>
            <span className="avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
            <span className="sb-user-meta">
              <span className="sb-user-name" style={{ display: 'block' }}>{name}</span>
              <span className="sb-user-role" style={{ display: 'block' }}>{isRemote ? 'Remote session' : 'This computer'}</span>
            </span>
            {!collapsed && <ChevronsUpDown size={14} style={{ marginLeft: 'auto', color: '#75839a' }} aria-hidden="true" />}
          </button>
          {menu && (
            <div className="menu up" role="menu" style={{ left: 12, right: 12, minWidth: 0 }}>
              <div className="theme-picker" role="radiogroup" aria-label="Appearance">
                <h4>Appearance</h4>
                <div className="theme-options">
                  {THEMES.map((t) => (
                    <button key={t.id} type="button" role="radio" aria-checked={theme.id === t.id} className="theme-opt" onClick={() => theme.set(t.id)}>
                      <span className="theme-sw" style={{ background: t.colors[0] }} aria-hidden="true"><i style={{ background: t.colors[1] }} /></span>
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
              {!isRemote && (
                <button type="button" role="menuitem" className="menu-item" onClick={() => { setMenu(false); onDemo(); }}>
                  <Play size={16} aria-hidden="true" /> Run a demo incident
                </button>
              )}
              {authUser ? (
                <button type="button" role="menuitem" className="menu-item" onClick={() => { setMenu(false); onLogout(); }}>
                  <LogOut size={16} aria-hidden="true" /> Sign out
                </button>
              ) : (
                <div className="menu-head" style={{ border: 0, margin: 0 }}>
                  <div className="hint">Signed in on this computer. Sign-in is only required for remote access.</div>
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
