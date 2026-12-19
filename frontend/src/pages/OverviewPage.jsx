import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  FlaskConical,
  Siren,
  Camera,
  CheckCircle2,
  MapPin,
  ExternalLink,
  HardDrive,
  UserCheck,
  ArrowRight,
  Wifi,
  Server,
  Clock
} from 'lucide-react';
import { fetchAccidentDetail } from '../services/api';
import {
  computeTimelineMilestones,
  evaluateLiveDeviceSnapshot,
  formatDateTime,
  formatRelativeAge,
  getIncidentOrigin,
  getLocationSourceMeta,
  getResponseTone,
  getRssiQuality,
  getSmsTone
} from '../utils/formatters';

export default function OverviewPage({
  stats,
  accidents = [],
  backendOnline = true,
  nowMs = null,
  onOpenBlackBox,
  onOpenEmergency,
  onAcknowledge,
  busy
}) {
  const activeIncidents = accidents.filter((a) => a.status === 'ACTIVE');
  const activeEmergency =
    stats?.pending_alert ||
    activeIncidents[0] ||
    null;

  const timelineTargetId =
    activeEmergency?.id ||
    accidents.find((a) => !a.is_simulated)?.id ||
    accidents[0]?.id ||
    null;

  const [timelineDetail, setTimelineDetail] = useState(null);

  useEffect(() => {
    if (!timelineTargetId) return;
    let active = true;
    fetchAccidentDetail(timelineTargetId)
      .then((detail) => {
        if (active) setTimelineDetail(detail);
      })
      .catch(() => {
        if (active) setTimelineDetail(null);
      });
    return () => {
      active = false;
    };
  }, [timelineTargetId, accidents.length, activeEmergency?.sms_status, activeEmergency?.response_status]);

  const totalIncidents = stats?.total_accidents ?? accidents.length;
  const hardwareCount =
    stats?.hardware_accidents ?? accidents.filter((a) => !a.is_simulated).length;
  const simulatedCount =
    stats?.simulated_accidents ?? accidents.filter((a) => a.is_simulated).length;
  const activeCount = activeIncidents.length;
  const totalImages = stats?.total_images ?? 0;
  const confirmedDeliveries = accidents.filter((a) => a.sms_status === 'DELIVERED').length;

  const dev = stats?.device_status || {};
  const liveState = evaluateLiveDeviceSnapshot(stats, backendOnline, nowMs);
  const rssiInfo = getRssiQuality(dev.wifi_rssi);
  const milestones = timelineDetail
    ? computeTimelineMilestones(timelineDetail, timelineDetail.timeline || [])
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
      {/* 6 Summary Statistic Cards */}
      <div className="stats-grid-6">
        <div className="stat-tile">
          <div className="stat-tile-top">
            <span className="stat-tile-label">Total Incidents</span>
            <AlertTriangle size={16} color="#94A3B8" />
          </div>
          <div className="stat-tile-value">{totalIncidents}</div>
          <div className="stat-tile-meta">Recorded in SQLite</div>
        </div>

        <div className="stat-tile">
          <div className="stat-tile-top">
            <span className="stat-tile-label">Hardware</span>
            <Cpu size={16} color="#38BDF8" />
          </div>
          <div className="stat-tile-value" style={{ color: '#38BDF8' }}>{hardwareCount}</div>
          <div className="stat-tile-meta">Physical ESP32 triggers</div>
        </div>

        <div className="stat-tile">
          <div className="stat-tile-top">
            <span className="stat-tile-label">Simulated</span>
            <FlaskConical size={16} color="#F59E0B" />
          </div>
          <div className="stat-tile-value" style={{ color: '#F59E0B' }}>{simulatedCount}</div>
          <div className="stat-tile-meta">Demo / test bursts</div>
        </div>

        <div className="stat-tile" style={{ borderColor: activeCount > 0 ? 'var(--color-emergency-border)' : undefined }}>
          <div className="stat-tile-top">
            <span className="stat-tile-label">Active Emergencies</span>
            <Siren size={16} color={activeCount > 0 ? '#EF4444' : '#10B981'} />
          </div>
          <div className="stat-tile-value" style={{ color: activeCount > 0 ? '#EF4444' : '#10B981' }}>
            {activeCount}
          </div>
          <div className="stat-tile-meta">{activeCount > 0 ? 'Requires operator review' : 'All clear'}</div>
        </div>

        <div className="stat-tile">
          <div className="stat-tile-top">
            <span className="stat-tile-label">Evidence Frames</span>
            <Camera size={16} color="#38BDF8" />
          </div>
          <div className="stat-tile-value">{totalImages}</div>
          <div className="stat-tile-meta">Stored JPEG captures</div>
        </div>

        <div className="stat-tile">
          <div className="stat-tile-top">
            <span className="stat-tile-label">SMS Deliveries</span>
            <CheckCircle2 size={16} color="#10B981" />
          </div>
          <div className="stat-tile-value" style={{ color: '#10B981' }}>{confirmedDeliveries}</div>
          <div className="stat-tile-meta">{stats?.total_alerts ?? 0} total dispatched</div>
        </div>
      </div>

      {/* Active Emergency Spotlight */}
      {activeEmergency ? (
        <div className="card card-emergency">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
              <span className="badge danger">
                <Siren size={13} />
                Active Emergency Spotlight
              </span>
              <span className="mono" style={{ fontWeight: 700, fontSize: '1.05rem' }}>
                {activeEmergency.incident_id}
              </span>
              {activeEmergency.is_simulated && (
                <span className="badge warning">
                  <FlaskConical size={12} />
                  SIMULATED
                </span>
              )}
              <span className={`badge ${getSmsTone(activeEmergency.sms_status)}`}>
                SMS: {activeEmergency.sms_status}
              </span>
              <span className={`badge ${getResponseTone(activeEmergency.response_status)}`}>
                Response: {activeEmergency.response_status}
              </span>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => onOpenBlackBox(activeEmergency.id)}
              >
                <HardDrive size={14} />
                View Details
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={busy || activeEmergency.response_status === 'ACKNOWLEDGED' || activeEmergency.response_status === 'ASSISTANCE_ARRANGED'}
                onClick={() => onAcknowledge(activeEmergency.id)}
              >
                <UserCheck size={14} />
                Acknowledge
              </button>
              <button
                type="button"
                className="btn btn-emergency btn-sm"
                onClick={() => onOpenEmergency(activeEmergency.id)}
              >
                Open Emergency Response
                <ArrowRight size={14} />
              </button>
            </div>
          </div>

          <div className="telemetry-grid">
            <div className="telemetry-box">
              <div className="telemetry-label">Timestamp</div>
              <div className="telemetry-value" style={{ fontSize: '0.9rem' }}>
                {formatDateTime(activeEmergency.timestamp).date}
              </div>
              <div className="telemetry-sub mono">{formatDateTime(activeEmergency.timestamp).time}</div>
            </div>

            <div className="telemetry-box">
              <div className="telemetry-label">Vehicle / Device</div>
              <div className="telemetry-value" style={{ fontSize: '0.9rem' }}>
                {activeEmergency.vehicle_id || 'N/A'}
              </div>
              <div className="telemetry-sub mono">{activeEmergency.device_id || 'N/A'}</div>
            </div>

            <div className="telemetry-box">
              <div className="telemetry-label">Acceleration</div>
              <div className="telemetry-value" style={{ color: '#F59E0B' }}>
                {activeEmergency.accel_g != null ? `${Number(activeEmergency.accel_g).toFixed(2)} g` : 'Legacy'}
              </div>
              <div className="telemetry-sub mono">
                {activeEmergency.accel_ms2 != null ? `${Number(activeEmergency.accel_ms2).toFixed(2)} m/s²` : 'No m/s² recorded'}
              </div>
            </div>

            <div className="telemetry-box">
              <div className="telemetry-label">Angular Velocity</div>
              <div className="telemetry-value">
                {activeEmergency.gyro_dps != null ? `${Number(activeEmergency.gyro_dps).toFixed(1)} °/s` : 'N/A'}
              </div>
              <div className="telemetry-sub">MPU6050 gyroscope</div>
            </div>

            <div className="telemetry-box">
              <div className="telemetry-label">Estimated Tilt</div>
              <div className="telemetry-value">
                {activeEmergency.tilt_deg != null ? `${Number(activeEmergency.tilt_deg).toFixed(1)}°` : 'N/A'}
              </div>
              <div className="telemetry-sub">Relative to baseline</div>
            </div>

            <div className="telemetry-box">
              <div className="telemetry-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.35rem' }}>
                <span>Location Snapshot</span>
                <span className={`badge ${getLocationSourceMeta(activeEmergency).tone}`} style={{ padding: '0.08rem 0.4rem', fontSize: '0.62rem' }}>
                  {getLocationSourceMeta(activeEmergency).label}
                </span>
              </div>
              <div className="telemetry-value" style={{ fontSize: '0.88rem' }}>
                {activeEmergency.location_name}
              </div>
              <div className="telemetry-sub">
                {activeEmergency.latitude != null && activeEmergency.longitude != null && activeEmergency.maps_url ? (
                  <a
                    href={activeEmergency.maps_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: 'var(--color-telemetry)', display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}
                  >
                    <MapPin size={11} />
                    {activeEmergency.latitude}, {activeEmergency.longitude}
                    <ExternalLink size={10} />
                  </a>
                ) : (
                  <span style={{ color: 'var(--text-muted)' }}>GPS coordinates unavailable</span>
                )}
                <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                  {getLocationSourceMeta(activeEmergency).detail}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
            <CheckCircle2 size={28} color="#10B981" />
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.98rem' }}>No Active Emergencies</div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                All recorded incidents are resolved or cancelled. Monitoring incoming telemetry.
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenEmergency(null)}>
            Open Emergency Workspace
          </button>
        </div>
      )}

      {/* Middle 2-Column Section: Recent Incidents & Response Timeline */}
      <div className="grid-2">
        {/* Recent Incidents Table */}
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">Recent Incidents</div>
              <div className="card-subtitle">
                {liveState.backendConnected
                  ? 'Latest 6 recorded events across hardware & simulation'
                  : `Cached snapshot${liveState.lastSyncClock ? ` from ${liveState.lastSyncClock}` : ''} — backend offline`}
              </div>
            </div>
          </div>

          {accidents.length === 0 ? (
            <div className="notice-banner">No incidents recorded yet.</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Incident ID</th>
                    <th>Source</th>
                    <th>Impact</th>
                    <th>SMS</th>
                    <th>Response</th>
                  </tr>
                </thead>
                <tbody>
                  {accidents.slice(0, 6).map((acc) => {
                    const origin = getIncidentOrigin(acc);
                    const dt = formatDateTime(acc.timestamp);
                    return (
                      <tr
                        key={acc.id}
                        style={{ cursor: 'pointer' }}
                        onClick={() => onOpenBlackBox(acc.id)}
                      >
                        <td>
                          <div className="mono nowrap" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                            {acc.incident_id}
                          </div>
                          <div className="mono" style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
                            {dt.date} {dt.time}
                          </div>
                        </td>
                        <td>
                          <span className={`badge ${origin === 'SIMULATED' ? 'warning' : origin === 'LEGACY' ? 'muted' : 'info'}`}>
                            {origin}
                          </span>
                        </td>
                        <td className="mono nowrap">
                          {acc.accel_g != null ? `${Number(acc.accel_g).toFixed(2)} g` : 'Legacy'}
                        </td>
                        <td>
                          <span className={`badge ${getSmsTone(acc.sms_status)}`}>{acc.sms_status}</span>
                        </td>
                        <td>
                          <span className={`badge ${getResponseTone(acc.response_status)}`}>
                            {acc.response_status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Emergency Response Timeline (Calculated from Stored Timestamps) */}
        <div className="card">
          <div className="card-header">
            <div>
              <div className="card-title">
                <Clock size={16} color="#38BDF8" />
                Emergency Response Timeline
              </div>
              <div className="card-subtitle">
                {timelineDetail
                  ? `Measured timestamps for ${timelineDetail.incident_id} (elapsed from detection)`
                  : 'Select or trigger an incident to inspect response timing'}
              </div>
            </div>
          </div>

          {milestones.length === 0 ? (
            <div className="notice-banner">No incident timeline available yet.</div>
          ) : (
            <div className="timeline">
              {milestones.map((m) => {
                const dotTone = m.timestamp
                  ? m.key === 'detected'
                    ? 'danger'
                    : m.source === 'OPERATOR_MANUAL'
                      ? 'info'
                      : 'success'
                  : '';
                return (
                  <div key={m.key} className="timeline-node">
                    <span className={`timeline-marker ${dotTone}`} />
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 600, fontSize: '0.82rem', color: m.timestamp ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                        {m.label}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                        {m.elapsed && (
                          <span className="badge info mono" style={{ padding: '0.1rem 0.45rem', fontSize: '0.68rem' }}>
                            {m.elapsed}
                          </span>
                        )}
                        <span className="mono" style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                          {m.timestamp || 'Pending'}
                        </span>
                      </div>
                    </div>
                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                      {m.detail} • <span className="mono" style={{ fontSize: '0.68rem' }}>{m.source}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Compact Device Health Summary Strip */}
      <div className="card">
        <div className="card-header" style={{ marginBottom: '0.75rem' }}>
          <div className="card-title">
            <Cpu size={16} color="#38BDF8" />
            Device Health Summary
          </div>
          <span className="card-subtitle">
            {liveState.backendConnected
              ? `Last communication: ${dev.last_communication ? `${dev.last_communication} (${formatRelativeAge(dev.last_communication)})` : 'Never'}`
              : `Last synced snapshot: ${liveState.lastSyncClock || 'Never'} (Backend Offline)`}
          </span>
        </div>

        <div className="telemetry-grid">
          <div className="telemetry-box">
            <div className="telemetry-label">ESP32-CAM</div>
            <div style={{ marginTop: '0.35rem' }}>
              <span className={`badge ${!liveState.backendConnected ? 'warning' : liveState.esp32Online ? 'success' : 'danger'}`}>
                <span className="status-dot" />
                {!liveState.backendConnected ? 'Unverified (Offline)' : liveState.esp32Online ? 'Online' : 'Offline'}
              </span>
            </div>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-label">Camera Sensor</div>
            <div style={{ marginTop: '0.35rem' }}>
              <span className={`badge ${dev.camera_available === true ? 'success' : dev.camera_available === false ? 'danger' : 'muted'}`}>
                {dev.camera_available === true ? 'Available' : dev.camera_available === false ? 'Unavailable' : 'Not Reported'}
              </span>
            </div>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-label">MPU6050 IMU</div>
            <div style={{ marginTop: '0.35rem' }}>
              <span className={`badge ${dev.mpu_available === true ? 'success' : dev.mpu_available === false ? 'danger' : 'muted'}`}>
                {dev.mpu_available === true ? 'Available' : dev.mpu_available === false ? 'Unavailable' : 'Not Reported'}
              </span>
            </div>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-label" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <Wifi size={12} />
              Wi-Fi RSSI
            </div>
            <div style={{ marginTop: '0.35rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <span className="mono" style={{ fontWeight: 700 }}>
                {dev.wifi_rssi != null ? `${dev.wifi_rssi} dBm` : 'N/A'}
              </span>
              <span className={`badge ${rssiInfo.tone}`}>{rssiInfo.label}</span>
            </div>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-label" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <Server size={12} />
              Backend API
            </div>
            <div style={{ marginTop: '0.35rem' }}>
              <span className={`badge ${liveState.backendConnected ? 'success' : 'danger'}`}>
                {liveState.backendConnected ? 'Connected' : 'Unreachable'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
