import React, { Component, useCallback, useEffect, useState } from 'react';
import {
  ShieldAlert,
  MapPin,
  Navigation,
  Activity,
  MessageSquare,
  PhoneCall,
  Image as ImageIcon,
  ImageOff,
  AlertTriangle,
  Clock,
  RefreshCw,
  Lock,
  Maximize2,
  ExternalLink
} from 'lucide-react';
import { fetchSharedIncident, fetchSharedIncidentHospitals } from '../services/api';
import {
  formatDateTimeString,
  getLocationSourceMeta,
  getSmsTone,
  getCallTone,
  getCallStatusMeta
} from '../utils/formatters';
import HospitalPanel from '../components/HospitalPanel';
import ImageLightbox from '../components/ImageLightbox';

const TOKEN_FORMAT_RE = /^[A-Za-z0-9_-]{16,64}$/;

function safeText(value, fallback = 'N/A') {
  if (value == null || value === '') return fallback;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return fallback;
}

function hasValidCoordinates(incident) {
  if (!incident) return false;
  const lat = incident.latitude;
  const lon = incident.longitude;
  if (lat == null || lon == null || String(lat).trim() === '' || String(lon).trim() === '') {
    return false;
  }
  return Number.isFinite(Number(lat)) && Number.isFinite(Number(lon));
}

function formatMetric(value, decimals, suffix) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) {
    return null;
  }
  return `${Number(value).toFixed(decimals)} ${suffix}`.trim();
}

export class SharedIncidentErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message ? String(error.message) : 'Unexpected rendering error.'
    };
  }

  componentDidCatch(error, info) {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('SharedIncidentPage render error:', error, info?.componentStack || '');
    }
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isInline = Boolean(this.props.inline);
    const title = safeText(this.props.fallbackTitle, 'Unable to Render Incident View');
    const message =
      safeText(this.props.fallbackMessage, '') ||
      this.state.errorMessage ||
      'An unexpected error occurred while displaying this incident.';

    const card = (
      <div className="card" style={{ padding: isInline ? '1rem' : '1.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.85rem' }}>
          <AlertTriangle size={22} color="#EF4444" style={{ flexShrink: 0, marginTop: '2px' }} />
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: '0.98rem', marginBottom: '0.3rem', color: 'var(--text-primary)' }}>
              {title}
            </div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              {message}
            </div>
            {!isInline && typeof window !== 'undefined' && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => window.location.reload()}
                style={{ marginTop: '0.85rem' }}
              >
                <RefreshCw size={14} />
                Reload Page
              </button>
            )}
          </div>
        </div>
      </div>
    );

    if (isInline) {
      return card;
    }

    return (
      <div
        style={{
          minHeight: '100vh',
          background: 'var(--bg-main)',
          color: 'var(--text-primary)',
          padding: '1rem'
        }}
      >
        <div style={{ maxWidth: '720px', margin: '1.5rem auto' }}>{card}</div>
      </div>
    );
  }
}

function TelemetryRow({ label, value }) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '0.5rem 0',
        borderBottom: '1px solid var(--border-color)',
        gap: '0.75rem',
        fontSize: '0.84rem'
      }}
    >
      <span style={{ color: 'var(--text-secondary)' }}>{safeText(label, '')}</span>
      <span className="mono" style={{ fontWeight: 600, color: 'var(--text-primary)', textAlign: 'right' }}>
        {safeText(value, 'Not recorded')}
      </span>
    </div>
  );
}

export function SharedIncidentContent({
  incident,
  loading = false,
  errorState = null,
  hospitalsData = null,
  hospitalsLoading = false,
  onRetryIncident,
  onRefreshHospitals
}) {
  const [failedImages, setFailedImages] = useState({});
  const [lightboxImage, setLightboxImage] = useState(null);

  const images = Array.isArray(incident?.images) ? incident.images : [];
  const hasCoords = hasValidCoordinates(incident);
  const safeMapsUrl = hasCoords
    ? (incident?.maps_url && !String(incident.maps_url).includes('None')
        ? String(incident.maps_url)
        : `https://www.google.com/maps?q=${encodeURIComponent(String(incident.latitude))},${encodeURIComponent(String(incident.longitude))}`)
    : null;

  const locMeta = getLocationSourceMeta(incident);
  const callMeta = getCallStatusMeta(incident);
  const smsStatusText = safeText(incident?.sms_status, 'PENDING');
  const smsTone = getSmsTone(smsStatusText);
  const callTone = getCallTone(incident?.call_status);

  const accelPrimary = formatMetric(incident?.accel_g, 2, 'g');
  const accelMs2 = formatMetric(incident?.accel_ms2, 1, 'm/s²');
  const accelDisplay = accelPrimary ? (accelMs2 ? `${accelPrimary} (${accelMs2})` : accelPrimary) : 'Not recorded';
  const gyroDisplay = formatMetric(incident?.gyro_dps, 1, '°/s') || 'Not recorded';
  const tiltDisplay =
    incident?.tilt_deg != null && incident.tilt_deg !== '' && Number.isFinite(Number(incident.tilt_deg))
      ? `${Number(incident.tilt_deg).toFixed(1)}°`
      : 'Not recorded';
  const deltaDisplay = formatMetric(incident?.impact_delta_g, 2, 'g') || 'Not recorded';

  const accuracyText =
    incident?.location_accuracy_m != null &&
    incident.location_accuracy_m !== '' &&
    Number.isFinite(Number(incident.location_accuracy_m))
      ? `±${Number(incident.location_accuracy_m).toFixed(1)} m`
      : null;

  const incidentStatusText = safeText(incident?.status, 'ACTIVE');
  const expiresDisplay = incident?.expires_at ? formatDateTimeString(incident.expires_at, '') : '';
  const recordedDisplay = formatDateTimeString(incident?.timestamp, 'Unknown');
  const gpsFixDisplay = incident?.location_timestamp
    ? formatDateTimeString(incident.location_timestamp, 'Unavailable')
    : '';
  const callInitiatedDisplay = incident?.call_initiated_at
    ? formatDateTimeString(incident.call_initiated_at, 'Unknown')
    : '';

  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'var(--bg-main)',
        color: 'var(--text-primary)',
        padding: '1rem'
      }}
    >
      <div
        style={{
          maxWidth: '960px',
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '1rem'
        }}
      >
        {/* Top Branding & Security Scope Bar */}
        <div className="card" style={{ padding: '1rem 1.15rem' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
              flexWrap: 'wrap'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
              <div className="brand-mark">
                <ShieldAlert size={20} />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  GuardianPi <span className="brand-version">2.0</span>
                </div>
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Shared Emergency Incident Report
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
              <span className="badge info">
                <Lock size={12} />
                Read-Only Scoped Link
              </span>
              {expiresDisplay && (
                <span className="badge muted">
                  <Clock size={12} />
                  Expires {expiresDisplay}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Loading State */}
        {loading && (
          <div className="card" style={{ padding: '2rem 1.25rem', textAlign: 'center' }}>
            <RefreshCw size={24} className="spin" style={{ color: 'var(--accent-blue)', marginBottom: '0.6rem' }} />
            <div style={{ fontWeight: 600 }}>Loading emergency incident details...</div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: '0.3rem' }}>
              Verifying scoped access token
            </div>
          </div>
        )}

        {/* Invalid / Expired / Revoked / Network Error State */}
        {!loading && errorState && (
          <div className="card" style={{ padding: '1.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.85rem' }}>
              <AlertTriangle size={24} color="#EF4444" style={{ flexShrink: 0, marginTop: '2px' }} />
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 700, fontSize: '1.02rem', marginBottom: '0.35rem' }}>
                  {safeText(errorState.title, 'Incident Link Unavailable')}
                </div>
                <div style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                  {safeText(errorState.message, 'Unable to load this emergency incident.')}
                </div>
                {errorState.retryable && onRetryIncident && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={onRetryIncident}
                    style={{ marginTop: '0.9rem' }}
                  >
                    <RefreshCw size={14} />
                    Try Again
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Loaded Incident Details */}
        {!loading && incident && (
          <>
            {Boolean(incident.is_simulated) && (
              <div className="notice-banner warning">
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>
                  <strong>Simulated Incident:</strong> This report was generated during an offline test or simulation and does not represent a physical hardware crash.
                </span>
              </div>
            )}

            {incidentStatusText === 'CANCELLED' && (
              <div className="notice-banner info">
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>
                  <strong>Alert Cancelled:</strong> This incident was marked safe / cancelled during the cancellation window.
                </span>
              </div>
            )}

            {/* Primary Incident Overview + Location */}
            <div className="card" style={{ padding: '1.15rem' }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: '0.85rem',
                  flexWrap: 'wrap',
                  marginBottom: '1rem'
                }}
              >
                <div>
                  <div style={{ fontSize: '0.74rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)' }}>
                    Incident Identifier
                  </div>
                  <div className="mono" style={{ fontSize: '1.15rem', fontWeight: 700, marginTop: '0.15rem' }}>
                    {safeText(incident.incident_id, 'Unknown')}
                  </div>
                  <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '0.25rem' }}>
                    Vehicle: <strong className="mono">{safeText(incident.vehicle_id, 'N/A')}</strong> • Recorded:{' '}
                    <strong>{recordedDisplay}</strong>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <span
                    className={`badge ${
                      incidentStatusText === 'RESOLVED'
                        ? 'success'
                        : incidentStatusText === 'CANCELLED'
                          ? 'muted'
                          : 'danger'
                    }`}
                  >
                    {incidentStatusText}
                  </span>
                  <span className={`badge ${safeText(locMeta?.tone, 'warning')}`}>
                    {safeText(locMeta?.label, 'Location Info')}
                  </span>
                </div>
              </div>

              {/* Incident Location Snapshot Box */}
              <div
                style={{
                  padding: '0.9rem',
                  borderRadius: '0.6rem',
                  border: '1px solid var(--border-color)',
                  background: 'rgba(15, 23, 42, 0.45)'
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: '0.9rem',
                    flexWrap: 'wrap'
                  }}
                >
                  <div style={{ flex: '1 1 260px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 600, fontSize: '0.9rem' }}>
                      <MapPin size={16} color={locMeta?.isMobileGps ? '#10B981' : '#F59E0B'} />
                      <span>{safeText(incident.location_name, 'Incident Location Snapshot')}</span>
                    </div>

                    {hasCoords ? (
                      <div className="mono" style={{ fontSize: '0.84rem', color: 'var(--text-primary)', marginTop: '0.35rem' }}>
                        {safeText(incident.latitude)}, {safeText(incident.longitude)}
                      </div>
                    ) : (
                      <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                        GPS coordinates unavailable for this incident.
                      </div>
                    )}

                    <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.35rem', lineHeight: 1.45 }}>
                      Source: <strong>{safeText(locMeta?.label, 'Unavailable')}</strong>
                      {accuracyText && (
                        <> • Estimated accuracy: <strong>{accuracyText}</strong></>
                      )}
                      {gpsFixDisplay && (
                        <> • GPS fix time: <span className="mono">{gpsFixDisplay}</span></>
                      )}
                      {!locMeta?.isMobileGps && incident.location_fallback_reason && (
                        <> ({safeText(incident.location_fallback_reason, '')})</>
                      )}
                    </div>
                  </div>

                  {safeMapsUrl && (
                    <a
                      href={safeMapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary"
                      style={{ textDecoration: 'none', flexShrink: 0 }}
                    >
                      <Navigation size={15} />
                      Open in Google Maps
                      <ExternalLink size={13} />
                    </a>
                  )}
                </div>
              </div>
            </div>

            {/* Impact Telemetry & Emergency Notifications */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))',
                gap: '1rem'
              }}
            >
              <div className="card" style={{ padding: '1.05rem' }}>
                <div className="card-title" style={{ marginBottom: '0.55rem' }}>
                  <Activity size={17} color="#38BDF8" />
                  Impact Telemetry
                </div>
                <TelemetryRow label="Peak Acceleration" value={accelDisplay} />
                <TelemetryRow label="Angular Velocity" value={gyroDisplay} />
                <TelemetryRow label="Estimated Tilt" value={tiltDisplay} />
                <TelemetryRow label="Impact Delta" value={deltaDisplay} />
                <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', marginTop: '0.65rem' }}>
                  Trigger: <strong>{safeText(incident.trigger_reason, 'Hardware accident trigger')}</strong>
                  {incident.sensor_data_source ? ` (${safeText(incident.sensor_data_source, '')})` : ''}
                </div>
              </div>

              <div className="card" style={{ padding: '1.05rem' }}>
                <div className="card-title" style={{ marginBottom: '0.7rem' }}>
                  <MessageSquare size={17} color="#F59E0B" />
                  Emergency Notification Status
                </div>

                {/* SMS Status */}
                <div
                  style={{
                    padding: '0.7rem',
                    borderRadius: '0.5rem',
                    border: '1px solid var(--border-color)',
                    marginBottom: '0.75rem'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>Twilio Emergency SMS</span>
                    <span className={`badge ${smsTone}`}>{smsStatusText}</span>
                  </div>
                  <div style={{ fontSize: '0.77rem', color: 'var(--text-secondary)', marginTop: '0.35rem', lineHeight: 1.4 }}>
                    {safeText(incident.sms_status_note, 'SMS status tracked by GuardianPi backend.')}
                  </div>
                </div>

                {/* Automatic SIM Call Status */}
                <div
                  style={{
                    padding: '0.7rem',
                    borderRadius: '0.5rem',
                    border: '1px solid var(--border-color)'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                      <PhoneCall size={14} />
                      Automatic SIM Call
                    </span>
                    <span className={`badge ${callTone}`}>{safeText(callMeta?.label, 'Unknown')}</span>
                  </div>
                  <div style={{ fontSize: '0.77rem', color: 'var(--text-secondary)', marginTop: '0.35rem', lineHeight: 1.4 }}>
                    {safeText(incident.call_status_note, safeText(callMeta?.note, 'SIM call status unavailable.'))}
                  </div>
                  {(incident.call_recipient_masked || callInitiatedDisplay) && (
                    <div className="mono" style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
                      {incident.call_recipient_masked ? `Recipient: ${safeText(incident.call_recipient_masked, '')}` : ''}
                      {incident.call_recipient_masked && callInitiatedDisplay ? ' • ' : ''}
                      {callInitiatedDisplay ? `Initiated: ${callInitiatedDisplay}` : ''}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Captured Accident Evidence Gallery */}
            <div className="card" style={{ padding: '1.05rem' }}>
              <div className="card-header" style={{ marginBottom: '0.75rem' }}>
                <div>
                  <div className="card-title">
                    <ImageIcon size={17} color="#38BDF8" />
                    Captured Accident Evidence ({images.length})
                  </div>
                  <div className="card-subtitle">
                    Frames scoped exclusively to incident {safeText(incident.incident_id, 'N/A')}. Tap any image to view full screen.
                  </div>
                </div>
              </div>

              {images.length === 0 ? (
                <div
                  style={{
                    padding: '1.5rem 1rem',
                    borderRadius: '0.55rem',
                    border: '1px dashed var(--border-color)',
                    textAlign: 'center',
                    color: 'var(--text-muted)',
                    fontSize: '0.84rem'
                  }}
                >
                  No evidence images were captured or uploaded for this incident.
                </div>
              ) : (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(195px, 1fr))',
                    gap: '0.85rem'
                  }}
                >
                  {images.map((img, idx) => {
                    const imgKey = img?.id || idx;
                    const isFailed = Boolean(failedImages[imgKey]) || !img?.url;
                    return (
                      <div
                        key={imgKey}
                        style={{
                          borderRadius: '0.55rem',
                          border: '1px solid var(--border-color)',
                          background: 'var(--bg-sidebar)',
                          overflow: 'hidden',
                          display: 'flex',
                          flexDirection: 'column'
                        }}
                      >
                        {isFailed ? (
                          <div
                            style={{
                              aspectRatio: '16 / 10',
                              display: 'flex',
                              flexDirection: 'column',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '0.35rem',
                              padding: '0.75rem',
                              color: 'var(--text-muted)',
                              fontSize: '0.76rem',
                              textAlign: 'center'
                            }}
                          >
                            <ImageOff size={22} />
                            <span>Image unavailable on server</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setLightboxImage(img)}
                            style={{
                              padding: 0,
                              border: 'none',
                              background: 'transparent',
                              cursor: 'pointer',
                              position: 'relative',
                              aspectRatio: '16 / 10',
                              width: '100%',
                              overflow: 'hidden'
                            }}
                            aria-label={`View evidence frame ${idx + 1} full screen`}
                          >
                            <img
                              src={safeText(img.url, '')}
                              alt={`Evidence frame ${idx + 1} for ${safeText(incident.incident_id, 'incident')}`}
                              onError={() => setFailedImages((prev) => ({ ...prev, [imgKey]: true }))}
                              style={{
                                width: '100%',
                                height: '100%',
                                objectFit: 'cover',
                                display: 'block'
                              }}
                            />
                            <span
                              style={{
                                position: 'absolute',
                                right: '0.45rem',
                                bottom: '0.45rem',
                                background: 'rgba(11, 16, 25, 0.78)',
                                color: '#F1F5F9',
                                borderRadius: '0.35rem',
                                padding: '0.2rem 0.35rem',
                                display: 'inline-flex',
                                alignItems: 'center'
                              }}
                            >
                              <Maximize2 size={12} />
                            </span>
                          </button>
                        )}
                        <div style={{ padding: '0.5rem 0.65rem', fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Frame #{idx + 1}</div>
                          <div className="mono" style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                            {formatDateTimeString(img?.timestamp, 'Timestamp unavailable')}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Independent Nearby Hospitals Lookup */}
            <SharedIncidentErrorBoundary
              inline
              fallbackTitle="Nearby Hospital Section Unavailable"
              fallbackMessage="Could not display hospital lookup details, but the incident information above remains intact."
            >
              {hasCoords ? (
                <HospitalPanel
                  hospitalsData={hospitalsData}
                  loading={hospitalsLoading}
                  accident={incident}
                  latitude={incident.latitude}
                  longitude={incident.longitude}
                  onRefresh={onRefreshHospitals}
                />
              ) : (
                <div className="card" style={{ padding: '1.05rem' }}>
                  <div className="card-title" style={{ marginBottom: '0.35rem' }}>
                    <MapPin size={17} color="#F59E0B" />
                    Nearby Hospitals
                  </div>
                  <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                    Nearby hospital lookup is unavailable because this incident does not contain GPS coordinates.
                  </div>
                </div>
              )}
            </SharedIncidentErrorBoundary>
          </>
        )}

        <div style={{ textAlign: 'center', fontSize: '0.73rem', color: 'var(--text-muted)', padding: '0.35rem 0 1rem' }}>
          GuardianPi 2.0 • Read-only emergency incident viewer. Administrative actions, operator logs, and other incidents are not accessible from this link.
        </div>
      </div>

      <ImageLightbox
        image={lightboxImage}
        imagesList={images}
        onClose={() => setLightboxImage(null)}
        onNavigate={(nextImg) => setLightboxImage(nextImg)}
      />
    </div>
  );
}

function SharedIncidentContainer({ token }) {
  const [incident, setIncident] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorState, setErrorState] = useState(null);
  const [hospitalsData, setHospitalsData] = useState(null);
  const [hospitalsLoading, setHospitalsLoading] = useState(false);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const [hospitalRefreshSeq, setHospitalRefreshSeq] = useState(0);

  const isValidFormat = Boolean(token && TOKEN_FORMAT_RE.test(token));

  useEffect(() => {
    let active = true;
    if (!isValidFormat) {
      Promise.resolve().then(() => {
        if (!active) return;
        setIncident(null);
        setErrorState({
          title: 'Invalid Emergency Incident Link',
          message: 'This emergency link format is invalid or incomplete. Please request a fresh link from the emergency SMS or GuardianPi operator.',
          retryable: false
        });
        setLoading(false);
      });
      return () => {
        active = false;
      };
    }

    (async () => {
      setLoading(true);
      setErrorState(null);
      try {
        const data = await fetchSharedIncident(token);
        if (!active) return;
        if (data?.success && data?.incident) {
          setIncident(data.incident);
        } else {
          setErrorState({
            title: 'Incident Unavailable',
            message: data?.error || 'Unable to load this emergency incident.',
            retryable: true
          });
        }
      } catch (err) {
        if (!active) return;
        const msg = err?.message || 'Unable to load incident details.';
        const lower = msg.toLowerCase();
        let title = 'Incident Link Unavailable';
        let retryable = false;
        if (lower.includes('expired')) {
          title = 'Emergency Link Expired';
        } else if (lower.includes('revoked') || lower.includes('cancelled')) {
          title = 'Emergency Link Revoked or Cancelled';
        } else if (lower.includes('rate limit')) {
          title = 'Too Many Requests';
          retryable = true;
        } else if (lower.includes('network') || lower.includes('timeout') || lower.includes('502') || lower.includes('503') || lower.includes('failed to fetch')) {
          title = 'Connection Issue';
          retryable = true;
        }
        setIncident(null);
        setErrorState({ title, message: msg, retryable });
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [token, isValidFormat, refreshSeq]);

  const loadIncident = useCallback(() => {
    setRefreshSeq((n) => n + 1);
  }, []);

  const hasCoords = hasValidCoordinates(incident);

  const loadHospitals = useCallback(
    async (refresh = false) => {
      if (!isValidFormat || !hasCoords) return;
      setHospitalsLoading(true);
      try {
        const res = await fetchSharedIncidentHospitals(token, refresh);
        setHospitalsData(res);
      } catch (err) {
        setHospitalsData((prev) => ({
          ...(prev || {}),
          available: false,
          error: err?.message || 'Nearby hospital lookup temporarily unavailable.',
          hospitals: prev?.hospitals || []
        }));
      } finally {
        setHospitalsLoading(false);
      }
    },
    [token, isValidFormat, hasCoords]
  );

  useEffect(() => {
    let active = true;
    if (!incident || !isValidFormat || !hasCoords) return () => { active = false; };
    const forceRefresh = hospitalRefreshSeq > 0;
    (async () => {
      setHospitalsLoading(true);
      try {
        const res = await fetchSharedIncidentHospitals(token, forceRefresh);
        if (active) setHospitalsData(res);
      } catch (err) {
        if (active) {
          setHospitalsData((prev) => ({
            ...(prev || {}),
            available: false,
            error: err?.message || 'Nearby hospital lookup temporarily unavailable.',
            hospitals: prev?.hospitals || []
          }));
        }
      } finally {
        if (active) setHospitalsLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [incident, token, isValidFormat, hasCoords, hospitalRefreshSeq]);

  const handleRefreshHospitals = useCallback(() => {
    if (hospitalRefreshSeq === 0) {
      setHospitalRefreshSeq(1);
    } else {
      loadHospitals(true);
    }
  }, [hospitalRefreshSeq, loadHospitals]);

  return (
    <SharedIncidentContent
      incident={incident}
      loading={loading}
      errorState={errorState}
      hospitalsData={hospitalsData}
      hospitalsLoading={hospitalsLoading}
      onRetryIncident={loadIncident}
      onRefreshHospitals={handleRefreshHospitals}
    />
  );
}

export default function SharedIncidentPage({ token }) {
  return (
    <SharedIncidentErrorBoundary
      fallbackTitle="Unable to Load Shared Incident Page"
      fallbackMessage="An unexpected error occurred while rendering this emergency incident page. Please reload or reopen the incident link."
    >
      <SharedIncidentContainer token={token} />
    </SharedIncidentErrorBoundary>
  );
}
