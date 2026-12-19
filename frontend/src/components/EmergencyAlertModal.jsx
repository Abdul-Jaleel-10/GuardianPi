import React, { useEffect, useState } from 'react';
import { AlertOctagon, ShieldCheck, Send, Camera, MapPin, Activity } from 'lucide-react';
import { getLocationSourceMeta, parseServerTimestamp } from '../utils/formatters';

export default function EmergencyAlertModal({
  alertAccident,
  serverReceivedAtMs,
  onCancelAlert,
  onSendSos,
  busy
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isPending = Boolean(
    alertAccident &&
    alertAccident.sms_status === 'PENDING' &&
    alertAccident.status === 'ACTIVE'
  );

  useEffect(() => {
    if (!isPending) return;
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 500);
    return () => clearInterval(timer);
  }, [isPending]);

  if (!isPending) {
    return null;
  }

  const deadlineDt = parseServerTimestamp(alertAccident.cancel_deadline);
  const serverDt = parseServerTimestamp(alertAccident.server_time);
  const totalWindowSec = 15;

  let secondsLeft = alertAccident.remaining_cancel_seconds ?? 0;
  if (deadlineDt && serverDt && serverReceivedAtMs) {
    const clockOffsetMs = serverDt.getTime() - serverReceivedAtMs;
    const estimatedServerNowMs = nowMs + clockOffsetMs;
    secondsLeft = Math.max(0, Math.ceil((deadlineDt.getTime() - estimatedServerNowMs) / 1000));
  }

  const progressRatio = Math.max(0, Math.min(1, secondsLeft / totalWindowSec));
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progressRatio);
  const imagesCount = alertAccident.images?.length ?? alertAccident.images_count ?? 0;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Emergency Accident Alert">
      <div className="modal-panel emergency-panel">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', marginBottom: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div
              style={{
                width: '44px',
                height: '44px',
                borderRadius: '8px',
                background: 'var(--color-emergency)',
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              <AlertOctagon size={24} />
            </div>
            <div>
              <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#FCA5A5' }}>
                Backend-Controlled Cancellation Window
              </div>
              <h2 style={{ fontSize: '1.15rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                Potential Crash Detected — <span className="mono">{alertAccident.incident_id}</span>
              </h2>
            </div>
          </div>

          <div className="countdown-ring-wrap" aria-label={`${secondsLeft} seconds remaining`}>
            <svg width="84" height="84" className="countdown-svg">
              <circle
                cx="42"
                cy="42"
                r={radius}
                fill="none"
                stroke="#263244"
                strokeWidth="6"
              />
              <circle
                cx="42"
                cy="42"
                r={radius}
                fill="none"
                stroke="#EF4444"
                strokeWidth="6"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                style={{ transition: 'stroke-dashoffset 0.45s linear' }}
              />
            </svg>
            <div className="countdown-ring-value">
              <span className="mono" style={{ fontSize: '1.3rem', fontWeight: 800, color: '#EF4444' }}>
                {secondsLeft}s
              </span>
              <span style={{ fontSize: '0.58rem', fontWeight: 700, color: 'var(--text-muted)' }}>
                AUTO SOS
              </span>
            </div>
          </div>
        </div>

        <div className="telemetry-grid" style={{ marginBottom: '0.9rem' }}>
          <div className="telemetry-box">
            <div className="telemetry-label" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <Activity size={12} color="#F59E0B" />
              Measured Impact
            </div>
            <div className="telemetry-value">
              {alertAccident.accel_g != null ? `${Number(alertAccident.accel_g).toFixed(2)} g` : 'Legacy Trigger'}
            </div>
            <div className="telemetry-sub">
              {alertAccident.gyro_dps != null ? `Gyro ${Number(alertAccident.gyro_dps).toFixed(1)} °/s` : 'Gyro N/A'}
              {' • '}
              {alertAccident.tilt_deg != null ? `Tilt ${Number(alertAccident.tilt_deg).toFixed(1)}°` : 'Tilt N/A'}
            </div>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-label" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <MapPin size={12} color="#EF4444" />
              {getLocationSourceMeta(alertAccident).label}
            </div>
            <div className="telemetry-value" style={{ fontSize: '0.9rem' }}>
              {alertAccident.location_name}
            </div>
            <div className="telemetry-sub mono">
              {alertAccident.latitude}, {alertAccident.longitude}
            </div>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-label" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <Camera size={12} color="#38BDF8" />
              Evidence Upload
            </div>
            <div className="telemetry-value">{imagesCount} / 5</div>
            <div className="telemetry-sub">Preserved even if cancelled</div>
          </div>
        </div>

        <div className="notice-banner" style={{ marginBottom: '1rem' }}>
          <span>
            Backend deadline: <strong className="mono">{alertAccident.cancel_deadline}</strong>. If not cancelled before deadline expiration, the Flask server automatically dispatches the Twilio SMS even if this browser is closed.
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
          <button
            type="button"
            className="btn btn-operational"
            disabled={busy}
            onClick={() => onCancelAlert(alertAccident.id)}
          >
            <ShieldCheck size={16} />
            I&apos;m Safe — Cancel Alert
          </button>
          <button
            type="button"
            className="btn btn-emergency"
            disabled={busy}
            onClick={() => onSendSos(alertAccident.id)}
          >
            <Send size={15} />
            Send SOS Immediately
          </button>
        </div>
      </div>
    </div>
  );
}
