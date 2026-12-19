import React from 'react';
import {
  LayoutDashboard,
  Siren,
  HardDrive,
  History,
  Cpu,
  ScrollText,
  Info,
  ShieldAlert,
  PanelLeftClose,
  PanelLeftOpen
} from 'lucide-react';

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'emergency', label: 'Emergency Response', icon: Siren },
  { id: 'blackbox', label: 'Digital Black Box', icon: HardDrive },
  { id: 'history', label: 'Incident History', icon: History },
  { id: 'monitoring', label: 'Device Monitoring', icon: Cpu },
  { id: 'logs', label: 'System Logs', icon: ScrollText },
  { id: 'about', label: 'About GuardianPi', icon: Info }
];

export default function Sidebar({
  activePage,
  onSelectPage,
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
  activeEmergencyCount
}) {
  return (
    <>
      {mobileOpen && (
        <div
          className="sidebar-backdrop"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}
        aria-label="Primary Navigation"
      >
        <div className="sidebar-brand">
          <div className="sidebar-brand-left">
            <div className="brand-mark" aria-hidden="true">
              <ShieldAlert size={19} />
            </div>
            {!collapsed && (
              <div className="brand-text">
                <div className="brand-title">
                  GuardianPi
                  <span className="brand-version">2.0</span>
                </div>
                <div className="brand-tagline">Road Safety Command</div>
              </div>
            )}
          </div>

          <button
            type="button"
            className="sidebar-collapse-btn"
            onClick={onToggleCollapse}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        </div>

        <nav className="sidebar-nav">
          <div className="sidebar-section-label">Operations</div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            const isEmergency = item.id === 'emergency' && activeEmergencyCount > 0;

            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${isActive ? 'active' : ''} ${isEmergency && isActive ? 'emergency-active' : ''}`}
                onClick={() => {
                  onSelectPage(item.id);
                  if (mobileOpen) onCloseMobile();
                }}
                title={collapsed ? item.label : undefined}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon
                  size={18}
                  color={
                    isEmergency
                      ? '#EF4444'
                      : isActive
                        ? '#38BDF8'
                        : 'currentColor'
                  }
                />
                {!collapsed && <span>{item.label}</span>}
                {!collapsed && item.id === 'emergency' && activeEmergencyCount > 0 && (
                  <span className="nav-badge">{activeEmergencyCount}</span>
                )}
              </button>
            );
          })}
        </nav>

        {!collapsed && (
          <div className="sidebar-footer">
            <div style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>
              IIT Madras Hackathon 2027
            </div>
            <div>Theme 03 — Emergency Care</div>
          </div>
        )}
      </aside>
    </>
  );
}
