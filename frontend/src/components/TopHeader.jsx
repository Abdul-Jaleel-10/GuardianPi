import React, { useEffect, useState } from 'react';
import { Menu, Cpu, Server, Bell, Play, LogOut, ShieldCheck } from 'lucide-react';

export default function TopHeader({
  pageTitle,
  pageSubtitle,
  backendOnline,
  esp32Online,
  activeEmergencyCount,
  pendingCountdownCount,
  isRemoteScope = false,
  authUser = null,
  onLogout,
  onOpenEmergency,
  onOpenSimulate,
  onOpenMobileMenu
}) {
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    })
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setClockText(
        new Date().toLocaleString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false
        })
      );
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <header className="top-header">
      <div className="header-left">
        <button
          type="button"
          className="mobile-menu-btn"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
        >
          <Menu size={18} />
        </button>

        <div style={{ minWidth: 0 }}>
          <h1 className="header-page-title">{pageTitle}</h1>
          {pageSubtitle && <div className="header-page-subtitle">{pageSubtitle}</div>}
        </div>
      </div>

      <div className="header-right">
        <span
          className={`badge badge-hide-xs ${!backendOnline ? 'warning' : esp32Online ? 'success' : 'muted'}`}
          title={
            backendOnline
              ? 'Physical ESP32-CAM heartbeat status'
              : 'Cannot verify ESP32-CAM heartbeat while backend API is unreachable'
          }
        >
          <Cpu size={13} />
          ESP32: {!backendOnline ? 'Unverified' : esp32Online ? 'Online' : 'Offline'}
        </span>

        <span
          className={`badge badge-hide-xs ${backendOnline ? 'success' : 'danger'}`}
          title="Flask Backend API status"
        >
          <Server size={13} />
          API: {backendOnline ? 'Connected' : 'Unreachable'}
        </span>

        <button
          type="button"
          className={`badge ${activeEmergencyCount > 0 ? 'danger' : 'muted'}`}
          onClick={onOpenEmergency}
          title="Open Emergency Response Workspace"
          style={{ cursor: 'pointer' }}
        >
          <Bell size={13} />
          {pendingCountdownCount > 0
            ? `SOS Window (${pendingCountdownCount})`
            : activeEmergencyCount > 0
              ? `${activeEmergencyCount} Active`
              : 'No Active Alert'}
        </button>

        <span className="header-clock" aria-label="Current system time">
          {clockText}
        </span>

        {!isRemoteScope ? (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onOpenSimulate}
            title="Run clearly labelled simulation without sending real SMS by default"
          >
            <Play size={13} />
            Simulate Incident
          </button>
        ) : (
          <span className="badge info badge-hide-xs" title="Authenticated remote dashboard (Scope B)">
            <ShieldCheck size={12} />
            Remote Scope B
          </span>
        )}

        {authUser && onLogout && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onLogout}
            title={`Signed in as ${authUser.username} — Sign out`}
          >
            <LogOut size={13} />
            Sign Out
          </button>
        )}
      </div>
    </header>
  );
}
