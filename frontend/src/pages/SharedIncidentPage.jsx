import React, { Component, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ImageOff,
  Link2Off,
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
import { Banner, Brand, Pill } from '../components/ui';
import HospitalPanel from '../components/HospitalPanel';
import ImageLightbox from '../components/ImageLightbox';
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
const JARGON_WORDS_RE = /twilio|\bsim\b|intent|companion|backend|queue|carrier|handset|dialer|revalidat|permission|android|\bapi\b/i;
const ALL_CAPS_RE = /[A-Z]{3,}/;
function plainNote(backendNote, fallback) {
  const text = safeText(backendNote, '').trim();
  if (text && !JARGON_WORDS_RE.test(text) && !ALL_CAPS_RE.test(text) && text.length < 160) return text;
  return fallback;
}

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
        <header className="si-header">
          <div className="si-header-inner"><Brand /></div>
        </header>
        <main className="si-main">
          <div className="card si-error" role="alert">
            <span className="si-error-icon" aria-hidden="true"><AlertTriangle size={24} /></span>
            <h1>{title}</h1>
            <p>{message}</p>
            {typeof window !== 'undefined' && (
              <button type="button" className="btn btn-primary btn-lg" onClick={() => window.location.reload()}>
                <RefreshCw size={18} aria-hidden="true" /> Reload page
              </button>
            )}
          </div>
        </main>
      </div>
    );
  }
}

/* ------------------------------------------------------------------ */
/* Page sections                                                       */
/* ------------------------------------------------------------------ */

function statusView(incident, state, demo, nowMs) {
  const ago = timeAgo(incident.timestamp, nowMs);
  const clock = clockTime(incident.timestamp);
  const when = clock ? `${shortDate(incident.timestamp)} at ${clock}` : formatDateTimeString(incident.timestamp, '');

  if (state.key === 'cancelled') {
    return { tone: 'si-neutral', pill: { tone: '', text: 'False alarm' }, title: 'Cancelled as a false alarm', sub: 'No help was requested.' };
  }
  if (state.key === 'resolved') {
    return {
      tone: 'si-ok',
      pill: { tone: 'ok', text: 'Resolved' },
      title: 'This incident was marked resolved.',
      sub: ago ? `Crash detected ${ago}, ${when}.` : when
    };
  }
  const crash = demo ? 'Demo crash detected' : 'Crash detected';
  const title = ago ? `${crash} ${ago}` : crash;
  if (state.key === 'deciding') {
    return { tone: 'si-warn', pill: { tone: 'warn', text: 'Rider can still cancel' }, title, sub: when };
  }
  return { tone: 'si-bad', pill: { tone: 'bad', text: 'Needs attention' }, title, sub: when };
}

function StatusCard({ incident, nowMs }) {
  const state = incidentState(incident);
  const demo = isDemo(incident);
  const view = statusView(incident, state, demo, nowMs);
  const tone = demo ? 'si-demo' : view.tone;
  const pill = demo ? { tone: 'demo', text: 'Demo' } : view.pill;
  const vehicle = safeText(incident.vehicle_id, '');
  const id = safeText(incident.incident_id, '');

  return (
    <section className={`card si-status ${tone}`} aria-labelledby="si-title">
      <div className="si-pillrow"><Pill tone={pill.tone} dot>{pill.text}</Pill></div>
      <h1 id="si-title" className="si-headline">{view.title}</h1>
      {view.sub && <p className="si-sub">{view.sub}</p>}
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

function WhereCard({ incident, nowMs }) {
  const loc = locationState(incident);
  const hasCoords = hasValidCoordinates(incident);
  const mapsUrl = safeMapsUrl(incident);
  const name = placeName(incident) || '';
  const fixTime = incident.location_timestamp ? whenText(incident.location_timestamp, nowMs) : '';
  const pinTone = loc.tone === 'ok' || loc.tone === '' ? 'neutral' : loc.tone === 'warn' ? 'warn' : '';

  return (
    <section className="card card-pad stack" aria-labelledby="si-where">
      <div className="si-where-head">
        <span className={`where-pin ${hasCoords ? pinTone : ''}`} aria-hidden="true"><MapPin size={20} /></span>
        <h2 id="si-where">Where</h2>
      </div>

      {hasCoords ? (
        <>
          {name && <p className="si-place">{name}</p>}
          {loc.tone === 'warn' && loc.note && <Banner tone="warn">{loc.note}</Banner>}
          {mapsUrl && (
            <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-lg btn-block">
              <Navigation size={20} aria-hidden="true" /> Open in Maps
            </a>
          )}
          <div className="stack-sm">
            <span className="si-coords num">{`${safeText(incident.latitude)}, ${safeText(incident.longitude)}`}</span>
            {loc.tone !== 'warn' && loc.note && <p className="hint">{loc.note}</p>}
            {loc.tone === 'warn' && fixTime && <p className="hint">{`Last position recorded ${fixTime}.`}</p>}
          </div>
        </>
      ) : (
        <Banner tone="bad">{loc.note || 'No GPS position was available. Call the rider.'}</Banner>
      )}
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

function DoneStep({ icon: Lead, title, state, note, extra }) {
  return (
    <li className="step">
      <span className={`step-icon ${stepIconTone(state)}`} aria-hidden="true"><Lead size={16} /></span>
      <div className="grow">
        <div className="si-step-top">
          <span className="step-title">{title}</span>
          <Pill tone={state.tone}><StateIcon state={state} /> {state.label}</Pill>
        </div>
        {note && <p className="step-note">{note}</p>}
        {extra}
      </div>
    </li>
  );
}

function DoneCard({ incident, nowMs }) {
  const msg = messageState(incident);
  const call = callState(incident);
  const masked = safeText(incident.call_recipient_masked, '');
  const callAt = incident.call_initiated_at ? whenText(incident.call_initiated_at, nowMs) : '';

  const callExtra = (masked || callAt) ? (
    <div className="si-step-extra">
      {masked && <div>{`Number called: ${masked}`}</div>}
      {callAt && <div>{`Call started ${callAt}`}</div>}
    </div>
  ) : null;

  return (
    <section className="card card-pad stack" aria-labelledby="si-done">
      <h2 id="si-done">What GuardianPi has done</h2>
      <ul className="steps" style={{ listStyle: 'none' }}>
        <DoneStep
          icon={MessageSquare}
          title="Text message to the emergency contact"
          state={msg}
          note={plainNote(incident.sms_status_note, msg.note)}
        />
        <DoneStep
          icon={PhoneCall}
          title="Phone call to the emergency contact"
          state={call}
          note={plainNote(incident.call_status_note, call.note)}
          extra={callExtra}
        />
      </ul>
    </section>
  );
}

function PhotosCard({ incident, images, failed, onFail, onOpen }) {
  const active = incident.status === 'ACTIVE';
  return (
    <section className="card card-pad stack" aria-labelledby="si-photos">
      <h2 id="si-photos">{images.length > 0 ? `Photos (${images.length})` : 'Photos'}</h2>
      {images.length === 0 ? (
        <div>
          <p>No photos arrived.</p>
          {active && <p className="hint">New photos appear here automatically.</p>}
        </div>
      ) : (
        <>
          <ul className="photos" style={{ listStyle: 'none' }}>
            {images.map((img, idx) => {
              const key = img?.id ?? idx;
              const broken = Boolean(failed[key]) || !img?.url;
              const taken = img?.timestamp ? clockTime(img.timestamp) : '';
              return (
                <li key={key}>
                  {broken ? (
                    <div className="photo photo-missing si-photo-fail">
                      <ImageOff size={22} aria-hidden="true" />
                      <span>Photo {idx + 1} could not be loaded</span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="photo"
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
                      <span className="photo-n" aria-hidden="true">{idx + 1}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="hint">Tap a photo to see it larger.</p>
        </>
      )}
    </section>
  );
}

function HospitalsCard({ incident, hasCoords, hospitalsData, hospitalsLoading, onRefreshHospitals }) {
  return (
    <section className="card card-pad stack si-hospitals" aria-labelledby="si-hosp">
      <h2 id="si-hosp">Nearby hospitals</h2>
      <SharedIncidentErrorBoundary
        inline
        fallbackTitle="Hospitals could not be shown"
        fallbackMessage="The rest of this page still works."
      >
        {hasCoords ? (
          <HospitalPanel
            bare
            hospitalsData={hospitalsData}
            loading={hospitalsLoading}
            accident={incident}
            latitude={incident.latitude}
            longitude={incident.longitude}
            onRefresh={onRefreshHospitals}
          />
        ) : (
          <p className="hint">Hospitals cannot be looked up because there is no GPS position for this incident.</p>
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
  const accuracy =
    incident.location_accuracy_m != null && incident.location_accuracy_m !== '' && Number.isFinite(Number(incident.location_accuracy_m))
      ? `About ${Math.round(Number(incident.location_accuracy_m))} m`
      : null;

  const rows = [
    ['Peak impact', fmtG(incident.accel_g)],
    ['Spin rate', roundedMetric(incident.gyro_dps, ' degrees per second')],
    ['Lean angle', roundedMetric(incident.tilt_deg, '°')],
    ['Sudden change', fmtG(incident.impact_delta_g)],
    ['What triggered it', triggerWords(incident.trigger_reason)],
    ['Sensor', sourceWords(incident.sensor_data_source)],
    ['GPS accuracy', accuracy],
    ['GPS position recorded', incident.location_timestamp ? whenText(incident.location_timestamp, nowMs) : null],
    ['Crash recorded', incident.timestamp ? whenText(incident.timestamp, nowMs) : null]
  ].filter(([, value]) => value);

  if (rows.length === 0) return null;

  return (
    <details className="more">
      <summary>More details</summary>
      <div className="more-body">
        <dl className="kv">
          {rows.map(([label, value]) => (
            <React.Fragment key={label}>
              <dt>{label}</dt>
              <dd className="num">{value}</dd>
            </React.Fragment>
          ))}
        </dl>
      </div>
    </details>
  );
}

const ERROR_ICONS = { expired: Clock, revoked: Link2Off, invalid: Link2Off, cancelled: MinusCircle, network: WifiOff, rate: Clock };

function ErrorCard({ errorState, onRetryIncident }) {
  const kind = errorState.kind || 'error';
  const Icon = ERROR_ICONS[kind] || AlertTriangle;
  const toneClass = kind === 'cancelled' ? 'si-neutral' : '';
  return (
    <section className="card si-error" role={kind === 'cancelled' ? 'status' : 'alert'} aria-labelledby="si-error-title">
      <span className={`si-error-icon ${toneClass}`} aria-hidden="true"><Icon size={24} /></span>
      <h1 id="si-error-title">{safeText(errorState.title, 'This link is not working')}</h1>
      <p>{safeText(errorState.message, 'Ask the sender for a new link.')}</p>
      {errorState.retryable && onRetryIncident && (
        <button type="button" className="btn btn-primary btn-lg" onClick={onRetryIncident}>
          <RefreshCw size={18} aria-hidden="true" /> Try again
        </button>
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

  return (
    <div className="si-page">
      <header className="si-header">
        <div className="si-header-inner"><Brand /></div>
      </header>

      <main className="si-main" id="main" aria-busy={showLoading}>
        {showLoading && (
          <div className="si-center" role="status">
            <div>
              <Loader2 size={32} className="spin" aria-hidden="true" />
              <h1>Opening incident…</h1>
            </div>
          </div>
        )}

        {showError && <ErrorCard errorState={errorState} onRetryIncident={onRetryIncident} />}

        {showIncident && (
          <>
            <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>

            {isDemo(incident) && (
              <Banner tone="" className="si-banner-demo">
                <strong>This is a demo.</strong> It is not a real crash.
              </Banner>
            )}

            {refreshFailed && (
              <Banner tone="warn">Could not update. Showing the last information received.</Banner>
            )}

            <StatusCard incident={incident} nowMs={nowMs} />
            <WhereCard incident={incident} nowMs={nowMs} />
            <DoneCard incident={incident} nowMs={nowMs} />
            <PhotosCard
              incident={incident}
              images={images}
              failed={failedImages}
              onFail={markFailed}
              onOpen={setLightboxImage}
            />
            <HospitalsCard
              incident={incident}
              hasCoords={hasCoords}
              hospitalsData={hospitalsData}
              hospitalsLoading={hospitalsLoading}
              onRefreshHospitals={onRefreshHospitals}
            />
            <DetailsBlock incident={incident} nowMs={nowMs} />

            <footer className="si-footer">
              {expiry && <span>{expiry}</span>}
              {active && <span>Page updates automatically.</span>}
            </footer>
          </>
        )}
      </main>

      <ImageLightbox
        image={lightboxImage}
        imagesList={images}
        onClose={() => setLightboxImage(null)}
        onNavigate={(next) => setLightboxImage(next)}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Data loading                                                        */
/* ------------------------------------------------------------------ */

const ERROR_COPY = {
  expired: { kind: 'expired', title: 'This link has expired', message: 'Ask the sender for a new one.', retryable: false },
  revoked: { kind: 'revoked', title: 'This link was turned off', message: 'Ask the sender for a new one.', retryable: false },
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
    return () => { meta.remove(); };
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
