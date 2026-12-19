import React, { useEffect, useRef, useState } from 'react';
import {
  ShieldAlert,
  Navigation,
  Square,
  MapPin,
  ExternalLink,
  Wifi,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Info
} from 'lucide-react';
import {
  sendMobileLocation,
  stopMobileLocation,
  verifyMobileSession
} from '../services/api';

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

export default function LocationCompanionPage() {
  const [token, setToken] = useState(readInitialToken);
  const [tokenInput, setTokenInput] = useState(readInitialToken);
  const [sessionInfo, setSessionInfo] = useState(null);
  const [backendStatus, setBackendStatus] = useState(() =>
    readInitialToken() ? 'CHECKING' : 'UNAUTHORIZED'
  ); // CHECKING | CONNECTED | UNAUTHORIZED | ERROR

  const [sharingActive, setSharingActive] = useState(false);
  const [permissionState, setPermissionState] = useState(() =>
    typeof navigator !== 'undefined' && 'geolocation' in navigator ? 'prompt' : 'unsupported'
  ); // granted | prompt | denied | unsupported
  const [gpsStatus, setGpsStatus] = useState('STOPPED'); // ACTIVE | STOPPED | WAITING_FIX | ERROR | INSECURE
  const [gpsError, setGpsError] = useState(null);

  const [position, setPosition] = useState(null);
  const [lastBackendSync, setLastBackendSync] = useState(null);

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

  // Verify pairing token session with backend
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
  }, [token]);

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
      setLastBackendSync(res.received_at || new Date().toLocaleTimeString('en-IN'));
      setBackendStatus('CONNECTED');
      setGpsError(null);
    } catch (err) {
      const msg = err.message || 'Failed to reach backend';
      if (msg.toLowerCase().includes('unauthorized') || msg.toLowerCase().includes('token')) {
        setBackendStatus('UNAUTHORIZED');
      } else {
        setBackendStatus('ERROR');
      }
      setGpsError(`Backend sync error: ${msg}`);
    }
  };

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
      setGpsError('Pairing token is missing. Open the link from the GuardianPi dashboard or paste the pairing token below.');
      setGpsStatus('ERROR');
      return;
    }

    if (!isSecure) {
      setGpsError(
        'Mobile browser geolocation requires HTTPS. Open this companion via the HTTPS tunnel URL instead of plain HTTP.'
      );
      setGpsStatus('INSECURE');
      return;
    }

    if (!hasGeolocation) {
      setGpsError('Geolocation is not supported by this browser.');
      setPermissionState('unsupported');
      setGpsStatus('ERROR');
      return;
    }

    cleanupWatchers();
    setSharingActive(true);
    setGpsStatus('WAITING_FIX');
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
          setGpsError('Location permission denied. Enable location access for this browser in your phone settings.');
          cleanupWatchers();
          setSharingActive(false);
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGpsStatus('ERROR');
          setGpsError('GPS position unavailable. Move outdoors or ensure phone location services are turned on.');
        } else if (err.code === err.TIMEOUT) {
          setGpsStatus('WAITING_FIX');
          setGpsError('GPS fix timed out; still waiting for a high-accuracy reading...');
        } else {
          setGpsStatus('ERROR');
          setGpsError(err.message || 'Unable to acquire GPS location.');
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

  const handleStopSharing = async () => {
    cleanupWatchers();
    setSharingActive(false);
    setGpsStatus('STOPPED');
    setGpsError(null);
    if (token) {
      try {
        await stopMobileLocation(token);
        setBackendStatus('CONNECTED');
      } catch (err) {
        setGpsError(`Stopped locally, but could not notify backend: ${err.message}`);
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
    setGpsError(null);
  };

  const mapsUrl = position
    ? `https://www.google.com/maps?q=${position.latitude},${position.longitude}`
    : null;

  const accuracyPoor = position && position.accuracy_m > (sessionInfo?.max_accuracy_meters ?? 100);

  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'var(--bg-main)',
        color: 'var(--text-primary)',
        padding: '1rem',
        display: 'flex',
        justifyContent: 'center'
      }}
    >
      <div style={{ width: '100%', maxWidth: '480px', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
        {/* Branding Header */}
        <div className="card" style={{ padding: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
              <div className="brand-mark">
                <ShieldAlert size={19} />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: '1rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  GuardianPi <span className="brand-version">2.0</span>
                </div>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                  Mobile GPS Location Companion
                </div>
              </div>
            </div>

            <span
              className={`badge ${
                backendStatus === 'CONNECTED'
                  ? 'success'
                  : backendStatus === 'CHECKING'
                    ? 'info'
                    : 'danger'
              }`}
            >
              <Wifi size={12} />
              {backendStatus === 'CONNECTED'
                ? 'Paired'
                : backendStatus === 'CHECKING'
                  ? 'Checking'
                  : backendStatus === 'UNAUTHORIZED'
                    ? 'Unpaired'
                    : 'Offline'}
            </span>
          </div>

          {sessionInfo && (
            <div style={{ marginTop: '0.7rem', paddingTop: '0.65rem', borderTop: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
              <span>Device: <strong className="mono">{sessionInfo.device_id}</strong></span>
              <span>Vehicle: <strong className="mono">{sessionInfo.vehicle_id}</strong></span>
            </div>
          )}
        </div>

        {/* Secure Context Warning if on Plain HTTP */}
        {!isSecure && (
          <div className="notice-banner danger">
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
            <span>
              <strong>Insecure HTTP Context:</strong> Mobile browsers disable GPS on non-HTTPS URLs. Open the HTTPS tunnel URL generated on your laptop to enable GPS sharing.
            </span>
          </div>
        )}

        {/* Pairing Token Input (if missing or unauthorized) */}
        {(!token || backendStatus === 'UNAUTHORIZED') && (
          <form className="card" onSubmit={handleApplyToken} style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
            <div style={{ fontWeight: 600, fontSize: '0.86rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <KeyRound size={15} color="#38BDF8" />
              Device Pairing Token Required
            </div>
            <p style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
              Open the full companion link copied from Device Monitoring, or paste the pairing token below.
            </p>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                type="text"
                className="input"
                value={tokenInput}
                onChange={(e) => setTokenInput(e.target.value)}
                placeholder="Paste pairing token..."
                style={{ flex: 1 }}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                Pair
              </button>
            </div>
          </form>
        )}

        {/* Main Controls */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <span
              className={`badge ${
                gpsStatus === 'ACTIVE'
                  ? 'success'
                  : gpsStatus === 'WAITING_FIX'
                    ? 'warning'
                    : gpsStatus === 'ERROR' || gpsStatus === 'INSECURE'
                      ? 'danger'
                      : 'muted'
              }`}
            >
              <span className="status-dot" />
              GPS Sharing: {gpsStatus}
            </span>

            <span className={`badge ${permissionState === 'granted' ? 'success' : permissionState === 'denied' ? 'danger' : 'muted'}`}>
              Permission: {permissionState}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
            <button
              type="button"
              className="btn btn-operational"
              style={{ padding: '0.75rem', fontSize: '0.85rem' }}
              disabled={sharingActive}
              onClick={handleStartSharing}
            >
              <Navigation size={16} />
              Start Location Sharing
            </button>
            <button
              type="button"
              className="btn btn-emergency"
              style={{ padding: '0.75rem', fontSize: '0.85rem' }}
              disabled={!sharingActive}
              onClick={handleStopSharing}
            >
              <Square size={15} />
              Stop Location Sharing
            </button>
          </div>

          {gpsError && (
            <div className="notice-banner warning">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>{gpsError}</span>
            </div>
          )}

          {accuracyPoor && (
            <div className="notice-banner warning">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>
                Estimated accuracy (±{position.accuracy_m}m) exceeds {sessionInfo?.max_accuracy_meters ?? 100}m; backend will hold fallback until a sharper GPS lock arrives.
              </span>
            </div>
          )}
        </div>

        {/* Live Telemetry Readout */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
            <div className="telemetry-box">
              <div className="telemetry-label">Latitude</div>
              <div className="telemetry-value" style={{ fontSize: '0.95rem' }}>
                {position ? position.latitude.toFixed(6) : '—'}
              </div>
            </div>

            <div className="telemetry-box">
              <div className="telemetry-label">Longitude</div>
              <div className="telemetry-value" style={{ fontSize: '0.95rem' }}>
                {position ? position.longitude.toFixed(6) : '—'}
              </div>
            </div>

            <div className="telemetry-box">
              <div className="telemetry-label">Est. Accuracy</div>
              <div className="telemetry-value" style={{ fontSize: '0.95rem', color: accuracyPoor ? '#F59E0B' : '#10B981' }}>
                {position ? `±${position.accuracy_m} m` : '—'}
              </div>
            </div>

            <div className="telemetry-box">
              <div className="telemetry-label">Last Update</div>
              <div className="telemetry-value" style={{ fontSize: '0.88rem' }}>
                {position ? position.local_time : '—'}
              </div>
              <div className="telemetry-sub">
                {lastBackendSync ? `Synced: ${lastBackendSync}` : 'Not synced yet'}
              </div>
            </div>
          </div>

          {mapsUrl && (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary"
              style={{ width: '100%' }}
            >
              <MapPin size={16} />
              Open Current Location in Google Maps
              <ExternalLink size={14} />
            </a>
          )}
        </div>

        {/* Operational Instructions */}
        <div className="notice-banner info">
          <Info size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>
            Keep this page open and active on your phone while riding, and ensure the phone accompanies the motorcycle. Only the latest valid position is stored unless an accident is registered.
          </span>
        </div>

        {sharingActive && backendStatus === 'CONNECTED' && position && !accuracyPoor && (
          <div className="notice-banner" style={{ borderColor: 'var(--color-operational-border)' }}>
            <CheckCircle2 size={15} color="#10B981" style={{ flexShrink: 0, marginTop: '2px' }} />
            <span>
              Live mobile GPS is actively streaming to GuardianPi every ~5 seconds.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
