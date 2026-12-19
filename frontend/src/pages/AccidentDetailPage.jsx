import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  ArrowLeft,
  AlertOctagon,
  MapPin,
  ExternalLink,
  Clock,
  Camera,
  MessageSquare,
  Volume2,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Send,
  UserCheck,
  Ambulance,
  RefreshCw,
  Hospital,
  FlaskConical
} from 'lucide-react';
import {
  fetchAccidentDetail,
  fetchNearbyHospitals,
  verifyAccidentSms,
  getImageUrl
} from '../services/api';

export default function AccidentDetailPage({
  accidentId,
  onBack,
  onImageClick,
  onCancelAlert,
  onSendSos,
  onAcknowledge,
  onAssistanceArranged,
  onResolveAccident
}) {
  const [accident, setAccident] = useState(null);
  const [hospitalsData, setHospitalsData] = useState(null);
  const [operatorNotes, setOperatorNotes] = useState('');
  const [verifyingSms, setVerifyingSms] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const activeAccidentIdRef = useRef(accidentId);

  const loadDetail = useCallback(async (silent = false) => {
    const requestedId = accidentId;
    try {
      if (!silent) setLoading(true);
      const data = await fetchAccidentDetail(requestedId);
      if (activeAccidentIdRef.current === requestedId) {
        setAccident(data);
        setError(null);
      }
    } catch (err) {
      if (activeAccidentIdRef.current === requestedId) {
        setError(err.message || 'Failed to load accident data');
      }
    } finally {
      if (!silent && activeAccidentIdRef.current === requestedId) {
        setLoading(false);
      }
    }
  }, [accidentId]);

  useEffect(() => {
    activeAccidentIdRef.current = accidentId;
    let mounted = true;
    const initialTimer = setTimeout(() => {
      if (mounted) loadDetail(false);
    }, 0);
    const timer = setInterval(() => {
      if (mounted) loadDetail(true);
    }, 2500);
    return () => {
      mounted = false;
      clearTimeout(initialTimer);
      clearInterval(timer);
    };
  }, [accidentId, loadDetail]);

  const accLat = accident?.latitude;
  const accLon = accident?.longitude;
  const accLoadedId = accident?.id;

  useEffect(() => {
    if (!accLoadedId || !accLat || !accLon) return;
    let active = true;
    fetchNearbyHospitals(accLat, accLon)
      .then((res) => {
        if (active) setHospitalsData(res);
      })
      .catch(() => {
        if (active) setHospitalsData({ available: false, hospitals: [] });
      });
    return () => {
      active = false;
    };
  }, [accLoadedId, accLat, accLon]);

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: '5rem 1rem', color: 'var(--text-secondary)' }}>
        <p style={{ fontFamily: 'var(--font-display)', fontSize: '1.1rem' }}>
          Loading Incident #{String(accidentId).padStart(3, '0')} Digital Black Box...
        </p>
      </div>
    );
  }

  if (error || !accident) {
    return (
      <div className="section-card" style={{ textAlign: 'center', padding: '3rem 1.5rem' }}>
        <AlertTriangle size={40} color="#ef4444" style={{ margin: '0 auto 1rem' }} />
        <h3 style={{ color: '#fff', marginBottom: '0.5rem' }}>Error Loading Accident</h3>
        <p style={{ color: 'var(--text-secondary)', marginBottom: '1.5rem' }}>{error || 'Accident not found'}</p>
        <button className="btn-secondary" onClick={onBack}>
          <ArrowLeft size={16} /> Back to Dashboard
        </button>
      </div>
    );
  }

  const formattedId = accident.incident_id || `#${String(accident.id).padStart(3, '0')}`;
  let dateStr = accident.timestamp;
  let timeStr = '';
  try {
    const d = new Date(accident.timestamp.replace(' ', 'T'));
    dateStr = d.toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {}

  const mapsUrl = accident.maps_url || `https://www.google.com/maps?q=${accident.latitude},${accident.longitude}`;
  const images = accident.images || [];
  const timeline = accident.timeline || [];

  const handleVerifySms = async () => {
    setVerifyingSms(true);
    try {
      await verifyAccidentSms(accident.id);
      await loadDetail(true);
    } catch (err) {
      alert(`SMS verification failed: ${err.message}`);
    } finally {
      setVerifyingSms(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      {/* Top Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '1rem' }}>
        <button className="btn-secondary" onClick={onBack}>
          <ArrowLeft size={16} />
          Back to Overview
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          {accident.sms_status === 'PENDING' && (
            <>
              <button
                className="btn-safe-cancel"
                onClick={async () => {
                  await onCancelAlert(accident.id);
                  await loadDetail(true);
                }}
              >
                <ShieldCheck size={15} />
                I&apos;m Safe — Cancel ({accident.remaining_cancel_seconds ?? 0}s)
              </button>
              <button
                className="btn-primary"
                onClick={async () => {
                  await onSendSos(accident.id);
                  await loadDetail(true);
                }}
              >
                <Send size={15} />
                Send SOS Immediately
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main Incident Hero Header + Digital Black Box Telemetry */}
      <div className="section-card" style={{ borderColor: 'rgba(239, 68, 68, 0.4)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
              <span className="spotlight-badge" style={{ fontSize: '1.2rem', padding: '0.4rem 0.9rem' }}>
                <AlertOctagon size={22} />
                {formattedId}
              </span>
              {accident.is_simulated && (
                <span className="badge-pill warning">
                  <FlaskConical size={13} />
                  SIMULATED
                </span>
              )}
              <span className={`badge-pill ${accident.status === 'ACTIVE' ? 'danger' : accident.status === 'CANCELLED' ? 'muted' : 'success'}`}>
                {accident.status}
              </span>
              <span className="badge-pill info">
                Response: {accident.response_status || 'UNACKNOWLEDGED'}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
              <span>{dateStr}</span>
              <span>{timeStr}</span>
              <span>Device: {accident.device_id || 'ESP32-CAM-01'}</span>
              <span>Vehicle: {accident.vehicle_id || 'TN-01-GP-2027'}</span>
            </div>
          </div>

          <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="btn-primary">
            <MapPin size={16} />
            Open in Google Maps
            <ExternalLink size={14} />
          </a>
        </div>

        {/* Digital Black Box Sensor Telemetry Grid */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '1rem', background: 'var(--bg-secondary)', padding: '1.15rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-color)' }}>
          <div>
            <div className="detail-label">Demo Location</div>
            <div style={{ fontSize: '0.92rem', fontWeight: 600, color: '#fff', marginTop: '0.2rem' }}>{accident.location_name}</div>
            <div style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', color: 'var(--accent-info)' }}>{accident.latitude}, {accident.longitude}</div>
          </div>

          <div>
            <div className="detail-label">Acceleration Magnitude</div>
            <div style={{ fontSize: '0.95rem', fontWeight: 700, fontFamily: 'var(--font-mono)', color: '#fbbf24', marginTop: '0.2rem' }}>
              {accident.accel_g != null ? `${Number(accident.accel_g).toFixed(2)} g` : 'N/A (Legacy)'}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              {accident.accel_ms2 != null ? `${Number(accident.accel_ms2).toFixed(2)} m/s²` : 'No m/s² recorded'}
            </div>
          </div>

          <div>
            <div className="detail-label">Angular Velocity &amp; Tilt</div>
            <div style={{ fontSize: '0.9rem', fontWeight: 600, fontFamily: 'var(--font-mono)', color: '#fff', marginTop: '0.2rem' }}>
              {accident.gyro_dps != null ? `${Number(accident.gyro_dps).toFixed(1)} °/s` : 'N/A'} |{' '}
              {accident.tilt_deg != null ? `${Number(accident.tilt_deg).toFixed(1)}°` : 'N/A'}
            </div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
              Delta: {accident.impact_delta_g != null ? `${Number(accident.impact_delta_g).toFixed(2)} g` : 'N/A'}
            </div>
          </div>

          <div>
            <div className="detail-label">Twilio SMS Status</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.25rem', flexWrap: 'wrap' }}>
              <span className={`badge-pill ${accident.sms_status === 'DELIVERED' || accident.sms_status === 'SENT' ? 'success' : accident.sms_status === 'SUBMITTED' || accident.sms_status === 'PENDING' ? 'warning' : accident.sms_status === 'CANCELLED' || accident.sms_status === 'SKIPPED_SIMULATION' ? 'muted' : 'danger'}`}>
                <MessageSquare size={12} />
                {accident.sms_status}
              </span>
              {accident.sms_sid && (
                <button className="btn-icon" style={{ width: '26px', height: '26px' }} onClick={handleVerifySms} disabled={verifyingSms} title="Verify delivery status via Twilio">
                  <RefreshCw size={12} className={verifyingSms ? 'spin' : ''} />
                </button>
              )}
            </div>
            <div style={{ fontSize: '0.68rem', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', marginTop: '0.2rem', wordBreak: 'break-all' }}>
              {accident.sms_sid ? `SID: ${accident.sms_sid} (${accident.twilio_raw_status || 'unknown'})` : (accident.sms_error || 'No SID')}
            </div>
          </div>

          <div>
            <div className="detail-label">Local Vehicle Buzzer</div>
            <div style={{ marginTop: '0.25rem' }}>
              <span className="badge-pill muted">
                <Volume2 size={12} />
                {accident.is_simulated ? 'Not Triggered (Sim)' : 'GPIO 12 Local Pulse (1.5s)'}
              </span>
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>
              Source: {accident.sensor_data_source || 'HARDWARE'}
            </div>
          </div>
        </div>
      </div>

      {/* Emergency Response Tracking Panel */}
      <div className="section-card">
        <div className="section-title-bar">
          <h3 className="section-title">
            <UserCheck size={19} color="#10b981" />
            Emergency Response Tracking (Operator Actions)
          </h3>
          <span className="badge-pill info">Manual Operator Updates</span>
        </div>

        <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '0.9rem' }}>
          Operator response updates below are recorded as <strong>OPERATOR_MANUAL</strong> in the incident timeline, clearly separated from automatically verified sensor and Twilio events.
        </p>

        <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            type="text"
            value={operatorNotes}
            onChange={(e) => setOperatorNotes(e.target.value)}
            placeholder="Optional operator note (e.g., called rider / dispatched campus security)..."
            style={{
              flex: '1 1 260px',
              background: 'var(--bg-secondary)',
              border: '1px solid var(--border-color)',
              borderRadius: 'var(--radius-sm)',
              padding: '0.55rem 0.85rem',
              color: '#fff',
              fontSize: '0.825rem'
            }}
          />

          <button
            className="btn-secondary"
            onClick={async () => {
              await onAcknowledge(accident.id, operatorNotes);
              setOperatorNotes('');
              await loadDetail(true);
            }}
          >
            <UserCheck size={15} />
            Acknowledge
          </button>

          <button
            className="btn-secondary"
            onClick={async () => {
              await onAssistanceArranged(accident.id, operatorNotes);
              setOperatorNotes('');
              await loadDetail(true);
            }}
          >
            <Ambulance size={15} color="#f59e0b" />
            Assistance Arranged
          </button>

          {accident.status === 'ACTIVE' && (
            <button
              className="btn-primary"
              onClick={async () => {
                await onResolveAccident(accident.id, operatorNotes);
                setOperatorNotes('');
                await loadDetail(true);
              }}
            >
              <CheckCircle2 size={15} />
              Mark Resolved
            </button>
          )}
        </div>
      </div>

      {/* Captured 5-Frames Camera Reel */}
      <div className="section-card">
        <div className="section-title-bar">
          <h3 className="section-title">
            <Camera size={20} color="#ef4444" />
            Digital Black Box Images ({images.length} Frames)
          </h3>
          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            Evidence preserved even if emergency SMS is cancelled
          </span>
        </div>

        {images.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '2.5rem', color: 'var(--text-muted)' }}>
            No images registered for this incident yet.
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '1.25rem' }}>
            {images.map((img, idx) => (
              <div
                key={img.id || idx}
                style={{
                  background: 'var(--bg-secondary)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-md)',
                  overflow: 'hidden',
                  cursor: 'pointer'
                }}
                onClick={() => onImageClick({ ...img, accident_id: accident.id }, images)}
              >
                <div style={{ position: 'relative', width: '100%', aspectRatio: '4/3', background: '#000' }}>
                  <img src={getImageUrl(img.filename)} alt={img.filename} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  <span style={{ position: 'absolute', top: '8px', left: '8px', background: 'rgba(0,0,0,0.75)', color: '#fff', fontSize: '0.7rem', fontWeight: 700, padding: '0.15rem 0.5rem', borderRadius: '4px' }}>
                    Image #{idx + 1}
                  </span>
                </div>
                <div style={{ padding: '0.75rem' }}>
                  <div style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {img.filename}
                  </div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>{img.timestamp}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Nearby Hospitals */}
      {hospitalsData && (
        <div className="section-card">
          <div className="section-title-bar">
            <h3 className="section-title">
              <Hospital size={19} color="#10b981" />
              Nearby Hospitals (OpenStreetMap Overpass)
            </h3>
          </div>
          {!hospitalsData.available || (hospitalsData.hospitals || []).length === 0 ? (
            <p style={{ fontSize: '0.825rem', color: 'var(--text-muted)' }}>
              {hospitalsData.error || 'No hospitals available from OpenStreetMap Overpass right now.'}
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              {hospitalsData.hospitals.map((h, idx) => (
                <div key={`${h.name}-${idx}`} className="hospital-row">
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '0.875rem' }}>{idx + 1}. {h.name}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      Approx. straight-line distance: {h.distance_km} km
                    </div>
                  </div>
                  <a href={h.navigation_url} target="_blank" rel="noopener noreferrer" className="btn-secondary" style={{ fontSize: '0.75rem', padding: '0.4rem 0.7rem' }}>
                    Navigate <ExternalLink size={12} />
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Incident Progression Timeline */}
      <div className="section-card">
        <div className="section-title-bar">
          <h3 className="section-title">
            <Clock size={20} color="#0ea5e9" />
            Complete Incident Timeline
          </h3>
          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
            Automatic events vs manual operator updates
          </span>
        </div>

        <div style={{ padding: '1rem 0 1rem 1.5rem' }}>
          <div className="timeline-container">
            {timeline.length > 0 ? (
              timeline.map((item) => {
                let dotClass = 'info';
                if (item.status === 'danger' || item.status === 'error' || item.event_type.includes('ACCIDENT')) dotClass = 'danger';
                else if (item.status === 'warning' || item.event_type.includes('BUZZER') || item.event_type.includes('COUNTDOWN')) dotClass = 'warning';
                else if (item.status === 'success' || item.event_type.includes('SMS')) dotClass = 'success';

                return (
                  <div key={item.id} className="timeline-item">
                    <span className={`timeline-dot ${dotClass}`}></span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <span className="timeline-time" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                        {item.timestamp}
                      </span>
                      <span className={`badge-pill ${dotClass}`} style={{ fontSize: '0.65rem' }}>
                        {item.event_type}
                      </span>
                      {item.source && (
                        <span className="badge-pill muted" style={{ fontSize: '0.6rem' }}>
                          {item.source}
                        </span>
                      )}
                    </div>
                    <div className="timeline-desc" style={{ marginTop: '0.25rem' }}>
                      {item.description}
                    </div>
                  </div>
                );
              })
            ) : (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                No timeline logs recorded for this event.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
