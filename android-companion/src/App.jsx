import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Geolocation } from '@capacitor/geolocation';
import AppHeader from './components/AppHeader';
import SettingsView from './components/SettingsView';
import SetupView from './components/SetupView';
import StatusView from './components/StatusView';
import TabBar from './components/TabBar';
import TestCallDialog from './components/TestCallDialog';
import {
  connectionChip,
  deriveHero,
  deriveStatus,
  formatMasked,
  friendlyError
} from './utils/plainLanguage';
import EmergencyCallNative, { isNativeAndroid } from './plugins/emergencyCall';
import {
  ackPendingCall,
  claimPendingCall,
  extractUrlAndToken,
  fetchCallConfig,
  fetchPendingCall,
  normalizeBaseUrl,
  sendLocation,
  stopLocation,
  updateCallSettings,
  verifySession
} from './services/companionApi';

const GPS_SEND_INTERVAL_MS = 5000;
const CALL_POLL_INTERVAL_MS = 3000;
const MAX_RETRY_BACKOFF_MS = 15000;

const STORAGE_BASE_URL = 'guardianpi_android_base_url';
const STORAGE_TOKEN = 'guardianpi_android_pairing_token';
const STORAGE_AUTO_CALL = 'guardianpi_android_auto_call_enabled';

const OBSOLETE_VOICE_STORAGE_KEYS = [
  'guardianpi_android_voice_enabled',
  'guardianpi_android_voice_message',
  'guardianpi_android_voice_delay_sec',
  'guardianpi_android_voice_repeat',
  'guardianpi_android_voice_stream_mode'
];

function cleanupObsoleteVoiceStorage() {
  try {
    for (const k of OBSOLETE_VOICE_STORAGE_KEYS) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

function readStoredBaseUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const paramUrl = normalizeBaseUrl(params.get('url') || '');
    if (paramUrl) {
      localStorage.setItem(STORAGE_BASE_URL, paramUrl);
      return paramUrl;
    }
    return normalizeBaseUrl(localStorage.getItem(STORAGE_BASE_URL) || '');
  } catch {
    return '';
  }
}

function readStoredToken() {
  try {
    const params = new URLSearchParams(window.location.search);
    const paramToken = (params.get('token') || '').trim();
    if (paramToken) {
      localStorage.setItem(STORAGE_TOKEN, paramToken);
      return paramToken;
    }
    return (localStorage.getItem(STORAGE_TOKEN) || '').trim();
  } catch {
    return '';
  }
}

function readStoredAutoCall() {
  try {
    const raw = localStorage.getItem(STORAGE_AUTO_CALL);
    if (raw === null) return false;
    return raw === 'true';
  } catch {
    return false;
  }
}

export default function App() {
  const [baseUrl, setBaseUrl] = useState(readStoredBaseUrl);
  const [urlInput, setUrlInput] = useState(readStoredBaseUrl);
  const [token, setToken] = useState(readStoredToken);
  const [tokenInput, setTokenInput] = useState(readStoredToken);

  const [sessionInfo, setSessionInfo] = useState(null);
  const [callConfig, setCallConfig] = useState(null);
  const [backendStatus, setBackendStatus] = useState(() =>
    readStoredBaseUrl() && readStoredToken() ? 'CHECKING' : 'UNPAIRED'
  );
  const [pairMessage, setPairMessage] = useState(null);

  // GPS sharing state
  const [sharingActive, setSharingActive] = useState(false);
  const [permissionState, setPermissionState] = useState('prompt');
  const [gpsStatus, setGpsStatus] = useState('STOPPED');
  const [gpsError, setGpsError] = useState(null);
  const [position, setPosition] = useState(null);
  const [lastBackendSync, setLastBackendSync] = useState(null);
  const [nativeServiceActive, setNativeServiceActive] = useState(false);
  const [networkConnected, setNetworkConnected] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [monitoringError, setMonitoringError] = useState(null);

  // Native Automatic Emergency Call state
  const [autoCallEnabled, setAutoCallEnabled] = useState(readStoredAutoCall);
  const [capabilities, setCapabilities] = useState({
    nativePlugin: isNativeAndroid(),
    supported: isNativeAndroid(),
    simReady: false,
    simState: 'CHECKING',
    callPermission: 'prompt',
    notificationPermission: 'prompt',
    locationPermission: 'prompt',
    isAppForeground: true,
    isScreenLocked: false,
    batteryOptimizationIgnored: false
  });
  const [callStateText, setCallStateText] = useState('Idle — waiting for paired monitoring');
  const [callError, setCallError] = useState(null);
  const [lastCallEvent, setLastCallEvent] = useState(null);
  const [confirmTestCallOpen, setConfirmTestCallOpen] = useState(false);
  const [testCallBusy, setTestCallBusy] = useState(false);
  const [connectNonce, setConnectNonce] = useState(0);
  const [view, setView] = useState('status');

  const watchIdRef = useRef(null);
  const latestPosRef = useRef(null);
  const lastSentAtRef = useRef(0);
  const sendIntervalRef = useRef(null);

  const baseUrlRef = useRef(baseUrl);
  const tokenRef = useRef(token);
  const autoCallRef = useRef(autoCallEnabled);
  const capabilitiesRef = useRef(capabilities);
  const backendStatusRef = useRef(backendStatus);
  const lastSyncedSettingsKeyRef = useRef('');
  const callPollBusyRef = useRef(false);
  const pollTimerRef = useRef(null);
  const consecutivePollErrorsRef = useRef(0);
  const handledCallIdsRef = useRef(new Set());
  const prevNativeActiveRef = useRef(false);
  const pendingSectionRef = useRef(null);

  useEffect(() => {
    cleanupObsoleteVoiceStorage();
  }, []);

  useEffect(() => {
    baseUrlRef.current = baseUrl;
  }, [baseUrl]);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  useEffect(() => {
    autoCallRef.current = autoCallEnabled;
  }, [autoCallEnabled]);

  useEffect(() => {
    capabilitiesRef.current = capabilities;
  }, [capabilities]);

  useEffect(() => {
    backendStatusRef.current = backendStatus;
  }, [backendStatus]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleOnline = () => {
      setNetworkConnected(true);
      if (backendStatusRef.current === 'OFFLINE' && baseUrlRef.current && tokenRef.current) {
        setConnectNonce((n) => n + 1);
      }
    };
    const handleOffline = () => {
      setNetworkConnected(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const nativeAndroid = isNativeAndroid();
  const isHttpsGateway = baseUrl ? baseUrl.startsWith('https://') : true;

  const scrollToSection = (id) => {
    const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
    if (!el) return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView?.({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    el.querySelector('h2')?.focus?.({ preventScroll: true });
  };

  const jumpTo = (id) => {
    if (view === 'settings') {
      scrollToSection(id);
      return;
    }
    pendingSectionRef.current = id;
    setView('settings');
  };

  const handleTabChange = (next) => {
    pendingSectionRef.current = null;
    setView(next);
    if (typeof window !== 'undefined') window.scrollTo?.(0, 0);
  };

  useEffect(() => {
    const id = pendingSectionRef.current;
    if (view !== 'settings' || !id) return;
    pendingSectionRef.current = null;
    scrollToSection(id);
  }, [view]);

  const refreshCapabilities = useCallback(async () => {
    try {
      const caps = await EmergencyCallNative.getCallCapabilities();
      capabilitiesRef.current = caps;
      setCapabilities(caps);
      return caps;
    } catch (err) {
      const fallbackCaps = {
        nativePlugin: nativeAndroid,
        supported: false,
        simReady: false,
        simState: 'ERROR',
        callPermission: 'denied',
        notificationPermission: 'unknown',
        isAppForeground: true,
        isScreenLocked: false,
        reason: err.message
      };
      capabilitiesRef.current = fallbackCaps;
      setCapabilities(fallbackCaps);
      return fallbackCaps;
    }
  }, [nativeAndroid]);

  const applyNativeMonitoringStatus = useCallback((st) => {
    if (!st) return;
    const activeNow = Boolean(st.serviceActive);
    const wasActive = prevNativeActiveRef.current;
    prevNativeActiveRef.current = activeNow;

    setNativeServiceActive(activeNow);
    if (st.gpsPermission) setPermissionState(st.gpsPermission);
    if (typeof st.networkConnected === 'boolean') {
      setNetworkConnected(st.networkConnected);
    }

    setCapabilities((prev) => ({
      ...prev,
      callPermission: st.callPermission || prev.callPermission,
      notificationPermission: st.notificationPermission || prev.notificationPermission,
      locationPermission: st.gpsPermission || prev.locationPermission,
      batteryOptimizationIgnored:
        typeof st.batteryOptimizationIgnored === 'boolean'
          ? st.batteryOptimizationIgnored
          : prev.batteryOptimizationIgnored
    }));

    if (activeNow) {
      setSharingActive(true);
      setGpsStatus(st.gpsStatus || 'WAITING_FIX');
      if (st.callMonitorStatus) setCallStateText(st.callMonitorStatus);
      if (
        backendStatusRef.current === 'OFFLINE' &&
        st.callMonitorStatus &&
        st.callMonitorStatus.startsWith('Active') &&
        baseUrlRef.current &&
        tokenRef.current
      ) {
        setConnectNonce((n) => n + 1);
      }
    } else if (wasActive) {
      setSharingActive(false);
      setGpsStatus(st.gpsStatus || 'STOPPED');
      setCallStateText(
        st.callMonitorStatus && st.callMonitorStatus.includes('Timeout')
          ? st.callMonitorStatus
          : 'Idle — safety monitoring stopped'
      );
    }

    if (st.latitude != null && st.longitude != null) {
      setPosition({
        latitude: Number(st.latitude),
        longitude: Number(st.longitude),
        accuracy_m: st.accuracyM != null ? Number(st.accuracyM) : 0,
        gps_timestamp: st.gpsTimestamp || '',
        local_time: st.gpsLocalTime || st.lastGpsSyncAt || 'Live'
      });
    }
    if (st.lastBackendSyncAt || st.lastGpsSyncAt) {
      setLastBackendSync(st.lastBackendSyncAt || st.lastGpsSyncAt);
    }
    if (st.lastError !== undefined) {
      setMonitoringError(st.lastError || null);
    }
    if (st.lastCallEvent?.callRequestId) {
      setLastCallEvent(st.lastCallEvent);
    }
  }, []);

  useEffect(() => {
    refreshCapabilities();
    if (!nativeAndroid && typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((res) => {
          setPermissionState(res.state);
        })
        .catch(() => {});
    } else if (nativeAndroid) {
      Geolocation.checkPermissions()
        .then((res) => setPermissionState(res.location || 'prompt'))
        .catch(() => {});
    }
  }, [nativeAndroid, refreshCapabilities]);

  useEffect(() => {
    if (!nativeAndroid) return;
    let active = true;
    let listenerHandle = null;

    const syncNative = async () => {
      try {
        const st = await EmergencyCallNative.getMonitoringStatus();
        if (active) applyNativeMonitoringStatus(st);
      } catch {
        // Ignore if plugin unavailable
      }
    };

    syncNative();
    Promise.resolve(
      EmergencyCallNative.addListener('monitoringStatusChanged', (st) => {
        if (active) applyNativeMonitoringStatus(st);
      })
    )
      .then((handle) => {
        listenerHandle = handle;
      })
      .catch(() => {});

    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        refreshCapabilities();
        syncNative();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      active = false;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      if (listenerHandle && typeof listenerHandle.remove === 'function') {
        listenerHandle.remove().catch(() => {});
      }
    };
  }, [nativeAndroid, applyNativeMonitoringStatus, refreshCapabilities]);

  const syncCallSettingsToServer = useCallback(async (enabledVal, capsObj = null, force = false) => {
    const curUrl = baseUrlRef.current;
    const curTok = tokenRef.current;
    if (!curUrl || !curTok) return;
    const c = capsObj || capabilitiesRef.current;
    const perm = c?.callPermission || 'unknown';
    const simReady = Boolean(c?.simReady);
    const settingsKey = `${Boolean(enabledVal)}|${perm}|${simReady}`;

    if (!force && lastSyncedSettingsKeyRef.current === settingsKey) {
      return;
    }

    try {
      const res = await updateCallSettings(curUrl, curTok, {
        auto_call_enabled: Boolean(enabledVal),
        call_permission: perm,
        sim_ready: simReady
      });
      lastSyncedSettingsKeyRef.current = settingsKey;
      setCallConfig((prev) => ({ ...prev, ...res }));
    } catch {
      // Non-fatal if temporarily offline
    }
  }, []);

  // Verify gateway URL + pairing token ONLY when pairing config changes or user reconnects
  useEffect(() => {
    if (!baseUrl || !token) {
      lastSyncedSettingsKeyRef.current = '';
      setSessionInfo(null);
      setCallConfig(null);
      setBackendStatus('UNPAIRED');
      return;
    }
    let active = true;
    lastSyncedSettingsKeyRef.current = '';
    setBackendStatus('CHECKING');
    setPairMessage(null);

    Promise.all([verifySession(baseUrl, token), fetchCallConfig(baseUrl, token)])
      .then(async ([sess, cfg]) => {
        if (!active) return;
        setSessionInfo(sess);
        setCallConfig(cfg);
        setBackendStatus('CONNECTED');

        const serverSettingsKey = `${Boolean(cfg?.device_auto_call_enabled)}|${sess?.android_call_permission || 'unknown'}|${Boolean(sess?.android_sim_ready)}`;
        lastSyncedSettingsKeyRef.current = serverSettingsKey;

        const caps = await refreshCapabilities();
        if (!active) return;
        await syncCallSettingsToServer(autoCallRef.current, caps);
        if (nativeAndroid) {
          EmergencyCallNative.updateMonitoringConfig({
            baseUrl,
            pairingToken: token,
            autoCallEnabled: autoCallRef.current
          }).catch(() => {});
        }
      })
      .catch((err) => {
        if (!active) return;
        setSessionInfo(null);
        setCallConfig(null);
        const msg = (err.message || '').toLowerCase();
        if (err.status === 401 || msg.includes('token') || msg.includes('unauthorized')) {
          setBackendStatus('UNAUTHORIZED');
        } else {
          setBackendStatus('OFFLINE');
        }
        setPairMessage(err.message || 'Unable to connect to GuardianPi gateway.');
      });

    return () => {
      active = false;
    };
  }, [baseUrl, token, connectNonce, refreshCapabilities, syncCallSettingsToServer]);

  // Single 3-second polling loop while paired and open (paused when native Foreground Service owns polling)
  useEffect(() => {
    if (backendStatus !== 'CONNECTED' || !baseUrl || !token || nativeServiceActive) return;

    let cancelled = false;
    consecutivePollErrorsRef.current = 0;

    const scheduleNext = (delayMs) => {
      if (cancelled) return;
      if (pollTimerRef.current !== null) {
        clearTimeout(pollTimerRef.current);
      }
      pollTimerRef.current = setTimeout(pollCalls, delayMs);
    };

    const pollCalls = async () => {
      if (cancelled) return;
      if (callPollBusyRef.current) {
        scheduleNext(CALL_POLL_INTERVAL_MS);
        return;
      }

      callPollBusyRef.current = true;
      let nextDelayMs = CALL_POLL_INTERVAL_MS;
      let stopPolling = false;

      try {
        const res = await fetchPendingCall(baseUrlRef.current, tokenRef.current);
        if (cancelled) return;
        consecutivePollErrorsRef.current = 0;
        setCallError((prev) => (prev && prev.startsWith('Temporary gateway/network issue') ? null : prev));

        const req = res?.call_request;
        if (!req || !req.call_request_id) {
          setCallStateText(
            autoCallRef.current
              ? 'Active — polling every 3s for hardware emergency call requests'
              : 'Automatic calling disabled by user toggle'
          );
          return;
        }

        if (handledCallIdsRef.current.has(req.call_request_id)) {
          return;
        }

        if (!autoCallRef.current) {
          setCallStateText(`Call request ${req.call_request_id} skipped locally (auto-call toggle OFF)`);
          return;
        }

        handledCallIdsRef.current.add(req.call_request_id);
        setCallError(null);
        setCallStateText(`Claiming emergency call ${req.call_request_id} for ${req.incident_id}...`);

        let claimRes;
        try {
          claimRes = await claimPendingCall(baseUrlRef.current, tokenRef.current, req.call_request_id);
        } catch (claimErr) {
          setCallError(`Claim failed: ${claimErr.message}`);
          setCallStateText('Idle — claim rejected or expired');
          return;
        }

        try {
          const callRes = await EmergencyCallNative.placeEmergencyCall({
            phoneNumber: claimRes.phone_number,
            callRequestId: req.call_request_id,
            incidentId: req.incident_id,
            recipientMasked: claimRes.recipient_masked,
            allowNotificationFallback: true
          });

          if (callRes && callRes.initiated) {
            await ackPendingCall(baseUrlRef.current, tokenRef.current, req.call_request_id, {
              status: 'CALL_INITIATED'
            });
            setLastCallEvent({
              callRequestId: req.call_request_id,
              incidentId: req.incident_id,
              recipientMasked: claimRes.recipient_masked,
              status: 'CALL_INITIATED',
              time: new Date().toLocaleTimeString('en-IN')
            });
            setCallStateText(`SIM Intent.ACTION_CALL launched for ${req.incident_id} (${claimRes.recipient_masked})`);
          } else {
            const failReason =
              callRes?.reason ||
              'Automatic SIM call blocked by Android policy; actionable notification posted.';
            const ackStatus = callRes?.userInteractionRequired
              ? 'USER_INTERACTION_REQUIRED'
              : callRes?.blockedByBackgroundPolicy
                ? 'CALL_BLOCKED'
                : 'FAILED';
            await ackPendingCall(baseUrlRef.current, tokenRef.current, req.call_request_id, {
              status: ackStatus,
              reason: failReason
            });
            setLastCallEvent({
              callRequestId: req.call_request_id,
              incidentId: req.incident_id,
              recipientMasked: claimRes.recipient_masked,
              status: ackStatus,
              time: new Date().toLocaleTimeString('en-IN')
            });
            setCallError(failReason);
            setCallStateText('Automatic call blocked; fallback notification shown');
          }
        } catch (nativeErr) {
          const errReason = nativeErr?.message || 'Android SIM calling error';
          await ackPendingCall(baseUrlRef.current, tokenRef.current, req.call_request_id, {
            status: 'FAILED',
            reason: errReason
          }).catch(() => {});
          setLastCallEvent({
            callRequestId: req.call_request_id,
            incidentId: req.incident_id,
            recipientMasked: claimRes.recipient_masked,
            status: 'FAILED',
            time: new Date().toLocaleTimeString('en-IN')
          });
          setCallError(errReason);
          setCallStateText('Emergency call failed');
        }
      } catch (pollErr) {
        if (cancelled) return;
        if (pollErr.status === 401) {
          stopPolling = true;
          setBackendStatus('UNAUTHORIZED');
          setPairMessage('Pairing token rejected by gateway. Re-enter pairing token.');
          return;
        }
        consecutivePollErrorsRef.current += 1;
        nextDelayMs = Math.min(
          MAX_RETRY_BACKOFF_MS,
          CALL_POLL_INTERVAL_MS * Math.pow(2, Math.min(consecutivePollErrorsRef.current, 3))
        );
        const retrySec = Math.round(nextDelayMs / 1000);
        setCallError(`Temporary gateway/network issue (${pollErr.message}); retrying in ${retrySec}s.`);
      } finally {
        callPollBusyRef.current = false;
        if (!cancelled && !stopPolling) {
          scheduleNext(nextDelayMs);
        }
      }
    };

    pollCalls();
    return () => {
      cancelled = true;
      if (pollTimerRef.current !== null) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [backendStatus, baseUrl, token, nativeServiceActive]);

  const transmitLocation = async (posObj) => {
    const curUrl = baseUrlRef.current;
    const curTok = tokenRef.current;
    if (!curUrl || !curTok || !posObj) return;
    try {
      const res = await sendLocation(curUrl, curTok, {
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
      const msg = err.message || 'Failed to sync GPS';
      if (err.status === 401) {
        setBackendStatus('UNAUTHORIZED');
      }
      setGpsError(`Backend sync warning: ${msg}`);
    }
  };

  const cleanupWatchers = async () => {
    if (watchIdRef.current !== null) {
      if (nativeAndroid) {
        await Geolocation.clearWatch({ id: watchIdRef.current }).catch(() => {});
      } else if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      watchIdRef.current = null;
    }
    if (sendIntervalRef.current !== null) {
      clearInterval(sendIntervalRef.current);
      sendIntervalRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (sendIntervalRef.current !== null) clearInterval(sendIntervalRef.current);
      if (watchIdRef.current !== null) {
        if (nativeAndroid) {
          Geolocation.clearWatch({ id: watchIdRef.current }).catch(() => {});
        } else if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
          navigator.geolocation.clearWatch(watchIdRef.current);
        }
        watchIdRef.current = null;
      }
    };
  }, [nativeAndroid]);

  const handleSaveConnection = (e) => {
    e.preventDefault();
    const parsedFromUrl = extractUrlAndToken(urlInput);
    const nextUrl = parsedFromUrl.baseUrl || normalizeBaseUrl(urlInput);
    const nextToken = (tokenInput.trim() || parsedFromUrl.token).trim();

    if (!nextUrl) {
      setPairMessage('Enter your HTTPS companion gateway tunnel URL (e.g. https://xxxx.trycloudflare.com).');
      return;
    }
    try {
      localStorage.setItem(STORAGE_BASE_URL, nextUrl);
      if (nextToken) {
        localStorage.setItem(STORAGE_TOKEN, nextToken);
      }
    } catch {
      // ignore storage errors
    }
    setUrlInput(nextUrl);
    if (nextToken) setTokenInput(nextToken);
    setBaseUrl(nextUrl);
    setToken(nextToken);
    setConnectNonce((n) => n + 1);
  };

  const handleStartSharing = async () => {
    setGpsError(null);
    setMonitoringError(null);
    if (!baseUrl || !token) {
      setGpsError('Configure HTTPS gateway URL and pairing token before starting safety monitoring.');
      setGpsStatus('ERROR');
      return;
    }

    await cleanupWatchers();

    if (nativeAndroid) {
      try {
        const st = await EmergencyCallNative.startSafetyMonitoring({
          baseUrl,
          pairingToken: token,
          autoCallEnabled: autoCallRef.current
        });
        applyNativeMonitoringStatus(st);
      } catch (err) {
        setGpsStatus('ERROR');
        setGpsError(err?.message || 'Unable to start native Foreground Service.');
        setSharingActive(false);
      }
      return;
    }

    setSharingActive(true);
    setGpsStatus('WAITING_FIX');
    lastSentAtRef.current = 0;
    setLastBackendSync(null); // display only: 'last success' must not show a previous run

    const onFix = (coords, ts) => {
      const nextPos = {
        latitude: coords.latitude,
        longitude: coords.longitude,
        accuracy_m: Math.round((coords.accuracy || 0) * 10) / 10,
        gps_timestamp: new Date(ts || Date.now()).toISOString(),
        local_time: new Date(ts || Date.now()).toLocaleTimeString('en-IN', {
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

      if (Date.now() - lastSentAtRef.current >= GPS_SEND_INTERVAL_MS - 300) {
        transmitLocation(nextPos);
      }
    };

    if (nativeAndroid) {
      try {
        const perm = await Geolocation.requestPermissions();
        const locPerm = perm?.location || 'prompt';
        setPermissionState(locPerm);
        if (locPerm === 'denied') {
          setGpsStatus('ERROR');
          setGpsError('Location permission denied in Android settings.');
          setSharingActive(false);
          return;
        }
        watchIdRef.current = await Geolocation.watchPosition(
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
          (geoPos, err) => {
            if (err) {
              setGpsStatus('WAITING_FIX');
              setGpsError(err.message || 'Waiting for Android GPS fix...');
              return;
            }
            if (geoPos?.coords) {
              onFix(geoPos.coords, geoPos.timestamp);
            }
          }
        );
      } catch (err) {
        setGpsStatus('ERROR');
        setGpsError(err.message || 'Unable to start Android geolocation watcher.');
        setSharingActive(false);
        return;
      }
    } else {
      if (typeof window !== 'undefined' && !window.isSecureContext) {
        setGpsStatus('INSECURE');
        setGpsError('Browser geolocation requires HTTPS.');
        setSharingActive(false);
        return;
      }
      if (!navigator?.geolocation) {
        setGpsStatus('ERROR');
        setGpsError('Geolocation unsupported.');
        setSharingActive(false);
        return;
      }
      watchIdRef.current = navigator.geolocation.watchPosition(
        (geoPos) => onFix(geoPos.coords, geoPos.timestamp),
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            setPermissionState('denied');
            setGpsStatus('ERROR');
            setGpsError('Location permission denied.');
            cleanupWatchers();
            setSharingActive(false);
          } else {
            setGpsStatus('WAITING_FIX');
            setGpsError(err.message || 'Waiting for GPS fix...');
          }
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
      );
    }

    sendIntervalRef.current = setInterval(() => {
      if (latestPosRef.current && Date.now() - lastSentAtRef.current >= GPS_SEND_INTERVAL_MS - 300) {
        transmitLocation(latestPosRef.current);
      }
    }, GPS_SEND_INTERVAL_MS);
  };

  const handleStopSharing = async () => {
    await cleanupWatchers();
    if (nativeAndroid) {
      try {
        const st = await EmergencyCallNative.stopSafetyMonitoring();
        applyNativeMonitoringStatus(st);
      } catch (err) {
        setGpsError(`Error stopping monitoring service: ${err.message}`);
      }
      setSharingActive(false);
      setGpsStatus('STOPPED');
      setMonitoringError(null);
      return;
    }

    setSharingActive(false);
    setGpsStatus('STOPPED');
    setGpsError(null);
    if (baseUrl && token) {
      try {
        await stopLocation(baseUrl, token);
      } catch (err) {
        setGpsError(`Stopped locally, but backend sync failed: ${err.message}`);
      }
    }
  };

  const handleRequestCallPermissions = async () => {
    setCallError(null);
    try {
      const res = await EmergencyCallNative.requestCallPermissions();
      const caps = await refreshCapabilities();
      await syncCallSettingsToServer(autoCallEnabled, caps);
      if (res.callPermission === 'denied') {
        setCallError('CALL_PHONE permission denied. Enable Phone permission for GuardianPi Companion in Android App Settings.');
      }
    } catch (err) {
      setCallError(err.message || 'Could not request Android permissions.');
    }
  };

  const handleToggleAutoCall = async () => {
    setCallError(null);
    const nextEnabled = !autoCallEnabled;
    if (nextEnabled && nativeAndroid) {
      const res = await EmergencyCallNative.requestCallPermissions();
      const caps = await refreshCapabilities();
      if (res.callPermission !== 'granted') {
        setCallError('CALL_PHONE runtime permission must be granted before enabling automatic emergency calling.');
        await syncCallSettingsToServer(false, caps);
        return;
      }
      if (!caps.supported) {
        setCallError('This device reports no cellular telephony hardware; automatic SIM calling cannot be enabled.');
        return;
      }
    }

    setAutoCallEnabled(nextEnabled);
    try {
      localStorage.setItem(STORAGE_AUTO_CALL, String(nextEnabled));
    } catch {
      // ignore
    }
    const caps = await refreshCapabilities();
    await syncCallSettingsToServer(nextEnabled, caps);
    if (nativeAndroid) {
      EmergencyCallNative.updateMonitoringConfig({
        baseUrl: baseUrlRef.current,
        pairingToken: tokenRef.current,
        autoCallEnabled: nextEnabled
      }).catch(() => {});
    }
  };

  const handleConfirmedTestCall = async () => {
    setTestCallBusy(true);
    setCallError(null);
    try {
      let targetNumber = callConfig?.emergency_contact;
      if (!targetNumber && baseUrl && token) {
        const freshCfg = await fetchCallConfig(baseUrl, token);
        setCallConfig(freshCfg);
        targetNumber = freshCfg?.emergency_contact;
      }
      if (!targetNumber) {
        throw new Error(callConfig?.contact_error || 'No configured emergency contact returned by paired GuardianPi backend.');
      }

      const res = await EmergencyCallNative.placeEmergencyCall({
        phoneNumber: targetNumber,
        callRequestId: 'TEST-CALL-MANUAL',
        incidentId: 'MANUAL-TEST',
        recipientMasked: callConfig?.emergency_contact_masked || '',
        allowNotificationFallback: false
      });

      if (!res?.initiated) {
        throw new Error(res?.reason || 'SIM call intent was not launched.');
      }
      setCallStateText(`Test SIM call intent launched to ${callConfig?.emergency_contact_masked || 'emergency contact'}`);
      setConfirmTestCallOpen(false);
    } catch (err) {
      setCallError(err.message || 'Test call failed.');
    } finally {
      setTestCallBusy(false);
    }
  };

  const mapsUrl = position
    ? `https://www.google.com/maps?q=${position.latitude},${position.longitude}`
    : null;
  const accuracyPoor = position && position.accuracy_m > (sessionInfo?.max_accuracy_meters ?? 100);

  // ---- Presentation only: everything below turns existing state into plain words ----
  const paired = Boolean(baseUrl && token);
  const monitoring = sharingActive || nativeServiceActive;
  const pollFailing =
    backendStatus === 'CONNECTED' && Boolean(callError && callError.startsWith('Temporary gateway/network issue'));
  const maskedContact = callConfig?.emergency_contact_masked || '';

  const chip = connectionChip({ backendStatus, networkConnected });
  const hero = deriveHero({
    paired,
    backendStatus,
    networkConnected,
    permissionState,
    monitoring,
    gpsStatus,
    pollFailing,
    autoCallEnabled,
    nativeAndroid,
    callPermission: capabilities.callPermission
  });

  const syncFailing = Boolean(gpsError && gpsError.startsWith('Backend sync warning'));
  const groups = deriveStatus({
    backendStatus,
    networkConnected,
    permissionState,
    monitoring,
    gpsStatus,
    position,
    accuracyPoor: Boolean(accuracyPoor),
    lastSync: lastBackendSync,
    syncFailing,
    pollFailing,
    autoCallEnabled,
    nativeAndroid,
    capabilities,
    maskedContact,
    deviceId: sessionInfo?.device_id
  });

  const notices = [];
  if (gpsError || monitoringError) {
    notices.push({ key: 'gps', tone: 'warn', text: friendlyError(gpsError || monitoringError) });
  }
  if (accuracyPoor) {
    notices.push({
      key: 'accuracy',
      tone: 'warn',
      text: `Your location signal is weak (about ${Math.round(position.accuracy_m)} m). GuardianPi waits for a sharper fix.`
    });
  }
  if (!monitoring && backendStatus === 'OFFLINE') {
    notices.push({
      key: 'gateway',
      tone: 'danger',
      text: networkConnected
        ? "Can't reach the GuardianPi gateway right now. Check the web address in Settings."
        : 'This phone has no network connection.'
    });
  }
  if (callError && !pollFailing) {
    notices.push({ key: 'call', tone: 'danger', text: friendlyError(callError) });
  }

  const handleHeroAction = (key) => {
    if (key === 'allowLocation' || key === 'start') {
      handleStartSharing();
    } else if (key === 'retry') {
      setConnectNonce((n) => n + 1);
    } else if (key === 'allowCalls') {
      handleRequestCallPermissions();
    } else {
      jumpTo('section-connection');
    }
  };

  if (!paired) {
    return (
      <SetupView
        urlInput={urlInput}
        onUrlChange={setUrlInput}
        tokenInput={tokenInput}
        onTokenChange={setTokenInput}
        onSubmit={handleSaveConnection}
        isHttpsGateway={isHttpsGateway}
        baseUrl={baseUrl}
        pairMessage={pairMessage}
      />
    );
  }

  return (
    <div className="app">
      <AppHeader chip={chip} />

      <main id="view-status" hidden={view !== 'status'}>
        <StatusView
          hero={hero}
          onHeroAction={handleHeroAction}
          groups={groups}
          onJump={jumpTo}
          lastCallEvent={lastCallEvent}
          notices={notices}
          monitoring={monitoring}
          onStop={handleStopSharing}
        />
      </main>

      <main id="view-settings" hidden={view !== 'settings'}>
        <SettingsView
          chipLabel={chip.label}
          connection={{
            urlInput,
            onUrlChange: setUrlInput,
            tokenInput,
            onTokenChange: setTokenInput,
            onSubmit: handleSaveConnection,
            isHttpsGateway,
            baseUrl,
            pairMessage
          }}
          location={{
            permissionState,
            onAllow: handleStartSharing
          }}
          call={{
            autoCallEnabled,
            onToggleAutoCall: handleToggleAutoCall,
            maskedContact,
            callPermission: capabilities.callPermission,
            onRequestPermission: handleRequestCallPermissions,
            capabilities,
            nativeAndroid,
            batteryUnrestricted: Boolean(capabilities.batteryOptimizationIgnored),
            onOpenBattery: () => EmergencyCallNative.openBatteryOptimizationSettings().catch(() => {}),
            callErrorText: callError ? friendlyError(callError) : '',
            contactConfigured: Boolean(callConfig?.contact_configured),
            testCallDisabled: !callConfig?.contact_configured || !nativeAndroid,
            onOpenTestCall: () => setConfirmTestCallOpen(true)
          }}
          tech={{
            runningIn: nativeAndroid ? 'Android app' : 'Browser preview',
            serviceMode: nativeServiceActive
              ? 'Foreground Service'
              : capabilities.isAppForeground
                ? 'Foreground Active'
                : 'Backgrounded',
            serviceState: nativeAndroid ? (nativeServiceActive ? 'Active (Foreground)' : 'Inactive') : '',
            pollInterval: nativeServiceActive ? '3s persistent service poll' : 'Every 3s while open',
            gpsStatus,
            deviceId: sessionInfo?.device_id,
            vehicleId: sessionInfo?.vehicle_id,
            lastSync: lastBackendSync,
            latitude: position ? position.latitude.toFixed(6) : '',
            longitude: position ? position.longitude.toFixed(6) : '',
            accuracy: position ? `\u00b1${position.accuracy_m} m` : '',
            lastFix: position ? position.local_time : '',
            callStateText,
            simState: capabilities.supported ? capabilities.simState : 'NO_TELEPHONY',
            callPermission: capabilities.callPermission,
            gpsError,
            monitoringError,
            callError,
            pairMessage,
            lastCallRequestId: lastCallEvent?.callRequestId,
            lastCallIncidentId: lastCallEvent?.incidentId,
            lastCallStatus: lastCallEvent?.status,
            mapsUrl
          }}
        />
      </main>

      <TabBar view={view} onChange={handleTabChange} />

      {confirmTestCallOpen && (
        <TestCallDialog
          maskedNumber={formatMasked(maskedContact) || 'your emergency contact'}
          busy={testCallBusy}
          errorText={callError ? friendlyError(callError) : ''}
          onCancel={() => setConfirmTestCallOpen(false)}
          onConfirm={handleConfirmedTestCall}
        />
      )}
    </div>
  );
}
