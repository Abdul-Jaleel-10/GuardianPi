import React from 'react';
import {
  AlertTriangle,
  Camera,
  MessageSquare,
  Activity,
  ChevronRight,
  History,
  FileText,
  AlertOctagon,
  Cpu,
  Hospital,
  MapPin,
  ExternalLink,
  RefreshCw,
  Info,
  FlaskConical
} from 'lucide-react';
import StatCard from '../components/StatCard';
import AccidentCard from '../components/AccidentCard';

function formatAvail(val) {
  if (val === true) return { label: 'Available', cls: 'success' };
  if (val === false) return { label: 'Unavailable', cls: 'danger' };
  return { label: 'Not Reported', cls: 'muted' };
}

export default function DashboardPage({
  stats,
  accidents = [],
  logs = [],
  hospitalsData,
  hospitalsLoading,
  onRefreshHospitals,
  onSelectAccident,
  onImageClick,
  onCancelAlert,
  onSendSos,
  onAcknowledge,
  onAssistanceArranged,
  onResolveAccident,
  onViewAllAccidents,
  onViewAllLogs
}) {
  const latestAccident = stats?.latest_accident || accidents[0] || null;
  const dev = stats?.device_status || {};
  const camState = formatAvail(dev.camera_available);
  const mpuState = formatAvail(dev.mpu_available);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      {/* 4 Stat Cards */}
      <div className="stat-grid">
        <StatCard
          title="Total Accidents"
          value={stats?.total_accidents ?? accidents.length}
          subtext={`${stats?.hardware_accidents ?? 0} hardware | ${stats?.simulated_accidents ?? 0} simulated`}
          icon={AlertTriangle}
          color="red"
        />
        <StatCard
          title="Images Captured"
          value={stats?.total_images ?? 0}
          subtext="ESP32-CAM digital black box frames"
          icon={Camera}
          color="blue"
        />
        <StatCard
          title="SMS Alerts"
          value={stats?.total_alerts ?? 0}
          subtext="Submitted / Delivered Twilio SOS"
          icon={MessageSquare}
          color="amber"
        />
        <StatCard
          title="ESP32 Hardware"
          value={dev.esp32_online ? 'ONLINE' : 'OFFLINE'}
          subtext={dev.esp32_online ? `Last seen: ${dev.last_communication}` : (dev.reason || 'Awaiting device heartbeat')}
          icon={Activity}
          color={dev.esp32_online ? 'green' : 'red'}
        />
      </div>

      {/* Device Connectivity & Telemetry Monitor */}
      <div className="section-card">
        <div className="section-title-bar" style={{ marginBottom: '0.9rem' }}>
          <h3 className="section-title">
            <Cpu size={18} color="#0ea5e9" />
            ESP32-CAM Connectivity &amp; Hardware Monitor
          </h3>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span className={`badge-pill ${stats?.backend_connected ? 'success' : 'danger'}`}>
              Backend API: {stats?.backend_connected ? 'CONNECTED' : 'UNREACHABLE'}
            </span>
            <span className={`badge-pill ${dev.esp32_online ? 'success' : 'danger'}`}>
              ESP32 Device: {dev.esp32_online ? 'ONLINE' : 'OFFLINE'}
            </span>
          </div>
        </div>

        <div className="device-status-grid">
          <div className="device-metric-box">
            <span className="device-metric-label">Device ID</span>
            <span className="device-metric-value">{dev.device_id || 'ESP32-CAM-01'}</span>
          </div>
          <div className="device-metric-box">
            <span className="device-metric-label">Last Communication</span>
            <span className="device-metric-value">{dev.last_communication || 'Never'}</span>
          </div>
          <div className="device-metric-box">
            <span className="device-metric-label">Last Image Upload</span>
            <span className="device-metric-value">{dev.last_image_upload || 'Never'}</span>
          </div>
          <div className="device-metric-box">
            <span className="device-metric-label">Camera Status</span>
            <span className={`badge-pill ${camState.cls}`}>{camState.label}</span>
          </div>
          <div className="device-metric-box">
            <span className="device-metric-label">MPU6050 Sensor</span>
            <span className={`badge-pill ${mpuState.cls}`}>{mpuState.label}</span>
          </div>
          <div className="device-metric-box">
            <span className="device-metric-label">Wi-Fi RSSI</span>
            <span className="device-metric-value">
              {dev.wifi_rssi != null ? `${dev.wifi_rssi} dBm` : 'N/A'}
            </span>
          </div>
        </div>
      </div>

      {/* Recent Accident Spotlight */}
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.85rem' }}>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', color: '#fff', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <AlertOctagon size={20} color="#ef4444" />
            Recent Accident Spotlight
          </h2>
          <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
            Auto-polling every 2s
          </span>
        </div>

        <AccidentCard
          accident={latestAccident}
          onSelectAccident={onSelectAccident}
          onImageClick={onImageClick}
          onCancelAlert={onCancelAlert}
          onSendSos={onSendSos}
          onAcknowledge={onAcknowledge}
          onAssistanceArranged={onAssistanceArranged}
          onResolveAccident={onResolveAccident}
        />
      </div>

      {/* Two Column Grid: Recent Incidents Table & Live Event Stream */}
      <div className="dashboard-columns">
        {/* Left: Recent Incidents */}
        <div className="section-card">
          <div className="section-title-bar">
            <h3 className="section-title">
              <History size={18} color="#ef4444" />
              Incident Records
            </h3>
            <button
              className="btn-secondary"
              style={{ fontSize: '0.75rem', padding: '0.35rem 0.7rem' }}
              onClick={onViewAllAccidents}
            >
              View All ({accidents.length})
              <ChevronRight size={13} />
            </button>
          </div>

          {accidents.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem 1rem', color: 'var(--text-muted)' }}>
              No accidents recorded yet.
            </div>
          ) : (
            <div className="table-responsive">
              <table className="custom-table">
                <thead>
                  <tr>
                    <th>Incident ID</th>
                    <th>Time</th>
                    <th>Impact</th>
                    <th>SMS</th>
                    <th>Response</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {accidents.slice(0, 6).map((acc) => (
                    <tr key={acc.id} style={{ cursor: 'pointer' }} onClick={() => onSelectAccident(acc.id)}>
                      <td>
                        <span className="table-accident-id" style={{ fontSize: '0.8rem' }}>
                          {acc.incident_id || `#${String(acc.id).padStart(3, '0')}`}
                        </span>
                        {acc.is_simulated && (
                          <span className="badge-pill warning" style={{ fontSize: '0.6rem', padding: '0.1rem 0.4rem', marginTop: '0.2rem' }}>
                            <FlaskConical size={10} />
                            SIMULATED
                          </span>
                        )}
                      </td>
                      <td>
                        <div style={{ fontSize: '0.78rem', fontWeight: '500' }}>
                          {acc.timestamp ? acc.timestamp.split(' ')[0] : 'N/A'}
                        </div>
                        <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                          {acc.timestamp ? acc.timestamp.split(' ')[1] : ''}
                        </div>
                      </td>
                      <td style={{ fontSize: '0.78rem', fontFamily: 'var(--font-mono)' }}>
                        {acc.accel_g != null ? `${Number(acc.accel_g).toFixed(2)} g` : 'Legacy'}
                      </td>
                      <td>
                        <span
                          className={`badge-pill ${
                            acc.sms_status === 'DELIVERED' || acc.sms_status === 'SENT'
                              ? 'success'
                              : acc.sms_status === 'SUBMITTED' || acc.sms_status === 'PENDING'
                              ? 'warning'
                              : acc.sms_status === 'CANCELLED' || acc.sms_status === 'SKIPPED_SIMULATION'
                              ? 'muted'
                              : 'danger'
                          }`}
                          style={{ fontSize: '0.65rem' }}
                        >
                          {acc.sms_status}
                        </span>
                      </td>
                      <td>
                        <span className="badge-pill muted" style={{ fontSize: '0.65rem' }}>
                          {acc.response_status || 'UNACKNOWLEDGED'}
                        </span>
                      </td>
                      <td>
                        <button
                          className="btn-icon"
                          style={{ width: '28px', height: '28px' }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectAccident(acc.id);
                          }}
                          title="View Full Details"
                        >
                          <ChevronRight size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right: Live Event Logs Stream */}
        <div className="section-card">
          <div className="section-title-bar">
            <h3 className="section-title">
              <FileText size={18} color="#0ea5e9" />
              Live Sensor &amp; Telemetry Feed
            </h3>
            <button
              className="btn-secondary"
              style={{ fontSize: '0.75rem', padding: '0.35rem 0.7rem' }}
              onClick={onViewAllLogs}
            >
              Full Log ({logs.length})
              <ChevronRight size={13} />
            </button>
          </div>

          <div style={{ maxHeight: '340px', overflowY: 'auto', paddingRight: '0.5rem' }}>
            <div className="timeline-container">
              {logs.slice(0, 8).map((log) => {
                let dotClass = 'info';
                if (log.status === 'danger' || log.status === 'error' || log.event_type.includes('ACCIDENT')) dotClass = 'danger';
                else if (log.status === 'warning' || log.event_type.includes('BUZZER') || log.event_type.includes('COUNTDOWN')) dotClass = 'warning';
                else if (log.status === 'success' || log.event_type.includes('SMS')) dotClass = 'success';

                return (
                  <div key={log.id} className="timeline-item">
                    <span className={`timeline-dot ${dotClass}`}></span>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', gap: '0.35rem', alignItems: 'center' }}>
                        <span className={`badge-pill ${dotClass}`} style={{ fontSize: '0.65rem', padding: '0.15rem 0.45rem' }}>
                          {log.event_type}
                        </span>
                        {log.source && (
                          <span className="badge-pill muted" style={{ fontSize: '0.6rem', padding: '0.1rem 0.4rem' }}>
                            {log.source}
                          </span>
                        )}
                      </div>
                      <span className="timeline-time">{log.timestamp}</span>
                    </div>
                    <p className="timeline-desc" style={{ fontSize: '0.8rem', marginTop: '0.2rem' }}>
                      {log.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Two Column Grid: Nearby Hospitals & Prototype Architecture Scope */}
      <div className="dashboard-columns">
        {/* Nearby Hospitals (OSM Overpass) */}
        <div className="section-card">
          <div className="section-title-bar">
            <h3 className="section-title">
              <Hospital size={18} color="#10b981" />
              Nearby Hospitals (OpenStreetMap Overpass)
            </h3>
            <button
              className="btn-icon"
              onClick={onRefreshHospitals}
              disabled={hospitalsLoading}
              title="Refresh nearby hospitals"
            >
              <RefreshCw size={14} className={hospitalsLoading ? 'spin' : ''} />
            </button>
          </div>

          {hospitalsLoading ? (
            <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem', padding: '1rem 0' }}>
              Querying OpenStreetMap Overpass around preconfigured coordinates...
            </div>
          ) : !hospitalsData || !hospitalsData.available || (hospitalsData.hospitals || []).length === 0 ? (
            <div style={{ color: 'var(--text-secondary)', fontSize: '0.825rem', padding: '0.75rem', background: 'var(--bg-secondary)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
              {hospitalsData?.error || 'No nearby hospitals found in OpenStreetMap Overpass response.'}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              {hospitalsData.hospitals.map((h, i) => (
                <div key={`${h.name}-${i}`} className="hospital-row">
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '0.875rem', color: '#fff' }}>
                      {i + 1}. {h.name}
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                      Approx. straight-line distance: <strong>{h.distance_km} km</strong>
                      {h.address ? ` • ${h.address}` : ''}
                    </div>
                  </div>
                  <a
                    href={h.navigation_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-secondary"
                    style={{ fontSize: '0.75rem', padding: '0.4rem 0.7rem', whiteSpace: 'nowrap' }}
                  >
                    <MapPin size={13} color="#10b981" />
                    Navigate
                    <ExternalLink size={12} />
                  </a>
                </div>
              ))}
            </div>
          )}

          <p style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '0.85rem', lineHeight: 1.45 }}>
            {hospitalsData?.disclaimer ||
              'Approximate straight-line distances via OpenStreetMap Overpass API. No automatic ambulance dispatch or hospital availability verification.'}
          </p>
        </div>

        {/* Prototype Limitations & Proposed Final Product */}
        <div className="section-card">
          <div className="section-title-bar">
            <h3 className="section-title">
              <Info size={18} color="#f59e0b" />
              Prototype Scope &amp; Proposed Final Product
            </h3>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
            <div style={{ background: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
              <div style={{ color: '#fff', fontWeight: 700, marginBottom: '0.25rem' }}>
                Current Proof-of-Concept Prototype (Active)
              </div>
              <p>
                ESP32-CAM AI-Thinker + MPU6050 over Wi-Fi, capturing 5 post-impact JPEG frames, preconfigured static demonstration coordinates ({stats?.demo_location?.location_name || "St. Paul's Block"}), local GPIO 12 buzzer pulse, and Twilio emergency SMS.
              </p>
            </div>

            <div style={{ background: 'var(--bg-secondary)', padding: '0.85rem', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
              <div style={{ color: '#38bdf8', fontWeight: 700, marginBottom: '0.25rem' }}>
                Proposed Final Product Architecture (Roadmap)
              </div>
              <p>
                <strong>Raspberry Pi 5</strong> onboard unit with a continuous <strong>30-second video ring buffer</strong> (15s pre-crash + 15s post-crash), live onboard GPS module, and independent 4G/LTE cellular connectivity. <em>(Not yet implemented in this ESP32-CAM prototype.)</em>
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
