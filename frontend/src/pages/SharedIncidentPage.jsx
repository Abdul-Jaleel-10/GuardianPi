import React, { Component, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Hospital,
  ImageOff,
  Link2Off,
  LifeBuoy,
  Loader2,
  MapPin,
  MessageSquare,
  MinusCircle,
  Navigation,
  PhoneCall,
  RefreshCw,
  WifiOff
} from 'lucide-react';
import { fetchSharedIncident, fetchSharedIncidentHospitals } from '../services/api';
import { formatDateTimeString, parseServerTimestamp } from '../utils/formatters';
import {
  callState,
  clockTime,
  fmtG,
  incidentState,
  isDemo,
  locationState,
  messageState,
  shortDate,
  timeAgo,
  whenText, placeName } from '../utils/labels';
import { Banner, Pill } from '../components/ui';
import Logo from '../components/brand/Logo';
import SharedHospitals from '../components/shared/SharedHospitals';
import PhotoViewer from '../components/shared/PhotoViewer';
import ShareLocationButton from '../components/shared/ShareLocationButton';
import './shared-incident.css';

const TOKEN_FORMAT_RE = /^[A-Za-z0-9_-]{16,64}$/;
const REFRESH_MS = 12000;
const CLOCK_TICK_MS = 30000;

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function safeText(value, fallback = '') {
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

/** Maps link that never contains "None" and only ever points at https. */
function safeMapsUrl(incident) {
  if (!hasValidCoordinates(incident)) return null;
  const given = incident.maps_url ? String(incident.maps_url) : '';
  if (given.startsWith('https://') && !given.includes('None')) return given;
  return `https://www.google.com/maps?q=${encodeURIComponent(String(incident.latitude))},${encodeURIComponent(String(incident.longitude))}`;
}

function sentenceCase(code) {
  const s = String(code).replace(/[_-]+/g, ' ').trim().toLowerCase();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

function triggerWords(code) {
  if (!code) return null;
  const c = String(code);
  if (/test/i.test(c)) return 'Link test';
  if (/sos|manual|button/i.test(c)) return 'Emergency button pressed';
  if (/impact|accel|threshold|crash/i.test(c)) return 'Strong impact detected';
  const words = sentenceCase(c);
  return /\d/.test(words) ? 'Sensor reading' : words;
}

function sourceWords(code) {
  if (!code) return null;
  const c = String(code);
  if (/simulat|demo/i.test(c)) return 'Demo data';
  if (/test/i.test(c)) return 'Link test';
  if (/legacy/i.test(c)) return 'Older upload';
  if (/hardware|mpu|esp/i.test(c)) return 'Bike unit';
  const words = sentenceCase(c);
  return /\d/.test(words) ? 'Bike unit' : words;
}

/**
 * The backend's own notes are written for operators and mention carriers and phone
 * internals. Use one only when it reads as plain language; otherwise use our wording.
 */
const JARGON_WORDS_RE = /twilio|\bsim\b|intent|companion|backend|queue|carrier|handset|dialer|revalidat|permission|android|answer|\bapi\b/i;
const ALL_CAPS_RE = /[A-Z]{3,}/;
function plainNote(backendNote, fallback) {
  const text = safeText(backendNote, '').trim();
  if (text && !JARGON_WORDS_RE.test(text) && !ALL_CAPS_RE.test(text) && text.length < 160) return text;
  return fallback;
}

/** Call wording for this page: plain, and never claims the call was picked up. */
const CALL_WORDING = {
  CALL_INITIATED: { note: "The call was started from the rider's phone. We can't tell whether anyone picked up." },
  CALL_BLOCKED: { note: 'The phone stopped the automatic call. Contact the emergency contact directly.' },
  PERMISSION_UNAVAILABLE: { label: 'Not placed', note: "The rider's phone was not set up to place the call. Contact the emergency contact directly." }
};

function makeClockSnapshot(serverTime) {
  const d = parseServerTimestamp(serverTime);
  return { serverTime, server: d ? d.getTime() : null, client: Date.now() };
}

/** "Now" in the server's clock, so a phone with a wrong clock or time zone still shows the right age. */
function useNowMs(serverTime) {
  const [snap, setSnap] = useState(() => makeClockSnapshot(serverTime));
  const [clientNow, setClientNow] = useState(snap.client);

  if (snap.serverTime !== serverTime) {
    const next = makeClockSnapshot(serverTime);
    setSnap(next);
    setClientNow(next.client);
  }

  useEffect(() => {
    const id = setInterval(() => setClientNow(Date.now()), CLOCK_TICK_MS);
    return () => clearInterval(id);
  }, []);

  return snap.server != null ? snap.server + Math.max(0, clientNow - snap.client) : clientNow;
}

function expiryText(expiresAt, nowMs) {
  if (!expiresAt) return '';
  const d = parseServerTimestamp(expiresAt);
  if (!d) return `Link expires ${formatDateTimeString(expiresAt, '')}`.trim();
  const ms = d.getTime() - nowMs;
  if (ms <= 0) return 'This link has expired';
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) return `Link expires in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.round(ms / 3600000);
  if (hours < 72) return `Link expires in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  const days = Math.round(hours / 24);
  return `Link expires in ${days} days`;
}

/** "19 Dec 2026", with "Today" or "Yesterday" in front when that is true. */
function dayText(ts) {
  const d = parseServerTimestamp(ts);
  if (!d) return '';
  const full = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const rel = shortDate(ts);
  return rel === 'Today' || rel === 'Yesterday' ? `${rel}, ${full}` : full;
}

/* ------------------------------------------------------------------ */
/* Frame: header shared by every state                                 */
/* ------------------------------------------------------------------ */

function ViewerHeader() {
  return (
    <header className="si-header">
      <div className="si-header-inner">
        <Logo size={30} tone="light" />
        <span className="si-header-tag">Emergency view</span>
      </div>
    </header>
  );
}

function ErrorFooter() {
  return (
    <footer className="si-footer si-footer-brand">
      <span className="si-rule" aria-hidden="true" />
      <span>GuardianPi · Intelligent Motorcycle Safety &amp; Emergency Response</span>
    </footer>
  );
}

/* ------------------------------------------------------------------ */
/* Error boundary (kept as an export; used page-wide and for hospitals) */
/* ------------------------------------------------------------------ */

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
    const title = safeText(this.props.fallbackTitle, 'This page could not be shown');
    const message =
      safeText(this.props.fallbackMessage, '') || 'Something went wrong while showing this incident. Reload to try again.';

    if (isInline) {
      return (
        <Banner tone="warn">
          <strong>{title}</strong>
          <div>{message}</div>
        </Banner>
      );
    }

    return (
      <div className="si-page">
        <ViewerHeader />
        <main className="si-main si-main-narrow">
          <div className="si-error" role="alert">
            <span className="si-error-icon warn" aria-hidden="true"><AlertTriangle size={26} /></span>
            <h1>{title}</h1>
            <p>{message}</p>
            {typeof window !== 'undefined' && (
              <button type="button" className="btn btn-primary btn-lg" onClick={() => window.location.reload()}>
                <RefreshCw size={18} aria-hidden="true" /> Reload page
              </button>
            )}
          </div>
          <ErrorFooter />
        </main>
      </div>
    );
  }
}

/* ------------------------------------------------------------------ */
/* Page sections                                                       */
/* ------------------------------------------------------------------ */

function statusView(state, demo) {
  if (state.key === 'cancelled') {
    return { tone: 'neutral', pill: { tone: '', text: 'False alarm' }, title: 'Cancelled as a false alarm', sub: 'No help was requested.', live: false };
  }
  if (state.key === 'resolved') {
    return {
      tone: 'ok',
      pill: { tone: 'ok', text: 'Resolved' },
      title: demo ? 'Demo incident marked resolved' : 'Incident marked resolved',
      sub: 'This motorcycle accident was closed as resolved.',
      live: false
    };
  }
  const title = demo ? 'Demo: motorcycle accident detected' : 'Motorcycle accident detected';
  if (state.key === 'deciding') {
    return { tone: 'warn', pill: { tone: 'warn', text: 'Rider can still cancel' }, title, sub: 'The rider has a short time to cancel a false alarm. Messages go out when it ends.', live: true };
  }
  return { tone: 'bad', pill: { tone: 'bad', text: 'Needs attention' }, title, sub: 'Check on the rider and arrange help.', live: true };
}

function StatusCard({ incident, nowMs }) {
  const state = incidentState(incident);
  const demo = isDemo(incident);
  const view = statusView(state, demo);
  const tone = demo ? 'demo' : view.tone;
  const pill = demo ? { tone: 'demo', text: 'Demo' } : view.pill;
  const vehicle = safeText(incident.vehicle_id, '');
  const id = safeText(incident.incident_id, '');

  const clock = clockTime(incident.timestamp);
  const day = dayText(incident.timestamp);
  const ago = timeAgo(incident.timestamp, nowMs);
  const fallbackWhen = !clock ? formatDateTimeString(incident.timestamp, '') : '';

  return (
    <section className={`si-hero ${tone}`} aria-labelledby="si-title">
      <div className="si-hero-top">
        <span className={`si-badge ${pill.tone}`}>
          {view.live && !demo && <span className="si-live" aria-hidden="true" />}
          {pill.text}
        </span>
      </div>
      <h1 id="si-title" className="si-headline">{view.title}</h1>
      {view.sub && <p className="si-sub">{view.sub}</p>}
      {incident.severity_level && incident.severity_level !== 'UNASSESSED' && incident.severity_level !== 'PENDING' && (
        <div className={`si-badge ${incident.severity_level === 'HIGH' || incident.severity_level === 'FAILED_FALLBACK' ? 'bad' : 'warn'}`} style={{ marginTop: 10 }}>
          {incident.severity_level === 'FAILED_FALLBACK'
            ? 'Severity: HIGH (fail-safe) · Emergency hospital recommended'
            : incident.severity_level === 'HIGH'
              ? 'Severity: HIGH · Emergency hospital / ambulance recommended'
              : incident.recommended_action === 'POLICE_STATION'
                ? 'Severity: MEDIUM · Police station / minor report recommended'
                : 'Severity: MEDIUM · Trauma clinic recommended'}
        </div>
      )}
      {incident.severity_summary && (
        <p className="si-muted" style={{ marginTop: 6 }}>{safeText(incident.severity_summary, '')}</p>
      )}

      {(clock || ago || fallbackWhen) && (
        <dl className="si-when">
          <div>
            <dt>Detected at</dt>
            <dd className="si-when-v">{clock || fallbackWhen}</dd>
            {day && <dd className="si-when-s">{day}</dd>}
          </div>
          {ago && (
            <div>
              <dt>How long ago</dt>
              <dd className="si-when-v">{ago}</dd>
            </div>
          )}
        </dl>
      )}

      {(vehicle || id) && (
        <dl className="si-meta">
          {vehicle && (
            <div>
              <dt>Rider&rsquo;s vehicle</dt>
              <dd className="id">{vehicle}</dd>
            </div>
          )}
          {id && (
            <div>
              <dt>Incident</dt>
              <dd className="id">{id}</dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}

function SectionTitle({ icon: Icon, id, children, tone = '' }) {
  return (
    <div className="si-h2-row">
      <span className={`si-pin ${tone}`} aria-hidden="true"><Icon size={19} /></span>
      <h2 id={id} className="si-h2">{children}</h2>
    </div>
  );
}

function WhereCard({ incident, nowMs }) {
  const loc = locationState(incident);
  const hasCoords = hasValidCoordinates(incident);
  const mapsUrl = safeMapsUrl(incident);
  const name = placeName(incident) || '';
  const fixTime = incident.location_timestamp ? whenText(incident.location_timestamp, nowMs) : '';
  const pinTone = !hasCoords ? 'warn' : loc.tone === 'warn' ? 'warn' : 'neutral';
  const accuracy =
    incident.location_accuracy_m != null && incident.location_accuracy_m !== '' && Number.isFinite(Number(incident.location_accuracy_m))
      ? `About ${Math.round(Number(incident.location_accuracy_m))} m`
      : null;

  return (
    <section className="si-card" aria-labelledby="si-where">
      <SectionTitle icon={MapPin} id="si-where" tone={pinTone}>Rider&rsquo;s location</SectionTitle>

      {hasCoords ? (
        <div className="si-stack">
          {name && <p className="si-place">{name}</p>}
          {loc.tone === 'warn' && loc.note && <Banner tone="warn">{loc.note}</Banner>}
          {mapsUrl && (
            <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-lg btn-block si-maps">
              <Navigation size={21} aria-hidden="true" /> Open in Maps
            </a>
          )}
          <dl className="si-facts">
            <div>
              <dt>Coordinates</dt>
              <dd className="si-coords">{`${safeText(incident.latitude)}, ${safeText(incident.longitude)}`}</dd>
            </div>
            <div>
              <dt>Source</dt>
              <dd>{loc.label}</dd>
            </div>
            <div>
              <dt>Accuracy</dt>
              <dd>{accuracy || 'Not recorded'}</dd>
            </div>
            {fixTime && (
              <div>
                <dt>{loc.tone === 'warn' ? 'Last position recorded' : 'Position recorded'}</dt>
                <dd>{fixTime}</dd>
              </div>
            )}
          </dl>
          {loc.tone !== 'warn' && loc.note && loc.tone !== 'ok' && <p className="si-muted">{loc.note}</p>}
        </div>
      ) : (
        <Banner tone="warn">{loc.note || 'No GPS position was available. Call the rider.'}</Banner>
      )}
    </section>
  );
}

function GuidanceCard({ incident }) {
  const mapsUrl = safeMapsUrl(incident);
  return (
    <section className="si-card" aria-labelledby="si-help">
      <SectionTitle icon={LifeBuoy} id="si-help" tone="neutral">Helping the rider</SectionTitle>
      <ol className="si-steps">
        <li>
          <span className="si-num" aria-hidden="true">1</span>
          <div>
            <strong>Call the rider.</strong>
            <p>If you have their number, call now. Do not wait for more information.</p>
          </div>
        </li>
        <li>
          <span className="si-num" aria-hidden="true">2</span>
          <div>
            <strong>Call your local emergency number if they need help.</strong>
            <p>GuardianPi has not called an ambulance or any emergency service. Give them the location below.</p>
          </div>
        </li>
        <li>
          <span className="si-num" aria-hidden="true">3</span>
          <div>
            <strong>Share the location with anyone who can reach them sooner.</strong>
            {mapsUrl && <div className="si-share"><ShareLocationButton url={mapsUrl} /></div>}
          </div>
        </li>
      </ol>
    </section>
  );
}

function stepIconTone(state) {
  return state.tone === 'info' ? 'warn' : state.tone;
}

function StateIcon({ state }) {
  if (state.tone === 'ok') return <CheckCircle2 size={14} aria-hidden="true" />;
  if (state.tone === 'bad') return <AlertTriangle size={14} aria-hidden="true" />;
  if (state.tone === 'warn' || state.tone === 'info') return <Clock size={14} aria-hidden="true" />;
  return <MinusCircle size={14} aria-hidden="true" />;
}

function NoticeRow({ icon: Lead, title, state, note, extra }) {
  return (
    <li className="si-notice">
      <span className={`si-notice-icon ${stepIconTone(state)}`} aria-hidden="true"><Lead size={18} /></span>
      <div className="si-notice-body">
        <div className="si-notice-top">
          <span className="si-notice-title">{title}</span>
          <Pill tone={state.tone}><StateIcon state={state} /> {state.label}</Pill>
        </div>
        {note && <p className="si-notice-note">{note}</p>}
        {extra}
      </div>
    </li>
  );
}

function DoneCard({ incident, nowMs }) {
  const msg = messageState(incident);
  const rawCall = callState(incident);
  const wording = CALL_WORDING[String(incident.call_status || '').toUpperCase()] || {};
  const call = { ...rawCall, label: wording.label || rawCall.label, note: wording.note || rawCall.note };
  const masked = safeText(incident.call_recipient_masked, '');
  const callAt = incident.call_initiated_at ? whenText(incident.call_initiated_at, nowMs) : '';

  const callExtra = (masked || callAt) ? (
    <div className="si-notice-extra">
      {masked && <div>{`Number called: ${masked}`}</div>}
      {callAt && <div>{`Call started ${callAt}`}</div>}
    </div>
  ) : null;

  return (
    <section className="si-card" aria-labelledby="si-done">
      <SectionTitle icon={MessageSquare} id="si-done" tone="neutral">Emergency contact alerts</SectionTitle>
      <ul className="si-notices">
        <NoticeRow
          icon={MessageSquare}
          title="Text message"
          state={msg}
          note={plainNote(incident.sms_status_note, msg.note)}
        />
        <NoticeRow
          icon={PhoneCall}
          title="Phone call"
          state={call}
          note={plainNote(incident.call_status_note, call.note)}
          extra={callExtra}
        />
      </ul>
      <p className="si-fine">Sent by the rider&rsquo;s GuardianPi to the emergency contact. This does not mean emergency services or hospitals were contacted.</p>
    </section>
  );
}

function PhotosCard({ incident, images, failed, onFail, onOpen }) {
  const active = incident.status === 'ACTIVE';
  return (
    <section className="si-card" aria-labelledby="si-photos">
      <SectionTitle icon={Camera} id="si-photos" tone="neutral">{images.length > 0 ? `Accident photos (${images.length})` : 'Accident photos'}</SectionTitle>
      {images.length === 0 ? (
        <div className="si-stack">
          <p>No photos arrived.</p>
          {active && <p className="si-muted">New photos appear here automatically.</p>}
        </div>
      ) : (
        <>
          <ul className="si-photos">
            {images.map((img, idx) => {
              const key = img?.id ?? idx;
              const broken = Boolean(failed[key]) || !img?.url;
              const taken = img?.timestamp ? clockTime(img.timestamp) : '';
              return (
                <li key={key}>
                  {broken ? (
                    <div className="si-photo si-photo-fail">
                      <ImageOff size={22} aria-hidden="true" />
                      <span>Photo {idx + 1} could not be loaded</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="si-photo"
                      onClick={() => onOpen(img)}
                      aria-label={taken ? `Open photo ${idx + 1}, taken at ${taken}` : `Open photo ${idx + 1}`}
                    >
                      <img
                        src={safeText(img.url)}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        onError={() => onFail(key)}
                      />
                      <span className="si-photo-n" aria-hidden="true">{idx + 1}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="si-fine">Tap a photo to see it larger. Captured by the bike unit when the impact was detected. Informational only, not certified forensic evidence.</p>
        </>
      )}
    </section>
  );
}

function HospitalsCard({ incident, hasCoords, hospitalsData, hospitalsLoading, onRefreshHospitals }) {
  const ftype = hospitalsData?.facility_type || incident?.recommended_facility_type || 'hospital';
  const title = hospitalsData?.facility_label || (
    ftype === 'police' ? 'Nearby police stations' : ftype === 'clinic' ? 'Nearby trauma clinics' : 'Nearby hospitals'
  );
  return (
    <section className="si-card" aria-labelledby="si-hosp">
      <SectionTitle icon={Hospital} id="si-hosp" tone="neutral">{title}</SectionTitle>
      <SharedIncidentErrorBoundary
        inline
        fallbackTitle="Nearby places could not be shown"
        fallbackMessage="The rest of this page still works."
      >
        {hasCoords ? (
          <SharedHospitals
            data={hospitalsData}
            loading={hospitalsLoading}
            incident={incident}
            onRefresh={onRefreshHospitals}
          />
        ) : (
          <p className="si-muted">
            {ftype === 'police'
              ? 'Police stations cannot be looked up because there is no GPS position for this incident.'
              : ftype === 'clinic'
                ? 'Trauma clinics cannot be looked up because there is no GPS position for this incident.'
                : 'Hospitals cannot be looked up because there is no GPS position for this incident.'}
          </p>
        )}
      </SharedIncidentErrorBoundary>
    </section>
  );
}

function roundedMetric(value, unit) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return null;
  return `${Math.round(Number(value))}${unit}`;
}

function DetailsBlock({ incident, nowMs }) {
  const rows = [
    ['Peak impact', fmtG(incident.accel_g)],
    ['Rotation rate', roundedMetric(incident.gyro_dps, ' degrees per second')],
    ['Estimated tilt', roundedMetric(incident.tilt_deg, '° from the recorded baseline')],
    ['Sudden change', fmtG(incident.impact_delta_g)],
    ['What triggered it', triggerWords(incident.trigger_reason)],
    ['Sensor', sourceWords(incident.sensor_data_source)],
    ['GPS position recorded', incident.location_timestamp ? whenText(incident.location_timestamp, nowMs) : null],
    ['Crash recorded', incident.timestamp ? whenText(incident.timestamp, nowMs) : null]
  ].filter(([, value]) => value);

  if (rows.length === 0) return null;

  return (
    <details className="si-more">
      <summary>More details</summary>
      <div className="si-more-body">
        <dl className="si-kv">
          {rows.map(([label, value]) => (
            <React.Fragment key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </React.Fragment>
          ))}
        </dl>
        <p className="si-fine">Sensor values are informational, not certified forensic evidence.</p>
      </div>
    </details>
  );
}

const ERROR_ICONS = { expired: Clock, revoked: Link2Off, invalid: Link2Off, cancelled: MinusCircle, network: WifiOff, rate: Clock };
const ERROR_TONES = { expired: 'warn', rate: 'warn', network: 'warn', error: 'warn', revoked: 'neutral', invalid: 'neutral', cancelled: 'neutral' };

function ErrorCard({ errorState, onRetryIncident }) {
  const kind = errorState.kind || 'error';
  const Icon = ERROR_ICONS[kind] || AlertTriangle;
  const tone = ERROR_TONES[kind] || 'warn';
  return (
    <section className="si-error" role={kind === 'cancelled' ? 'status' : 'alert'} aria-labelledby="si-error-title">
      <span className={`si-error-icon ${tone}`} aria-hidden="true"><Icon size={26} /></span>
      <h1 id="si-error-title">{safeText(errorState.title, 'This link is not working')}</h1>
      <p>{safeText(errorState.message, 'Ask the sender for a new link.')}</p>
      {errorState.retryable && onRetryIncident && (
        <button type="button" className="btn btn-primary btn-lg" onClick={onRetryIncident}>
          <RefreshCw size={18} aria-hidden="true" /> Try again
        </button>
      )}
      {kind !== 'cancelled' && (
        <p className="si-urgent">If someone may need urgent help, call the rider or your local emergency number.</p>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Content (pure view; used by the page and by tests)                  */
/* ------------------------------------------------------------------ */

export function SharedIncidentContent({
  incident,
  loading = false,
  errorState = null,
  hospitalsData = null,
  hospitalsLoading = false,
  refreshFailed = false,
  onRetryIncident,
  onRefreshHospitals
}) {
  const [failedImages, setFailedImages] = useState({});
  const [lightboxImage, setLightboxImage] = useState(null);
  const nowMs = useNowMs(incident?.server_time);

  const showError = !loading && Boolean(errorState);
  const showIncident = !loading && !errorState && Boolean(incident);
  const showLoading = !showError && !showIncident;

  const images = Array.isArray(incident?.images) ? incident.images : [];
  const hasCoords = hasValidCoordinates(incident);
  const active = showIncident && incident.status === 'ACTIVE';

  // One short sentence for screen readers; it only changes when something real changes.
  const announcement = showIncident
    ? `${incidentState(incident).label}. Text message: ${messageState(incident).label}. Phone call: ${callState(incident).label}. ${images.length} ${images.length === 1 ? 'photo' : 'photos'}.`
    : '';

  const expiry = showIncident ? expiryText(incident.expires_at, nowMs) : '';
  const markFailed = useCallback((key) => setFailedImages((prev) => ({ ...prev, [key]: true })), []);
  const closeViewer = useCallback(() => setLightboxImage(null), []);

  return (
    <div className="si-page">
      <ViewerHeader />

      <main className={`si-main${showIncident ? '' : ' si-main-narrow'}`} id="main" aria-busy={showLoading}>
        {showLoading && (
          <div className="si-loading" role="status">
            <Loader2 size={30} className="spin" aria-hidden="true" />
            <h1>Opening incident…</h1>
            <p>Getting the latest information.</p>
            <div className="si-skel" aria-hidden="true"><i /><i /><i /></div>
          </div>
        )}

        {showError && (
          <>
            <ErrorCard errorState={errorState} onRetryIncident={onRetryIncident} />
            <ErrorFooter />
          </>
        )}

        {showIncident && (
          <>
            <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>

            {isDemo(incident) && (
              <Banner tone="">
                <strong>This is a demo.</strong> It is not a real accident.
              </Banner>
            )}

            {refreshFailed && (
              <Banner tone="warn">
                <span role="status">Could not update. Showing the last information received.</span>
              </Banner>
            )}

            <StatusCard incident={incident} nowMs={nowMs} />

            <div className="si-grid">
              <div className="si-col">
                <WhereCard incident={incident} nowMs={nowMs} />
                {active && <GuidanceCard incident={incident} />}
                <DoneCard incident={incident} nowMs={nowMs} />
              </div>
              <div className="si-col">
                <HospitalsCard
                  incident={incident}
                  hasCoords={hasCoords}
                  hospitalsData={hospitalsData}
                  hospitalsLoading={hospitalsLoading}
                  onRefreshHospitals={onRefreshHospitals}
                />
                <PhotosCard
                  incident={incident}
                  images={images}
                  failed={failedImages}
                  onFail={markFailed}
                  onOpen={setLightboxImage}
                />
                <DetailsBlock incident={incident} nowMs={nowMs} />
              </div>
            </div>

            <footer className="si-footer si-footer-brand">
              <span className="si-rule" aria-hidden="true" />
              {expiry && <span>{expiry}</span>}
              {active && <span>This page updates automatically.</span>}
              <span>GuardianPi · Intelligent Motorcycle Safety &amp; Emergency Response</span>
            </footer>
          </>
        )}
      </main>

      <PhotoViewer
        image={lightboxImage}
        images={images}
        onClose={closeViewer}
        onNavigate={setLightboxImage}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Data loading                                                        */
/* ------------------------------------------------------------------ */

const ERROR_COPY = {
  expired: { kind: 'expired', title: 'This link has expired', message: 'Incident links stop working after a set time. Ask the sender for a new link.', retryable: false },
  revoked: { kind: 'revoked', title: 'This link was turned off', message: 'The sender switched this link off. Ask them for a new one.', retryable: false },
  cancelled: { kind: 'cancelled', title: 'Cancelled as a false alarm', message: 'No help was requested.', retryable: false },
  invalid: { kind: 'invalid', title: 'This link is not valid', message: 'Check that you opened the whole link from the text message.', retryable: false },
  rate: { kind: 'rate', title: 'Too many tries', message: 'Wait a minute, then try again.', retryable: true },
  network: { kind: 'network', title: 'Cannot connect', message: 'Check your internet connection, then try again.', retryable: true },
  error: { kind: 'error', title: 'Something went wrong', message: 'The incident could not be opened. Try again.', retryable: true }
};

/** Map any failure to calm, plain copy. Final (non-retryable) kinds also end auto-refresh. */
function classifyError(err) {
  const msg = String(err?.message || '').toLowerCase();
  const status = err?.status;
  if (status === 410 || msg.includes('expired')) return ERROR_COPY.expired;
  if (msg.includes('revoked')) return ERROR_COPY.revoked;
  if (msg.includes('cancel')) return ERROR_COPY.cancelled;
  if (status === 429 || msg.includes('rate limit') || msg.includes('too many')) return ERROR_COPY.rate;
  if (status >= 400 && status < 500) return ERROR_COPY.invalid;
  if (!status || status >= 500) return ERROR_COPY.network;
  return ERROR_COPY.error;
}

const FINAL_KINDS = new Set(['expired', 'revoked', 'cancelled', 'invalid']);

function SharedIncidentContainer({ token }) {
  const [incident, setIncident] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorState, setErrorState] = useState(null);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [hospitalsData, setHospitalsData] = useState(null);
  const [hospitalsLoading, setHospitalsLoading] = useState(false);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const [hospitalRefreshSeq, setHospitalRefreshSeq] = useState(0);
  const inFlight = useRef(false);

  const isValidFormat = Boolean(token && TOKEN_FORMAT_RE.test(token));

  // Shared links should never be indexed.
  useEffect(() => {
    document.title = 'GuardianPi incident';
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    // Match the phone's browser bar to the graphite header.
    const theme = document.querySelector('meta[name="theme-color"]');
    const prevTheme = theme?.getAttribute('content');
    theme?.setAttribute('content', '#17212e');
    return () => {
      meta.remove();
      if (theme && prevTheme != null) theme.setAttribute('content', prevTheme);
    };
  }, []);

  // First load, and manual retry.
  useEffect(() => {
    let active = true;
    if (!isValidFormat) {
      Promise.resolve().then(() => {
        if (!active) return;
        setIncident(null);
        setErrorState(ERROR_COPY.invalid);
        setLoading(false);
      });
      return () => { active = false; };
    }

    (async () => {
      setLoading(true);
      setErrorState(null);
      try {
        const data = await fetchSharedIncident(token);
        if (!active) return;
        if (data?.success && data?.incident) {
          setIncident(data.incident);
          setRefreshFailed(false);
        } else {
          setIncident(null);
          setErrorState(ERROR_COPY.error);
        }
      } catch (err) {
        if (!active) return;
        setIncident(null);
        setErrorState(classifyError(err));
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => { active = false; };
  }, [token, isValidFormat, refreshSeq]);

  // Quiet refresh while the incident is active. Never flashes the loading state.
  const isActive = incident?.status === 'ACTIVE';
  useEffect(() => {
    if (!isValidFormat || !isActive) return undefined;
    let alive = true;

    const refresh = async () => {
      if (inFlight.current || document.hidden) return;
      inFlight.current = true;
      try {
        const data = await fetchSharedIncident(token);
        if (!alive) return;
        if (data?.success && data?.incident) {
          setIncident(data.incident);
          setRefreshFailed(false);
        } else {
          setRefreshFailed(true);
        }
      } catch (err) {
        if (!alive) return;
        const next = classifyError(err);
        if (FINAL_KINDS.has(next.kind)) {
          setIncident(null);
          setErrorState(next);
        } else {
          setRefreshFailed(true);
        }
      } finally {
        inFlight.current = false;
      }
    };

    const timer = setInterval(refresh, REFRESH_MS);
    const onVisible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [token, isValidFormat, isActive]);

  const loadIncident = useCallback(() => {
    setRefreshSeq((n) => n + 1);
  }, []);

  // Hospitals depend on the position, not on the incident object, so quiet refreshes do not re-run the search.
  const hasCoords = hasValidCoordinates(incident);
  const lat = incident?.latitude;
  const lon = incident?.longitude;

  const loadHospitals = useCallback(
    async (isActiveCheck, forceRefresh) => {
      setHospitalsLoading(true);
      try {
        const res = await fetchSharedIncidentHospitals(token, forceRefresh);
        if (isActiveCheck()) setHospitalsData(res);
      } catch (err) {
        if (isActiveCheck()) {
          setHospitalsData((prev) => ({
            ...(prev || {}),
            available: false,
            error: 'Hospital information is not available right now. Try searching again.',
            hospitals: prev?.hospitals || []
          }));
        }
        if (typeof console !== 'undefined') console.warn('Hospital lookup failed:', err?.message || err);
      } finally {
        if (isActiveCheck()) setHospitalsLoading(false);
      }
    },
    [token]
  );

  useEffect(() => {
    let active = true;
    if (!isValidFormat || !hasCoords) return () => { active = false; };
    Promise.resolve().then(() => {
      if (active) loadHospitals(() => active, hospitalRefreshSeq > 0);
    });
    return () => { active = false; };
  }, [isValidFormat, hasCoords, lat, lon, hospitalRefreshSeq, loadHospitals]);

  const handleRefreshHospitals = useCallback(() => {
    setHospitalRefreshSeq((n) => n + 1);
  }, []);

  return (
    <SharedIncidentContent
      incident={incident}
      loading={loading}
      errorState={errorState}
      refreshFailed={refreshFailed}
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
      fallbackTitle="This page could not be shown"
      fallbackMessage="Something went wrong while showing this incident. Reload to try again."
    >
      <SharedIncidentContainer token={token} />
    </SharedIncidentErrorBoundary>
  );
}
