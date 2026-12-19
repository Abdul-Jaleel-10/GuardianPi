import React, { useEffect, useRef, useState } from 'react';
import {
  ShieldCheck,
  MapPinOff,
  MapPin,
  ExternalLink,
  AlertTriangle,
  KeyRound,
  LoaderCircle,
  WifiOff
} from 'lucide-react';
import {
  sendMobileLocation,
  stopMobileLocation,
  verifyMobileSession
} from '../services/api';
import { Banner } from '../components/ui';
import Logo from '../components/brand/Logo';
import { MotorcycleIcon } from '../components/art/MotorcycleArt';
import './location-companion.css';

const SEND_INTERVAL_MS = 5000;

function readInitialToken() {
  try {
    const params = new URLSearchParams(window.location.search);
    const urlToken = (params.get('token') || '').trim();
    if (urlToken) {
      sessionStorage.setItem('guardianpi_pairing_token', urlToken);
      return urlToken;
    }
    return (sessionStorage.getItem('guardianpi_pairing_token') || '').trim();
  } catch {
    return '';
  }
}

function formatAgo(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s ago`;
  return `${Math.floor(s / 60)} min ago`;
}

function formatSync(value) {
  if (!value) return 'Not yet';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleTimeString('en-IN', { hour12: false });
}

export default function LocationCompanionPage() {
  const [token, setToken] = useState(readInitialToken);
  const [tokenInput, setTokenInput] = useState(readInitialToken);
  const [sessionInfo, setSessionInfo] = useState(null);
  const [backendStatus, setBackendStatus] = useState(() =>
    readInitialToken() ? 'CHECKING' : 'UNAUTHORIZED'
  ); // CHECKING | CONNECTED | UNAUTHORIZED | ERROR
  const [verifyTick, setVerifyTick] = useState(0);

  const [sharingActive, setSharingActive] = useState(false);
  const [permissionState, setPermissionState] = useState(() =>
    typeof navigator !== 'undefined' && 'geolocation' in navigator ? 'prompt' : 'unsupported'
  ); // granted | prompt | denied | unsupported
  const [gpsStatus, setGpsStatus] = useState('STOPPED'); // ACTIVE | STOPPED | WAITING_FIX | ERROR | INSECURE
  const [gpsError, setGpsError] = useState(null);

  const [position, setPosition] = useState(null);
  const [lastBackendSync, setLastBackendSync] = useState(null);
  const [lastSyncMs, setLastSyncMs] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const [online, setOnline] = useState(() =>
    typeof navigator !== 'undefined' && 'onLine' in navigator ? navigator.onLine : true
  );

  const watchIdRef = useRef(null);
  const latestPosRef = useRef(null);
  const lastSentAtRef = useRef(0);
  const sendIntervalRef = useRef(null);
  const tokenRef = useRef(token);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  const isSecure = typeof window !== 'undefined' ? window.isSecureContext : true;
  const hasGeolocation = typeof navigator !== 'undefined' && 'geolocation' in navigator;

  // Track network connectivity
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  // Tick once a second while sharing so "last update" stays honest
  useEffect(() => {
    if (!sharingActive) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [sharingActive]);

  // Query permission state if Permissions API is available
  useEffect(() => {
    if (!hasGeolocation || !navigator.permissions || !navigator.permissions.query) return;
    let permObj = null;
    navigator.permissions
      .query({ name: 'geolocation' })
      .then((res) => {
        permObj = res;
        setPermissionState(res.state);
        res.onchange = () => setPermissionState(res.state);
      })
      .catch(() => {
        // Fallback: tracked via watchPosition callbacks
      });
    return () => {
      if (permObj) permObj.onchange = null;
    };
  }, [hasGeolocation]);

  // Verify pairing code session with backend
  useEffect(() => {
    if (!token) return;
    let active = true;
    verifyMobileSession(token)
      .then((res) => {
        if (!active) return;
        setSessionInfo(res);
        setBackendStatus('CONNECTED');
      })
      .catch((err) => {
        if (!active) return;
        setSessionInfo(null);
        setBackendStatus(
          err.message.toLowerCase().includes('token') || err.message.toLowerCase().includes('invalid')
            ? 'UNAUTHORIZED'
            : 'ERROR'
        );
      });
    return () => {
      active = false;
    };
  }, [token, verifyTick]);

  const cleanupWatchers = () => {
    if (watchIdRef.current !== null && hasGeolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (sendIntervalRef.current !== null) {
      clearInterval(sendIntervalRef.current);
      sendIntervalRef.current = null;
    }
  };

  const transmitLocation = async (posObj) => {
    const activeToken = tokenRef.current;
    if (!activeToken || !posObj) return;
    try {
      const res = await sendMobileLocation(activeToken, {
        latitude: posObj.latitude,
        longitude: posObj.longitude,
        accuracy_m: posObj.accuracy_m,
        gps_timestamp: posObj.gps_timestamp
      });
      lastSentAtRef.current = Date.now();
      setLastSyncMs(Date.now());
      setLastBackendSync(res.received_at || new Date().toLocaleTimeString('en-IN'));
      setBackendStatus('CONNECTED');
      setGpsError(null);
    } catch (err) {
      const msg = err.message || 'Failed to reach backend';
      if (msg.toLowerCase().includes('unauthorized') || msg.toLowerCase().includes('token')) {
        // The pairing code no longer works: stop sending and ask to pair again.
        cleanupWatchers();
        setSharingActive(false);
        setGpsStatus('STOPPED');
        setBackendStatus('UNAUTHORIZED');
      } else {
        setBackendStatus('ERROR');
      }
    }
  };

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (sendIntervalRef.current !== null) {
        clearInterval(sendIntervalRef.current);
      }
    };
  }, []);

  const handleStartSharing = () => {
    setGpsError(null);

    if (!token) {
      setGpsError('Pair this phone first.');
      setGpsStatus('ERROR');
      return;
    }

    if (!isSecure) {
      setGpsError('insecure');
      setGpsStatus('INSECURE');
      return;
    }

    if (!hasGeolocation) {
      setGpsError('unsupported');
      setPermissionState('unsupported');
      setGpsStatus('ERROR');
      return;
    }

    cleanupWatchers();
    setSharingActive(true);
    setGpsStatus('WAITING_FIX');
    setLastSyncMs(null);
    setNow(Date.now());
    lastSentAtRef.current = 0;

    watchIdRef.current = navigator.geolocation.watchPosition(
      (geoPos) => {
        const nextPos = {
          latitude: geoPos.coords.latitude,
          longitude: geoPos.coords.longitude,
          accuracy_m: Math.round((geoPos.coords.accuracy || 0) * 10) / 10,
          gps_timestamp: new Date(geoPos.timestamp || Date.now()).toISOString(),
          local_time: new Date(geoPos.timestamp || Date.now()).toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false
          })
        };
        setPermissionState('granted');
        setPosition(nextPos);
        latestPosRef.current = nextPos;
        setGpsStatus('ACTIVE');
        setGpsError(null);

        if (Date.now() - lastSentAtRef.current >= SEND_INTERVAL_MS - 300) {
          transmitLocation(nextPos);
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setPermissionState('denied');
          setGpsStatus('ERROR');
          setGpsError('denied');
          cleanupWatchers();
          setSharingActive(false);
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGpsStatus('ERROR');
          setGpsError('unavailable');
        } else if (err.code === err.TIMEOUT) {
          setGpsStatus('WAITING_FIX');
          setGpsError('slow');
        } else {
          setGpsStatus('ERROR');
          setGpsError('unavailable');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 10000
      }
    );

    // Periodic 5-second sync while sharing is active
    sendIntervalRef.current = setInterval(() => {
      if (latestPosRef.current && Date.now() - lastSentAtRef.current >= SEND_INTERVAL_MS - 300) {
        transmitLocation(latestPosRef.current);
      }
    }, SEND_INTERVAL_MS);
  };

  const [stopNotice, setStopNotice] = useState(false);

  const handleStopSharing = async () => {
    cleanupWatchers();
    setSharingActive(false);
    setGpsStatus('STOPPED');
    setGpsError(null);
    setStopNotice(false);
    if (token) {
      try {
        await stopMobileLocation(token);
        setBackendStatus('CONNECTED');
      } catch {
        setStopNotice(true);
      }
    }
  };

  const handleApplyToken = (e) => {
    e.preventDefault();
    const cleaned = tokenInput.trim();
    if (!cleaned) return;
    try {
      sessionStorage.setItem('guardianpi_pairing_token', cleaned);
    } catch {
      // ignore storage errors
    }
    setToken(cleaned);
    setBackendStatus('CHECKING');
    setVerifyTick((n) => n + 1);
    setGpsError(null);
  };

  const handleRetryVerify = () => {
    setBackendStatus('CHECKING');
    setVerifyTick((n) => n + 1);
  };

  const mapsUrl = position
    ? `https://www.google.com/maps?q=${position.latitude},${position.longitude}`
    : null;

  const maxAccuracy = sessionInfo?.max_accuracy_meters ?? 100;
  const accuracyPoor = Boolean(position && position.accuracy_m > maxAccuracy);

  // ---------- What the rider sees ----------
  // view = { tone, icon, title, text, meta?, pill: [tone, label], action: 'pair' | 'start' | 'stop' | 'retry' | 'again' | null }
  const unpaired = !token || backendStatus === 'UNAUTHORIZED';
  let view;
  if (unpaired) {
    view = {
      kind: 'pair',
      tone: '',
      icon: KeyRound,
      title: 'Pair this phone',
      text: 'Open the link from the GuardianPi Setup page, or paste the pairing code.',
      pill: ['', 'Not paired']
    };
  } else if (backendStatus === 'CHECKING') {
    view = {
      kind: 'wait',
      tone: 'info',
      icon: LoaderCircle,
      spin: true,
      title: 'Checking your pairing code…',
      text: 'This takes a moment.',
      pill: ['info', 'Checking']
    };
  } else if (!isSecure) {
    view = {
      kind: 'problem',
      tone: 'bad',
      icon: AlertTriangle,
      title: 'Secure address needed',
      text: 'This page needs a secure (https) address to read GPS. Open the secure link from GuardianPi Setup.',
      pill: ['bad', 'Needs attention']
    };
  } else if (permissionState === 'unsupported' || gpsError === 'unsupported') {
    view = {
      kind: 'problem',
      tone: 'bad',
      icon: AlertTriangle,
      title: "This browser can't read GPS",
      text: 'Open this page in Chrome or Safari on your phone.',
      pill: ['bad', 'Needs attention']
    };
  } else if (permissionState === 'denied' || gpsError === 'denied') {
    view = {
      kind: 'problem',
      tone: 'bad',
      icon: MapPinOff,
      title: 'Location is blocked',
      text: 'Allow location for this site in your browser settings, then try again.',
      pill: ['bad', 'Needs attention'],
      action: 'start',
      actionLabel: 'Try again'
    };
  } else if (sharingActive) {
    if (!online) {
      view = {
        kind: 'problem',
        tone: 'warn',
        icon: WifiOff,
        title: "You're offline",
        text: 'Your location can’t reach GuardianPi. Check your mobile data. Sharing resumes when you’re back online.',
        pill: ['warn', 'Needs attention'],
        action: 'stop'
      };
    } else if (backendStatus === 'ERROR') {
      view = {
        kind: 'problem',
        tone: 'warn',
        icon: WifiOff,
        title: "Can't reach GuardianPi",
        text: 'Your location is not getting through. Check your mobile data. This page keeps trying.',
        pill: ['warn', 'Needs attention'],
        action: 'stop'
      };
    } else if (gpsStatus === 'ERROR') {
      view = {
        kind: 'problem',
        tone: 'warn',
        icon: AlertTriangle,
        title: "Can't find your location",
        text: 'Turn on location services for your phone, or move to a spot with a clear view of the sky.',
        pill: ['warn', 'Needs attention'],
        action: 'stop'
      };
    } else if (!position || !lastSyncMs) {
      view = {
        kind: 'wait',
        tone: 'info',
        icon: LoaderCircle,
        spin: true,
        title: 'Finding your location…',
        text:
          gpsError === 'slow'
            ? 'Still looking. Move to a spot with a clear view of the sky.'
            : position
              ? 'Connecting to GuardianPi.'
              : 'This can take up to a minute.',
        pill: ['info', 'Finding location'],
        action: 'stop'
      };
    } else if (accuracyPoor) {
      view = {
        kind: 'problem',
        tone: 'warn',
        icon: AlertTriangle,
        title: 'Weak GPS signal',
        text: `Your position is only accurate to ${Math.round(position.accuracy_m)} m. GuardianPi will use the last good position until it improves.`,
        pill: ['warn', 'Needs attention'],
        action: 'stop'
      };
    } else {
      view = {
        kind: 'ok',
        tone: 'ok',
        icon: ShieldCheck,
        title: "You're protected",
        text: 'Sharing your location.',
        meta: `Last update ${formatAgo(now - lastSyncMs)}`,
        pill: ['ok', 'Protected'],
        action: 'stop'
      };
    }
  } else if (backendStatus === 'ERROR') {
    view = {
      kind: 'problem',
      tone: 'warn',
      icon: WifiOff,
      title: "Can't reach GuardianPi",
      text: 'Check your mobile data or Wi-Fi, then try again.',
      pill: ['warn', 'Needs attention'],
      action: 'retry',
      actionLabel: 'Try again'
    };
  } else if (gpsStatus === 'ERROR') {
    view = {
      kind: 'problem',
      tone: 'warn',
      icon: AlertTriangle,
      title: "Can't find your location",
      text: 'Turn on location services for your phone, or move to a spot with a clear view of the sky.',
      pill: ['warn', 'Needs attention'],
      action: 'start',
      actionLabel: 'Try again'
    };
  } else {
    view = {
      kind: 'idle',
      tone: '',
      icon: MapPinOff,
      title: 'Not sharing your location',
      text: "GuardianPi can't put a position on a crash until you start.",
      pill: ['', 'Not sharing'],
      action: 'start',
      actionLabel: 'Start sharing'
    };
  }

  const Icon = view.icon;
  const paired = !unpaired && backendStatus !== 'CHECKING';
  const isSharingOk = view.kind === 'ok';

  // Three honest readiness lights, derived only from state this page already tracks.
  const gpsLight =
    gpsStatus === 'ACTIVE' && sharingActive
      ? ['ok', 'Receiving']
      : sharingActive && gpsStatus === 'WAITING_FIX'
        ? ['warn', 'Searching']
        : gpsStatus === 'ERROR' || gpsStatus === 'INSECURE'
          ? ['bad', 'Problem']
          : ['off', 'Off'];
  const linkLight = !online
    ? ['warn', 'Offline']
    : backendStatus === 'ERROR'
      ? ['warn', "Can't reach"]
      : backendStatus === 'CONNECTED'
        ? ['ok', 'Reachable']
        : ['off', 'Checking'];
  const lights = [
    ['Phone', ['ok', 'Paired']],
    ['GPS', gpsLight],
    ['Connection', linkLight]
  ];

  const pillTone = view.pill[0];

  return (
    <div className="lc-page">
      <header className="lc-header">
        <div className="lc-header-inner">
          <Logo size={30} tone="light" />
          <span className={`lc-pill ${pillTone}`}>
            <span className="lc-pill-dot" aria-hidden="true" />
            {view.pill[1]}
          </span>
        </div>
      </header>

      <main className="lc-shell" id="main">
        <section className={`lc-hero ${view.tone}`} aria-labelledby="lc-title">
          <p className="lc-eyebrow">
            <MotorcycleIcon size={16} strokeWidth={1.9} /> Rider location sharing
          </p>
          <div className="lc-status" role="status" aria-live="polite" aria-atomic="true">
            <span className={`lc-ring${isSharingOk ? ' pulse' : ''}`} aria-hidden="true">
              <Icon size={40} className={view.spin ? 'spin' : undefined} />
            </span>
            <h1 id="lc-title" className="lc-title">
              {view.title}
            </h1>
            <p className="lc-text">{view.text}</p>
          </div>
          {view.meta && <p className="lc-meta num">{view.meta}</p>}

          {view.kind === 'pair' && (
            <form className="lc-form" onSubmit={handleApplyToken}>
              <div className="field">
                <label className="label" htmlFor="lc-code">
                  Pairing code
                </label>
                <input
                  id="lc-code"
                  type="text"
                  className="input id"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Paste the code here"
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />
              </div>
              {token && backendStatus === 'UNAUTHORIZED' && (
                <Banner tone="bad">
                  That pairing code did not work. Open the link from GuardianPi Setup again, or check the code.
                </Banner>
              )}
              {!isSecure && (
                <Banner tone="warn">
                  This page is not on a secure (https) address, so GPS will not work. Use the secure link from GuardianPi Setup.
                </Banner>
              )}
              <button type="submit" className="btn btn-primary btn-lg btn-block">
                Pair phone
              </button>
            </form>
          )}

          {view.action && (
            <div className="lc-actions">
              {view.action === 'start' && (
                <button
                  type="button"
                  className={`btn btn-lg btn-block ${view.actionLabel === 'Start sharing' ? 'btn-safe' : 'btn-primary'}`}
                  onClick={handleStartSharing}
                >
                  {view.actionLabel}
                </button>
              )}
              {view.action === 'retry' && (
                <button type="button" className="btn btn-primary btn-lg btn-block" onClick={handleRetryVerify}>
                  {view.actionLabel}
                </button>
              )}
              {view.action === 'stop' && (
                <button type="button" className="btn btn-secondary btn-lg btn-block" onClick={handleStopSharing}>
                  Stop sharing
                </button>
              )}
            </div>
          )}
        </section>

        {stopNotice && !sharingActive && paired && (
          <Banner tone="warn">
            Sharing stopped on this phone, but GuardianPi may not know yet. Check your connection.
          </Banner>
        )}

        {paired && (
          <ul className="lc-lights" aria-label="Readiness">
            {lights.map(([label, [tone, text]]) => (
              <li key={label} className={tone}>
                <span className="lc-light-label">{label}</span>
                <span className="lc-light-value">
                  <span className="lc-light-dot" aria-hidden="true" />
                  {text}
                </span>
              </li>
            ))}
          </ul>
        )}

        {(isSharingOk || view.kind === 'idle' || view.kind === 'pair') && (
          <p className="lc-quiet">
            {isSharingOk ? 'Keep this page open and the phone on the bike. ' : 'Set this up before you ride. '}
            Please don&rsquo;t use your phone while riding.
          </p>
        )}

        {paired && (
          <details className="lc-details">
            <summary>Details</summary>
            <div className="lc-details-body">
              <dl className="lc-kv">
                <dt>Latitude</dt>
                <dd className="num">{position ? position.latitude.toFixed(6) : 'Not yet'}</dd>
                <dt>Longitude</dt>
                <dd className="num">{position ? position.longitude.toFixed(6) : 'Not yet'}</dd>
                <dt>Accuracy</dt>
                <dd className="num">{position ? `${position.accuracy_m} m` : 'Not yet'}</dd>
                <dt>Last update</dt>
                <dd className="num">{position ? position.local_time : 'Not yet'}</dd>
                <dt>Last sync</dt>
                <dd className="num">{formatSync(lastBackendSync)}</dd>
                {sessionInfo?.device_id && (
                  <>
                    <dt>Device</dt>
                    <dd className="id">{sessionInfo.device_id}</dd>
                  </>
                )}
                {sessionInfo?.vehicle_id && (
                  <>
                    <dt>Vehicle</dt>
                    <dd className="id">{sessionInfo.vehicle_id}</dd>
                  </>
                )}
              </dl>
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-lg btn-block"
                >
                  <MapPin size={18} aria-hidden="true" />
                  Open my position in Maps
                  <ExternalLink size={14} aria-hidden="true" />
                </a>
              )}
            </div>
          </details>
        )}

        <footer className="lc-footer">
          <span className="lc-rule" aria-hidden="true" />
          GuardianPi · Intelligent Motorcycle Safety &amp; Emergency Response
        </footer>
      </main>
    </div>
  );
}
