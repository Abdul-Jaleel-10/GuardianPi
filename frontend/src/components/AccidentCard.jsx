import React from 'react';
import {
  AlertOctagon,
  MapPin,
  ExternalLink,
  Camera,
  MessageSquare,
  Volume2,
  ChevronRight,
  CheckCircle2,
  ShieldCheck,
  Send,
  UserCheck,
  Ambulance,
  FlaskConical
} from 'lucide-react';
import { getImageUrl } from '../services/api';

function getSmsBadgeClass(smsStatus) {
  if (smsStatus === 'DELIVERED' || smsStatus === 'SENT') return 'success';
  if (smsStatus === 'SUBMITTED' || smsStatus === 'PENDING' || smsStatus === 'DISPATCHING') return 'warning';
  if (smsStatus === 'CANCELLED' || smsStatus === 'SKIPPED_SIMULATION') return 'muted';
  return 'danger';
}

function getResponseBadgeClass(responseStatus) {
  if (responseStatus === 'RESOLVED') return 'success';
  if (responseStatus === 'ASSISTANCE_ARRANGED') return 'warning';
  if (responseStatus === 'ACKNOWLEDGED') return 'info';
  if (responseStatus === 'FALSE_ALARM_CANCELLED') return 'muted';
  return 'danger';
}

function formatBuzzerLabel(buzzerStatus, isSimulated) {
  if (isSimulated || buzzerStatus === 'NOT_TRIGGERED_SIMULATION') {
    return 'No Physical Buzzer (Simulation)';
  }
  return 'Local Buzzer: 1.5s GPIO12 Pulse';
}

export default function AccidentCard({
  accident,
  onSelectAccident,
  onImageClick,
  onCancelAlert,
  onSendSos,
  onAcknowledge,
  onAssistanceArranged,
  onResolveAccident
}) {
  if (!accident) {
    return (
      <div className="spotlight-card" style={{ borderColor: 'var(--border-color)', textAlign: 'center', padding: '3rem 1.5rem' }}>
        <CheckCircle2 size={48} color="#10b981" style={{ margin: '0 auto 1rem' }} />
        <h3 style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem', marginBottom: '0.5rem' }}>
          No Incidents Recorded
        </h3>
        <p style={{ color: 'var(--text-secondary)', fontSize: '0.875rem' }}>
          GuardianPi backend is ready to receive MPU6050 crash telemetry and ESP32-CAM image bursts.
        </p>
      </div>
    );
  }

  const formattedId = accident.incident_id || `#${String(accident.id).padStart(3, '0')}`;
  let dateStr = accident.timestamp;
  let timeStr = '';
  try {
    const d = new Date(accident.timestamp.replace(' ', 'T'));
    dateStr = d.toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });
    timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    // fallback
  }

  const images = accident.images || [];
  const maxSlots = 5;
  const slots = Array.from({ length: maxSlots }, (_, i) => images[i] || null);
  const mapsUrl = accident.maps_url || `https://www.google.com/maps?q=${accident.latitude},${accident.longitude}`;

  return (
    <div className="spotlight-card">
      {/* Header */}
      <div className="spotlight-header">
        <div className="spotlight-title-group">
          <span className="spotlight-badge">
            <AlertOctagon size={20} />
            {formattedId}
          </span>
          {accident.is_simulated && (
            <span className="badge-pill warning">
              <FlaskConical size={13} />
              SIMULATED
            </span>
          )}
          <div className="spotlight-timestamp">
            <span className="spotlight-date">{dateStr}</span>
            <span className="spotlight-time">{timeStr}</span>
          </div>
        </div>

        <div className="spotlight-badges-row">
          <span className="badge-pill info">
            <Camera size={13} />
            {images.length}/5 Images
          </span>

          <span className={`badge-pill ${getSmsBadgeClass(accident.sms_status)}`}>
            <MessageSquare size={13} />
            SMS: {accident.sms_status}
          </span>

          <span className={`badge-pill ${getResponseBadgeClass(accident.response_status)}`}>
            Response: {accident.response_status || 'UNACKNOWLEDGED'}
          </span>

          <span className="badge-pill muted" title="Local hardware buzzer on GPIO 12 (no remote mute)">
            <Volume2 size={13} />
            {formatBuzzerLabel(accident.buzzer_status, accident.is_simulated)}
          </span>
        </div>
      </div>

      {/* Main Grid Content */}
      <div className="spotlight-content-grid">
        {/* Left: Metadata & Actions */}
        <div className="spotlight-details-panel">
          <div className="detail-row">
            <span className="detail-label">
              <MapPin size={14} color="#ef4444" />
              Demo Location
            </span>
            <span className="detail-value">{accident.location_name || "St. Paul's Block"}</span>
          </div>

          <div className="detail-row">
            <span className="detail-label">Coordinates (Static Demo)</span>
            <span className="detail-value" style={{ fontSize: '0.8rem' }}>
              {accident.latitude}, {accident.longitude}
            </span>
          </div>

          <div className="detail-row">
            <span className="detail-label">Vehicle / Device</span>
            <span className="detail-value" style={{ fontSize: '0.78rem' }}>
              {accident.vehicle_id || 'TN-01-GP-2027'} ({accident.device_id || 'ESP32-CAM-01'})
            </span>
          </div>

          <div className="detail-row">
            <span className="detail-label">Measured Impact</span>
            <span className="detail-value" style={{ fontSize: '0.8rem', color: '#fbbf24' }}>
              {accident.accel_g != null
                ? `${Number(accident.accel_g).toFixed(2)} g`
                : 'Legacy upload'}
              {accident.gyro_dps != null ? ` | ${Number(accident.gyro_dps).toFixed(0)} °/s` : ''}
              {accident.tilt_deg != null ? ` | ${Number(accident.tilt_deg).toFixed(0)}°` : ''}
            </span>
          </div>

          <div className="detail-row">
            <span className="detail-label">Incident State</span>
            <span className={`badge-pill ${accident.status === 'ACTIVE' ? 'danger' : accident.status === 'CANCELLED' ? 'muted' : 'success'}`}>
              {accident.status}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', marginTop: '0.35rem' }}>
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-primary"
              style={{ width: '100%' }}
            >
              <MapPin size={16} />
              Open in Google Maps
              <ExternalLink size={14} />
            </a>

            {accident.sms_status === 'PENDING' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                <button
                  className="btn-safe-cancel"
                  style={{ fontSize: '0.75rem', padding: '0.5rem' }}
                  onClick={() => onCancelAlert && onCancelAlert(accident.id)}
                >
                  <ShieldCheck size={14} />
                  Cancel ({accident.remaining_cancel_seconds ?? 0}s)
                </button>
                <button
                  className="btn-primary"
                  style={{ fontSize: '0.75rem', padding: '0.5rem' }}
                  onClick={() => onSendSos && onSendSos(accident.id)}
                >
                  <Send size={14} />
                  Send SOS Now
                </button>
              </div>
            )}

            {accident.status === 'ACTIVE' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.45rem' }}>
                <button
                  className="btn-secondary"
                  style={{ fontSize: '0.72rem', padding: '0.45rem 0.4rem' }}
                  disabled={accident.response_status === 'ACKNOWLEDGED' || accident.response_status === 'ASSISTANCE_ARRANGED'}
                  onClick={() => onAcknowledge && onAcknowledge(accident.id)}
                  title="Operator manually acknowledges alert"
                >
                  <UserCheck size={13} />
                  Acknowledge
                </button>
                <button
                  className="btn-secondary"
                  style={{ fontSize: '0.72rem', padding: '0.45rem 0.4rem' }}
                  disabled={accident.response_status === 'ASSISTANCE_ARRANGED'}
                  onClick={() => onAssistanceArranged && onAssistanceArranged(accident.id)}
                  title="Record manually that assistance was arranged"
                >
                  <Ambulance size={13} />
                  Assistance
                </button>
                <button
                  className="btn-secondary"
                  style={{ fontSize: '0.72rem', padding: '0.45rem 0.4rem' }}
                  onClick={() => onResolveAccident && onResolveAccident(accident.id)}
                  title="Mark incident as resolved"
                >
                  <CheckCircle2 size={13} color="#10b981" />
                  Resolve
                </button>
              </div>
            )}

            <button
              className="btn-secondary"
              style={{ width: '100%' }}
              onClick={() => onSelectAccident(accident.id)}
            >
              View Black Box &amp; Timeline
              <ChevronRight size={15} />
            </button>
          </div>
        </div>

        {/* Right: 5-Images Reel */}
        <div className="images-reel-section">
          <div className="reel-header">
            <span className="reel-title">
              <Camera size={16} />
              Accident Camera Sequence (5 Frames)
            </span>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              Click any image to expand
            </span>
          </div>

          <div className="reel-grid">
            {slots.map((img, index) => {
              if (img) {
                return (
                  <div
                    key={img.id || index}
                    className="reel-image-thumb"
                    onClick={() => onImageClick({ ...img, accident_id: accident.id }, images)}
                    title={`Image #${index + 1} - Captured at ${img.timestamp}`}
                  >
                    <img src={getImageUrl(img.filename)} alt={`Frame ${index + 1}`} loading="lazy" />
                    <span className="reel-index-badge">#{index + 1}</span>
                  </div>
                );
              }
              return (
                <div key={index} className="reel-empty-slot">
                  <span>Slot #{index + 1}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
