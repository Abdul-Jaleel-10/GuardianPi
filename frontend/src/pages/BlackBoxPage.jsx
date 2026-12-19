import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  HardDrive,
  Camera,
  Download,
  Maximize2,
  Printer,
  ImageOff,
  Activity,
  MapPin,
  MessageSquare,
  FlaskConical,
  AlertTriangle
} from 'lucide-react';
import { fetchAccidentDetail, fetchAccidentHospitals, getImageUrl } from '../services/api';
import HospitalPanel from '../components/HospitalPanel';
import EmergencyCallCard from '../components/EmergencyCallCard';
import IncidentShareControl from '../components/IncidentShareControl';
import {
  formatDateTime,
  getIncidentOrigin,
  getLocationSourceMeta,
  getResponseTone,
  getSmsTone,
  maskSensitiveText,
  maskSid
} from '../utils/formatters';

function TelemetryMetric({ label, value, unit, sub }) {
  return (
    <div className="telemetry-box">
      <div className="telemetry-label">{label}</div>
      <div className="telemetry-value">
        {value} {value !== 'Not recorded' && unit ? <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{unit}</span> : null}
      </div>
      <div className="telemetry-sub">{sub}</div>
    </div>
  );
}

export default function BlackBoxPage({
  accidents = [],
  selectedId,
  onSelectId,
  onImageClick,
  isRemoteScope = false
}) {
  const [detail, setDetail] = useState(null);
  const [missingImages, setMissingImages] = useState({});
  const [hospitalsData, setHospitalsData] = useState(null);
  const [hospitalsLoading, setHospitalsLoading] = useState(false);
  const hospitalReqSeqRef = useRef(0);

  const activeId =
    accidents.some((a) => a.id === selectedId)
      ? selectedId
      : accidents[0]?.id || null;

  const loadDetail = useCallback(async (targetId) => {
    if (!targetId) return;
    try {
      const data = await fetchAccidentDetail(targetId);
      setDetail(data);
    } catch {
      // keep existing detail on transient poll error
    }
  }, []);

  useEffect(() => {
    if (!activeId) return;
    let active = true;
    const t = setTimeout(() => {
      if (active) loadDetail(activeId);
    }, 0);
    const interval = setInterval(() => {
      if (active) loadDetail(activeId);
    }, 3000);
    return () => {
      active = false;
      clearTimeout(t);
      clearInterval(interval);
    };
  }, [activeId, loadDetail]);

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

  const handleDownloadImage = (e, img) => {
    e.stopPropagation();
    const link = document.createElement('a');
    link.href = getImageUrl(img.filename);
    link.download = img.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleImageError = (filename) => {
    setMissingImages((prev) => ({ ...prev, [filename]: true }));
  };

  const images = detail?.images || [];
  const slots = Array.from({ length: 5 }, (_, i) => images[i] || null);

  return (
    <>
      {/* Interactive Screen View */}
      <div className="split-workspace no-print">
        {/* Left: Incident Cards List */}
        <div className="card" style={{ padding: '1rem' }}>
          <div className="card-header" style={{ marginBottom: '0.75rem' }}>
            <div className="card-title">
              <HardDrive size={16} color="#38BDF8" />
              Black Box Records ({accidents.length})
            </div>
          </div>

          {accidents.length === 0 ? (
            <div className="notice-banner">No recorded incidents available.</div>
          ) : (
            <div className="queue-list" style={{ maxHeight: '72vh', overflowY: 'auto' }}>
              {accidents.map((acc) => {
                const origin = getIncidentOrigin(acc);
                const dt = formatDateTime(acc.timestamp);
                const isSelected = acc.id === activeId;
                return (
                  <button
                    key={acc.id}
                    type="button"
                    className={`queue-item ${isSelected ? 'selected' : ''}`}
                    onClick={() => onSelectId(acc.id)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem' }}>
                      <span className="mono nowrap" style={{ fontWeight: 700, fontSize: '0.84rem' }}>
                        {acc.incident_id}
                      </span>
                      <span className={`badge ${origin === 'SIMULATED' ? 'warning' : origin === 'LEGACY' ? 'muted' : 'info'}`}>
                        {origin}
                      </span>
                    </div>

                    <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                      {dt.date} {dt.time} • <span className="mono">{acc.vehicle_id}</span>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <span className="badge muted">
                        <Camera size={11} />
                        {acc.images_count ?? acc.images?.length ?? 0}/5 frames
                      </span>
                      <span className="mono" style={{ fontSize: '0.75rem', color: '#F59E0B' }}>
                        {acc.accel_g != null ? `${Number(acc.accel_g).toFixed(2)} g` : 'Legacy'}
                      </span>
                      <span className={`badge ${getSmsTone(acc.sms_status)}`}>{acc.sms_status}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Evidence & Telemetry Workspace */}
        {!detail ? (
          <div className="card">
            <div className="notice-banner">Select an incident record to inspect evidence frames, sensor telemetry, and printable report.</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
            {/* Header + Print Report Button */}
            <div className="card">
              <div className="card-header">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <h2 className="mono" style={{ fontSize: '1.2rem', fontWeight: 800 }}>
                      {detail.incident_id}
                    </h2>
                    {detail.is_simulated && (
                      <span className="badge warning">
                        <FlaskConical size={12} />
                        SIMULATED
                      </span>
                    )}
                    <span className={`badge ${getSmsTone(detail.sms_status)}`}>
                      <MessageSquare size={12} />
                      SMS: {detail.sms_status}
                    </span>
                    <span className={`badge ${getResponseTone(detail.response_status)}`}>
                      {detail.response_status}
                    </span>
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.3rem' }}>
                    Vehicle: <span className="mono">{detail.vehicle_id}</span> • Device:{' '}
                    <span className="mono">{detail.device_id}</span> • Timestamp:{' '}
                    <span className="mono">{detail.timestamp}</span>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => window.print()}
                >
                  <Printer size={14} />
                  Print / Save PDF Report
                </button>
              </div>

              <div className={`notice-banner ${getLocationSourceMeta(detail).isMobileGps ? 'info' : getLocationSourceMeta(detail).tone === 'danger' ? 'danger' : 'warning'}`}>
                <MapPin size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>
                  Location Snapshot ({getLocationSourceMeta(detail).label}): <strong>{detail.location_name || 'Unavailable'}</strong>{' '}
                  {detail.latitude != null && detail.longitude != null
                    ? `(${detail.latitude}, ${detail.longitude})`
                    : '(GPS coordinates unavailable)'}{' '}
                  — {getLocationSourceMeta(detail).detail}. Informational digital black box record — not certified forensic evidence.
                </span>
              </div>

              {!isRemoteScope ? (
                <IncidentShareControl key={detail.id} accident={detail} />
              ) : (
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.45rem' }}>
                  Incident share link generation and revocation are restricted to the local laptop dashboard.
                </div>
              )}
            </div>

            {/* Measured Incident-Time Sensor Telemetry */}
            <div className="card">
              <div className="card-header">
                <div>
                  <div className="card-title">
                    <Activity size={16} color="#F59E0B" />
                    Incident-Time Sensor Telemetry
                  </div>
                  <div className="card-subtitle">
                    Source: {detail.sensor_data_source || 'HARDWARE'} • Trigger: {detail.trigger_reason || 'Legacy / Unspecified'}
                  </div>
                </div>
              </div>

              {detail.accel_g == null ? (
                <div className="notice-banner">
                  <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
                  <span>
                    This is a legacy incident uploaded before MPU6050 telemetry attachment. Sensor fields are not available (unavailable values are never shown as zero).
                  </span>
                </div>
              ) : (
                <div className="telemetry-grid">
                  <TelemetryMetric
                    label="Acceleration Magnitude"
                    value={Number(detail.accel_g).toFixed(2)}
                    unit="g"
                    sub={detail.accel_ms2 != null ? `${Number(detail.accel_ms2).toFixed(2)} m/s²` : 'm/s² not recorded'}
                  />
                  <TelemetryMetric
                    label="Angular Velocity"
                    value={detail.gyro_dps != null ? Number(detail.gyro_dps).toFixed(1) : 'Not recorded'}
                    unit="°/s"
                    sub="MPU6050 gyroscope magnitude"
                  />
                  <TelemetryMetric
                    label="Estimated Tilt Angle"
                    value={detail.tilt_deg != null ? Number(detail.tilt_deg).toFixed(1) : 'Not recorded'}
                    unit="°"
                    sub="Angle relative to baseline"
                  />
                  <TelemetryMetric
                    label="Sudden Impact Delta"
                    value={detail.impact_delta_g != null ? Number(detail.impact_delta_g).toFixed(2) : 'Not recorded'}
                    unit="g"
                    sub="Step change between samples"
                  />
                </div>
              )}
            </div>

            {/* Emergency Voice Call Status (Android SIM) */}
            <EmergencyCallCard accident={detail} />

            {/* 5-Frame Evidence Viewer */}
            <div className="card">
              <div className="card-header">
                <div>
                  <div className="card-title">
                    <Camera size={16} color="#38BDF8" />
                    Evidence Gallery ({images.length} / 5 Frames)
                  </div>
                  <div className="card-subtitle">
                    Click any frame for full-screen viewer with keyboard navigation and download
                  </div>
                </div>
              </div>

              <div className="evidence-grid">
                {slots.map((img, idx) => {
                  if (!img) {
                    return (
                      <div key={`empty-${idx}`} className="evidence-card" style={{ justifyContent: 'center', alignItems: 'center', minHeight: '190px', color: 'var(--text-muted)', fontSize: '0.76rem' }}>
                        <Camera size={22} style={{ opacity: 0.4, marginBottom: '0.35rem' }} />
                        <span>Frame Slot #{idx + 1} Empty</span>
                      </div>
                    );
                  }

                  const isMissing = Boolean(missingImages[img.filename]);
                  const imgSrc = getImageUrl(img.filename);

                  return (
                    <div key={img.id || idx} className="evidence-card">
                      <div
                        className="evidence-frame"
                        onClick={() => onImageClick({ ...img, accident_id: detail.id }, images)}
                      >
                        {isMissing ? (
                          <div className="evidence-missing">
                            <ImageOff size={24} />
                            <span>Missing image file</span>
                            <span className="mono" style={{ fontSize: '0.68rem' }}>{img.filename}</span>
                          </div>
                        ) : (
                          <img
                            src={imgSrc}
                            alt={`Evidence frame ${idx + 1} for ${detail.incident_id}`}
                            loading="lazy"
                            onError={() => handleImageError(img.filename)}
                          />
                        )}
                        <span
                          className="mono"
                          style={{
                            position: 'absolute',
                            top: '8px',
                            left: '8px',
                            background: 'rgba(11, 16, 25, 0.85)',
                            border: '1px solid var(--border-color)',
                            color: '#F1F5F9',
                            fontSize: '0.68rem',
                            fontWeight: 700,
                            padding: '0.15rem 0.45rem',
                            borderRadius: '4px'
                          }}
                        >
                          #{idx + 1}
                        </span>
                      </div>

                      <div style={{ padding: '0.65rem 0.75rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                        <div className="mono" style={{ fontSize: '0.72rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {img.filename}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                          <span className="mono" style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>
                            {img.timestamp}
                          </span>
                          <div style={{ display: 'flex', gap: '0.3rem' }}>
                            <button
                              type="button"
                              className="btn-icon"
                              style={{ width: '26px', height: '26px' }}
                              onClick={() => onImageClick({ ...img, accident_id: detail.id }, images)}
                              title="Full-screen view"
                            >
                              <Maximize2 size={12} />
                            </button>
                            {!isMissing && (
                              <button
                                type="button"
                                className="btn-icon"
                                style={{ width: '26px', height: '26px' }}
                                onClick={(e) => handleDownloadImage(e, img)}
                                title="Download frame"
                              >
                                <Download size={12} />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Nearby Hospitals for Stored Incident Snapshot */}
            <HospitalPanel
              hospitalsData={hospitalsData}
              loading={hospitalsLoading}
              accident={detail}
              latitude={detail.latitude}
              longitude={detail.longitude}
              onRefresh={() => loadHospitals(detail.id, true)}
            />

            {/* Event Timeline */}
            <div className="card">
              <div className="card-header">
                <div className="card-title">Recorded Incident Timeline</div>
              </div>
              <div className="timeline">
                {(detail.timeline || []).map((log) => (
                  <div key={log.id} className="timeline-node">
                    <span className={`timeline-marker ${log.status === 'danger' || log.status === 'error' ? 'danger' : log.status === 'warning' ? 'warning' : log.status === 'success' ? 'success' : 'info'}`} />
                    <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', flexWrap: 'wrap' }}>
                      <span className="mono" style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{log.timestamp}</span>
                      <span className="badge muted">{log.event_type}</span>
                      <span className="badge info">{log.source || 'SYSTEM'}</span>
                    </div>
                    <div style={{ fontSize: '0.8rem' }}>{maskSensitiveText(log.description)}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Print-Friendly Report Layout */}
      {detail && (
        <div className="print-only print-report">
          <h1 style={{ fontSize: '18pt', marginBottom: '4px' }}>
            GuardianPi 2.0 — Incident Evidence Report
          </h1>
          <p style={{ fontSize: '9.5pt', color: '#475569', marginBottom: '12px' }}>
            Informational prototype black box record (not legally certified forensic evidence). Printed on {new Date().toLocaleString('en-IN')}.
          </p>

          <div className="print-section">
            <h2 style={{ fontSize: '12pt', marginBottom: '6px' }}>1. Incident Summary</h2>
            <p><strong>Incident ID:</strong> {detail.incident_id} | <strong>Origin:</strong> {getIncidentOrigin(detail)}</p>
            <p><strong>Timestamp:</strong> {detail.timestamp} | <strong>Vehicle ID:</strong> {detail.vehicle_id} | <strong>Device ID:</strong> {detail.device_id}</p>
            <p><strong>Location Source ({getLocationSourceMeta(detail).label}):</strong> {detail.location_name} ({detail.latitude}, {detail.longitude}) — {getLocationSourceMeta(detail).detail}</p>
            <p><strong>SMS Status:</strong> {detail.sms_status} (SID: {maskSid(detail.sms_sid)}, Twilio raw: {detail.twilio_raw_status || 'N/A'})</p>
            <p><strong>Emergency Voice Call:</strong> {detail.call_status || 'UNKNOWN'} (Request: {detail.call_request_id || 'None'}, Recipient: {detail.call_recipient_masked || 'N/A'})</p>
            <p><strong>Response Status:</strong> {detail.response_status} | <strong>Incident Status:</strong> {detail.status}</p>
          </div>

          <div className="print-section">
            <h2 style={{ fontSize: '12pt', marginBottom: '6px' }}>2. Measured Sensor Telemetry</h2>
            {detail.accel_g == null ? (
              <p>Not available (legacy upload without attached sensor readings).</p>
            ) : (
              <p>
                <strong>Acceleration:</strong> {Number(detail.accel_g).toFixed(2)} g ({Number(detail.accel_ms2 || 0).toFixed(2)} m/s²) |{' '}
                <strong>Angular Velocity:</strong> {detail.gyro_dps != null ? `${Number(detail.gyro_dps).toFixed(1)} °/s` : 'N/A'} |{' '}
                <strong>Estimated Tilt:</strong> {detail.tilt_deg != null ? `${Number(detail.tilt_deg).toFixed(1)}°` : 'N/A'} |{' '}
                <strong>Trigger:</strong> {detail.trigger_reason}
              </p>
            )}
          </div>

          <div className="print-section">
            <h2 style={{ fontSize: '12pt', marginBottom: '8px' }}>3. Evidence Frames ({images.length})</h2>
            {images.length === 0 ? (
              <p>No images stored for this incident.</p>
            ) : (
              <div className="print-images-grid">
                {images.map((img, i) => (
                  <div key={img.id || i}>
                    {missingImages[img.filename] ? (
                      <div style={{ border: '1px dashed #94a3b8', padding: '16px', textAlign: 'center', fontSize: '8.5pt' }}>
                        Missing image file: {img.filename}
                      </div>
                    ) : (
                      <img src={getImageUrl(img.filename)} alt={img.filename} />
                    )}
                    <div style={{ fontSize: '8pt', marginTop: '3px' }}>
                      #{i + 1} {img.filename} ({img.timestamp})
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="print-section">
            <h2 style={{ fontSize: '12pt', marginBottom: '6px' }}>4. Chronological Event Timeline</h2>
            {(detail.timeline || []).map((log) => (
              <div key={log.id} style={{ fontSize: '9pt', marginBottom: '4px' }}>
                [{log.timestamp}] <strong>{log.event_type}</strong> ({log.source || 'SYSTEM'}): {maskSensitiveText(log.description)}
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
