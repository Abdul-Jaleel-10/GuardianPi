import React from 'react';
import { ShieldAlert, Activity, Image as ImageIcon, History, FileText, Play, Cpu } from 'lucide-react';

export default function Header({
  activeTab,
  setActiveTab,
  systemStatus,
  esp32Online,
  onSimulateClick
}) {
  const isBackendOnline = systemStatus === 'ONLINE';

  return (
    <header className="header-wrapper">
      <div className="header-container">
        {/* Brand Section */}
        <div className="brand-section">
          <div className="brand-icon-box">
            <ShieldAlert size={24} color="#ffffff" />
          </div>
          <div className="brand-titles">
            <div className="brand-name">
              GuardianPi
              <span className="brand-badge">IOT-V2</span>
            </div>
            <div className="brand-subtitle">
              Smart Motorcycle Safety &amp; Emergency Telemetry System
            </div>
          </div>
        </div>

        {/* Nav Tabs */}
        <nav className="nav-tabs">
          <button
            className={`nav-tab-btn ${activeTab === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveTab('dashboard')}
          >
            <Activity size={16} />
            Dashboard
          </button>
          <button
            className={`nav-tab-btn ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => setActiveTab('history')}
          >
            <History size={16} />
            Accidents
          </button>
          <button
            className={`nav-tab-btn ${activeTab === 'gallery' ? 'active' : ''}`}
            onClick={() => setActiveTab('gallery')}
          >
            <ImageIcon size={16} />
            Gallery
          </button>
          <button
            className={`nav-tab-btn ${activeTab === 'logs' ? 'active' : ''}`}
            onClick={() => setActiveTab('logs')}
          >
            <FileText size={16} />
            Logs
          </button>
        </nav>

        {/* Header Right Actions */}
        <div className="header-actions">
          <button
            className="btn-simulate"
            onClick={onSimulateClick}
            title="Simulate 5-Image Accident Burst (Does not send real SMS by default)"
          >
            <Play size={13} fill="#ef4444" />
            Simulate Accident
          </button>

          <div
            className={`status-pill ${esp32Online ? '' : 'offline'}`}
            title="Physical ESP32-CAM heartbeat status"
          >
            <Cpu size={13} />
            {esp32Online ? 'ESP32 ONLINE' : 'ESP32 OFFLINE'}
          </div>

          <div className={`status-pill ${isBackendOnline ? '' : 'offline'}`} title="Flask Backend API status">
            <span className={`pulse-dot ${isBackendOnline ? '' : 'danger'}`}></span>
            {isBackendOnline ? 'API ONLINE' : 'API OFFLINE'}
          </div>
        </div>
      </div>
    </header>
  );
}
