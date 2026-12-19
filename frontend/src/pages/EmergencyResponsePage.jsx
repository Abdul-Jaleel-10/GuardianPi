import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  Siren,
  MapPin,
  ExternalLink,
  MessageSquare,
  RefreshCw,
  UserCheck,
  Ambulance,
  CheckCircle2,
  ShieldCheck,
  Send,
  Clock,
  AlertTriangle
} from 'lucide-react';
import HospitalPanel from '../components/HospitalPanel';
import EmergencyCallCard from '../components/EmergencyCallCard';
import IncidentShareControl from '../components/IncidentShareControl';
import { fetchAccidentDetail, fetchAccidentHospitals, verifyAccidentSms } from '../services/api';
import {
  formatDateTime,
  getIncidentOrigin,
  getLocationSourceMeta,
  getResponseTone,
  getSmsTone,
  getStatusTone,
  maskSensitiveText,
  maskSid
} from '../utils/formatters';

function getPriorityRank(acc) {
  if (acc.status === 'ACTIVE' && acc.sms_status === 'PENDING') return 0;
  if (acc.status === 'ACTIVE' && acc.response_status === 'UNACKNOWLEDGED') return 1;
  if (acc.status === 'ACTIVE') return 2;
  return 3;
}

export default function EmergencyResponsePage({
  accidents = [],
  selectedId,
  onSelectId,
  onCancelAlert,
  onSendSos,
  onAcknowledge,
  onAssistanceArranged,
  onResolveAccident,
  isRemoteScope = false,
  busy
}) {
  const [filterScope, setFilterScope] = useState('ACTIVE');
  const [detail, setDetail] = useState(null);
  const [operatorNotes, setOperatorNotes] = useState('');
  const [verifyingSms, setVerifyingSms] = useState(false);
  const [hospitalsData, setHospitalsData] = useState(null);
  const [hospitalsLoading, setHospitalsLoading] = useState(false);
  const hospitalReqSeqRef = useRef(0);

  const sortedAccidents = [...accidents].sort((a, b) => {
    const rankDiff = getPriorityRank(a) - getPriorityRank(b);
    if (rankDiff !== 0) return rankDiff;
    return b.id - a.id;
  });

  const queueAccidents =
    filterScope === 'ACTIVE'
      ? sortedAccidents.filter((a) => a.status === 'ACTIVE')
      : sortedAccidents;

  const activeSelectionId =
    accidents.some((a) => a.id === selectedId) &&
    (filterScope === 'ALL' || queueAccidents.some((a) => a.id === selectedId))
      ? selectedId
      : queueAccidents[0]?.id || sortedAccidents[0]?.id || null;

  const refreshDetail = useCallback(async (targetId) => {
    if (!targetId) return;
    try {
      const data = await fetchAccidentDetail(targetId);
      setDetail(data);
    } catch {
      // Keep prior view on transient poll error
    }
  }, []);

  useEffect(() => {
    if (!activeSelectionId) return;
    let active = true;
    const t = setTimeout(() => {
      if (active) refreshDetail(activeSelectionId);
    }, 0);
    const interval = setInterval(() => {
      if (active) refreshDetail(activeSelectionId);
    }, 2500);
    return () => {
      active = false;
      clearTimeout(t);
      clearInterval(interval);
    };
  }, [activeSelectionId, refreshDetail]);

  const loadHospitals = useCallback(async (accidentId, forceRefresh = false) => {
    if (!accidentId) return;
    const reqId = ++hospitalReqSeqRef.current;
    setHospitalsLoading(true);
    try {
      const res = await fetchAccidentHospitals(accidentId, forceRefresh);
      if (hospitalReqSeqRef.current === reqId) {
        setHospitalsData(res);
      }
    } catch (err) {
      if (hospitalReqSeqRef.current === reqId) {
        setHospitalsData({
          available: false,
          hospitals: [],
          error: err.message || 'Hospital lookup failed'
        });
      }
    } finally {
      if (hospitalReqSeqRef.current === reqId) {
        setHospitalsLoading(false);
      }
    }
  }, []);

  const detailId = detail?.id;

  useEffect(() => {
    if (!detailId) return;
    let active = true;
    const t = setTimeout(() => {
      if (active) loadHospitals(detailId, false);
    }, 0);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [detailId, loadHospitals]);

  const handleVerifySms = async () => {
    if (!detail) return;
    setVerifyingSms(true);
    try {
      await verifyAccidentSms(detail.id);
      await refreshDetail(detail.id);
    } catch (err) {
      alert(`SMS verification failed: ${err.message}`);
    } finally {
      setVerifyingSms(false);
    }
  };

  return (
    <div className="split-workspace">
      {/* Left Queue Panel */}
      <div className="card" style={{ padding: '1rem' }}>
        <div className="card-header" style={{ marginBottom: '0.75rem' }}>
          <div className="card-title">
            <Siren size={16} color="#EF4444" />
            Incident Queue
          </div>
          <div style={{ display: 'flex', gap: '0.3rem' }}>
            <button
              type="button"
              className={`btn btn-sm ${filterScope === 'ACTIVE' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setFilterScope('ACTIVE')}
            >
              Active ({sortedAccidents.filter((a) => a.status === 'ACTIVE').length})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${filterScope === 'ALL' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setFilterScope('ALL')}
            >
              All ({sortedAccidents.length})
            </button>
          </div>
        </div>

        {queueAccidents.length === 0 ? (
          <div className="notice-banner">
            No active emergencies in queue. Switch to &ldquo;All&rdquo; to review resolved or cancelled incidents.
          </div>
        ) : (
          <div className="queue-list">
            {queueAccidents.map((acc) => {
              const isSelected = acc.id === activeSelectionId;
              const origin = getIncidentOrigin(acc);
              const dt = formatDateTime(acc.timestamp);
              return (
                <button
                  key={acc.id}
                  type="button"
                  className={`queue-item ${isSelected ? 'selected' : ''} ${acc.status === 'ACTIVE' ? 'urgent' : ''}`}
                  onClick={() => onSelectId(acc.id)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem' }}>
                    <span className="mono nowrap" style={{ fontWeight: 700, fontSize: '0.85rem' }}>
                      {acc.incident_id}
                    </span>
                    <span className={`badge ${getStatusTone(acc.status)}`}>{acc.status}</span>
                  </div>

                  <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                    <span className={`badge ${origin === 'SIMULATED' ? 'warning' : origin === 'LEGACY' ? 'muted' : 'info'}`}>
                      {origin}
                    </span>
                    <span className={`badge ${getSmsTone(acc.sms_status)}`}>{acc.sms_status}</span>
                    <span className={`badge ${getResponseTone(acc.response_status)}`}>{acc.response_status}</span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                    <span>{dt.date} {dt.time}</span>
                    <span className="mono">
                      {acc.accel_g != null ? `${Number(acc.accel_g).toFixed(2)} g` : 'Legacy'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Right Emergency Management Workspace */}
      {!detail ? (
        <div className="card">
          <div className="notice-banner">
            Select an incident from the queue to manage emergency response, verify Twilio delivery, and view nearby hospitals.
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
          {/* Incident Header & Telemetry */}
          <div className={`card ${detail.status === 'ACTIVE' ? 'card-emergency' : ''}`}>
            <div className="card-header">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <h2 className="mono" style={{ fontSize: '1.2rem', fontWeight: 800 }}>
                    {detail.incident_id}
                  </h2>
                  <span className={`badge ${getStatusTone(detail.status)}`}>{detail.status}</span>
                  <span className={`badge ${getIncidentOrigin(detail) === 'SIMULATED' ? 'warning' : 'info'}`}>
                    {getIncidentOrigin(detail)}
                  </span>
                  <span className={`badge ${getResponseTone(detail.response_status)}`}>
                    {detail.response_status}
                  </span>
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.3rem' }}>
                  Vehicle: <strong className="mono">{detail.vehicle_id}</strong> • Device:{' '}
                  <strong className="mono">{detail.device_id}</strong> • Recorded:{' '}
                  <span className="mono">{detail.timestamp}</span>
                </div>
              </div>

              {detail.maps_url ? (
                <a
                  href={detail.maps_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-primary btn-sm"
                >
                  <MapPin size={14} />
                  Navigate in Google Maps
                  <ExternalLink size={12} />
                </a>
              ) : (
                <span className="badge danger">Location Unavailable</span>
              )}
            </div>

            {!isRemoteScope ? (
              <IncidentShareControl key={detail.id} accident={detail} />
            ) : (
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.45rem' }}>
                Incident share link generation and revocation are restricted to the local laptop dashboard.
              </div>
            )}

            {detail.sms_status === 'PENDING' && detail.status === 'ACTIVE' && (
              <div className="notice-banner danger" style={{ marginBottom: '0.9rem', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
                <span>
                  Cancellation window active (backend deadline <strong className="mono">{detail.cancel_deadline}</strong>).
                </span>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn-operational btn-sm"
                    disabled={busy}
                    onClick={async () => {
                      await onCancelAlert(detail.id);
                      await refreshDetail(detail.id);
                    }}
                  >
                    <ShieldCheck size={14} />
                    I&apos;m Safe — Cancel Alert
                  </button>
                  <button
                    type="button"
                    className="btn btn-emergency btn-sm"
                    disabled={busy}
                    onClick={async () => {
                      await onSendSos(detail.id);
                      await refreshDetail(detail.id);
                    }}
                  >
                    <Send size={14} />
                    Send SOS Immediately
                  </button>
                </div>
              </div>
            )}

            <div className="telemetry-grid">
              <div className="telemetry-box">
                <div className="telemetry-label">Measured Impact</div>
                <div className="telemetry-value" style={{ color: '#F59E0B' }}>
                  {detail.accel_g != null ? `${Number(detail.accel_g).toFixed(2)} g` : 'Legacy'}
                </div>
                <div className="telemetry-sub mono">
                  {detail.accel_ms2 != null ? `${Number(detail.accel_ms2).toFixed(2)} m/s²` : 'No telemetry'}
                </div>
              </div>

              <div className="telemetry-box">
                <div className="telemetry-label">Gyro / Tilt</div>
                <div className="telemetry-value" style={{ fontSize: '0.92rem' }}>
                  {detail.gyro_dps != null ? `${Number(detail.gyro_dps).toFixed(1)} °/s` : 'N/A'} |{' '}
                  {detail.tilt_deg != null ? `${Number(detail.tilt_deg).toFixed(1)}°` : 'N/A'}
                </div>
                <div className="telemetry-sub">
                  Delta: {detail.impact_delta_g != null ? `${Number(detail.impact_delta_g).toFixed(2)} g` : 'N/A'}
                </div>
              </div>

              <div className="telemetry-box">
                <div className="telemetry-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.35rem' }}>
                  <span>Incident Location</span>
                  <span className={`badge ${getLocationSourceMeta(detail).tone}`} style={{ padding: '0.08rem 0.4rem', fontSize: '0.62rem' }}>
                    {getLocationSourceMeta(detail).label}
                  </span>
                </div>
                <div className="telemetry-value" style={{ fontSize: '0.9rem' }}>
                  {detail.location_name}
                </div>
                <div className="telemetry-sub mono">
                  {detail.latitude != null && detail.longitude != null
                    ? `${detail.latitude}, ${detail.longitude}`
                    : 'Coordinates unavailable'}
                </div>
                <div className="telemetry-sub" style={{ fontSize: '0.69rem' }}>
                  {getLocationSourceMeta(detail).detail}
                </div>
              </div>

              <div className="telemetry-box">
                <div className="telemetry-label">Twilio SMS Status</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginTop: '0.35rem', flexWrap: 'wrap' }}>
                  <span className={`badge ${getSmsTone(detail.sms_status)}`}>
                    <MessageSquare size={12} />
                    {detail.sms_status}
                  </span>
                  {detail.sms_sid && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={handleVerifySms}
                      disabled={verifyingSms}
                    >
                      <RefreshCw size={12} />
                      {verifyingSms ? 'Checking...' : 'Verify SMS Delivery'}
                    </button>
                  )}
                </div>
                <div className="telemetry-sub mono" style={{ marginTop: '0.25rem' }}>
                  {detail.sms_sid
                    ? `SID: ${maskSid(detail.sms_sid)} (${detail.twilio_raw_status || 'unknown'})`
                    : (detail.sms_error || 'No Twilio dispatch')}
                </div>
              </div>
            </div>
          </div>

          {/* Emergency Voice Call Status (Android SIM) */}
          <EmergencyCallCard accident={detail} />

          {/* Operator Response Controls */}
          <div className="card">
            <div className="card-header">
              <div>
                <div className="card-title">
                  <UserCheck size={17} color="#38BDF8" />
                  Operator Response Controls
                </div>
                <div className="card-subtitle">
                  Manual operator actions are logged with source OPERATOR_MANUAL
                </div>
              </div>
              <span className="badge info">Manual Operator Workflow</span>
            </div>

            <div className="notice-banner warning" style={{ marginBottom: '0.9rem' }}>
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>
                Recording <strong>Assistance Arranged</strong> updates the incident log only; it does not automatically dispatch an ambulance or verify hospital intake.
              </span>
            </div>

            <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="text"
                className="input"
                value={operatorNotes}
                onChange={(e) => setOperatorNotes(e.target.value)}
                placeholder="Operator note (e.g., spoke with rider / notified campus patrol)..."
                style={{ flex: '1 1 240px' }}
              />

              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={async () => {
                  await onAcknowledge(detail.id, operatorNotes);
                  setOperatorNotes('');
                  await refreshDetail(detail.id);
                }}
              >
                <UserCheck size={15} />
                Acknowledge Incident
              </button>

              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={async () => {
                  await onAssistanceArranged(detail.id, operatorNotes);
                  setOperatorNotes('');
                  await refreshDetail(detail.id);
                }}
              >
                <Ambulance size={15} color="#F59E0B" />
                Assistance Arranged
              </button>

              <button
                type="button"
                className="btn btn-operational"
                disabled={busy || detail.status === 'RESOLVED'}
                onClick={async () => {
                  await onResolveAccident(detail.id, operatorNotes);
                  setOperatorNotes('');
                  await refreshDetail(detail.id);
                }}
              >
                <CheckCircle2 size={15} />
                Mark Resolved
              </button>
            </div>
          </div>

          {/* Nearby Hospitals */}
          <HospitalPanel
            hospitalsData={hospitalsData}
            loading={hospitalsLoading}
            accident={detail}
            latitude={detail.latitude}
            longitude={detail.longitude}
            onRefresh={() => loadHospitals(detail.id, true)}
          />

          {/* Response Timeline */}
          <div className="card">
            <div className="card-header">
              <div className="card-title">
                <Clock size={16} color="#38BDF8" />
                Incident Response Timeline
              </div>
              <span className="card-subtitle">
                Automatic events vs manually updated operator statuses
              </span>
            </div>

            <div className="timeline">
              {(detail.timeline || []).map((log) => {
                const tone =
                  log.status === 'danger' || log.status === 'error'
                    ? 'danger'
                    : log.status === 'warning'
                      ? 'warning'
                      : log.status === 'success'
                        ? 'success'
                        : 'info';

                return (
                  <div key={log.id} className="timeline-node">
                    <span className={`timeline-marker ${tone}`} />
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                      <span className="mono" style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                        {log.timestamp}
                      </span>
                      <span className={`badge ${tone}`}>{log.event_type}</span>
                      <span className={`badge ${log.source === 'OPERATOR_MANUAL' ? 'info' : 'muted'}`}>
                        {log.source || 'SYSTEM'}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-primary)' }}>
                      {maskSensitiveText(log.description)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
