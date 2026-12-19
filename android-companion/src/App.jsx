import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Geolocation } from '@capacitor/geolocation';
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
  Info,
  PhoneCall,
  Smartphone,
  ShieldCheck,
  Radio,
  BatteryCharging,
  Settings
} from 'lucide-react';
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

  return (
    <div className="companion-shell">
      <div className="companion-stack">
        {/* Branding Header */}
        <div className="card">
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
                  Android GPS &amp; SIM Call Companion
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
                ? (networkConnected ? 'Paired' : 'No Network')
                : backendStatus === 'CHECKING'
                  ? 'Checking'
                  : backendStatus === 'UNAUTHORIZED'
                    ? 'Unpaired'
                    : (networkConnected ? 'Gateway Offline' : 'No Network')}
            </span>
          </div>

          {sessionInfo && (
            <div
              style={{
                marginTop: '0.7rem',
                paddingTop: '0.65rem',
                borderTop: '1px solid var(--border-color)',
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: '0.76rem',
                color: 'var(--text-secondary)'
              }}
            >
              <span>
                Device: <strong className="mono">{sessionInfo.device_id}</strong>
              </span>
              <span>
                Vehicle: <strong className="mono">{sessionInfo.vehicle_id}</strong>
              </span>
            </div>
          )}
        </div>

        {/* Gateway URL & Pairing Card */}
        <form className="card" onSubmit={handleSaveConnection} style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          <div className="card-header" style={{ marginBottom: '0.15rem' }}>
            <div className="card-title">
              <KeyRound size={15} color="#38BDF8" />
              Tunnel Gateway &amp; Device Pairing
            </div>
            <span className={`badge ${nativeAndroid ? 'info' : 'muted'}`}>
              <Smartphone size={11} />
              {nativeAndroid ? 'Android APK' : 'Web Preview'}
            </span>
          </div>

          <div>
            <div className="telemetry-label" style={{ marginBottom: '0.25rem' }}>HTTPS Companion Gateway Base URL</div>
            <input
              type="url"
              className="input mono"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://xxxx.trycloudflare.com or paste full companion URL"
            />
          </div>

          <div>
            <div className="telemetry-label" style={{ marginBottom: '0.25rem' }}>Device Pairing Token</div>
            <input
              type="text"
              className="input mono"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste pairing token from Device Monitoring"
            />
          </div>

          {!isHttpsGateway && baseUrl && (
            <div className="notice-banner warning">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>Use an HTTPS tunnel URL (Cloudflare Tunnel / localhost.run) for mobile connectivity over cellular networks.</span>
            </div>
          )}

          {pairMessage && (
            <div className="notice-banner danger">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>{pairMessage}</span>
            </div>
          )}

          <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
            Save Gateway URL &amp; Connect
          </button>
        </form>

        {/* Live GPS & Background Safety Monitoring Section */}
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <div className="card-title">
              <Navigation size={15} color="#10B981" />
              {nativeAndroid ? 'Background Safety Monitoring & GPS' : 'Live GPS Sharing'}
            </div>
            <span className={`badge ${permissionState === 'granted' ? 'success' : permissionState === 'denied' ? 'danger' : 'muted'}`}>
              GPS Perm: {permissionState}
            </span>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
              {nativeAndroid && (
                <span className={`badge ${nativeServiceActive ? 'success' : 'muted'}`}>
                  <span className="status-dot" />
                  Service: {nativeServiceActive ? 'Active (Foreground)' : 'Inactive'}
                </span>
              )}
              <span
                className={`badge ${
                  gpsStatus === 'ACTIVE'
                    ? 'success'
                    : gpsStatus === 'WAITING_FIX'
                      ? 'warning'
                      : gpsStatus === 'ERROR' || gpsStatus === 'INSECURE' || gpsStatus === 'PERMISSION_DENIED' || gpsStatus === 'PROVIDER_DISABLED'
                        ? 'danger'
                        : 'muted'
                }`}
              >
                <span className="status-dot" />
                GPS: {gpsStatus}
              </span>
              <span className={`badge ${networkConnected ? 'info' : 'danger'}`}>
                Net: {networkConnected ? 'Online' : 'Offline'}
              </span>
            </div>
            <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
              {lastBackendSync ? `Last Sync: ${lastBackendSync}` : 'Not synced yet'}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
            <button
              type="button"
              className="btn btn-operational"
              disabled={sharingActive}
              onClick={handleStartSharing}
            >
              <Navigation size={15} />
              {nativeAndroid ? 'Start Safety Monitoring' : 'Start GPS'}
            </button>
            <button
              type="button"
              className="btn btn-emergency"
              disabled={!sharingActive}
              onClick={handleStopSharing}
            >
              <Square size={14} />
              {nativeAndroid ? 'Stop Safety Monitoring' : 'Stop GPS'}
            </button>
          </div>

          {(gpsError || monitoringError) && (
            <div className="notice-banner warning">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>{gpsError || monitoringError}</span>
            </div>
          )}

          {accuracyPoor && (
            <div className="notice-banner warning">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>
                Accuracy (±{position.accuracy_m}m) exceeds {sessionInfo?.max_accuracy_meters ?? 100}m; backend holds fallback until sharper fix.
              </span>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
            <div className="telemetry-box">
              <div className="telemetry-label">Latitude</div>
              <div className="telemetry-value">{position ? position.latitude.toFixed(6) : '—'}</div>
            </div>
            <div className="telemetry-box">
              <div className="telemetry-label">Longitude</div>
              <div className="telemetry-value">{position ? position.longitude.toFixed(6) : '—'}</div>
            </div>
            <div className="telemetry-box">
              <div className="telemetry-label">Est. Accuracy</div>
              <div className="telemetry-value" style={{ color: accuracyPoor ? '#F59E0B' : '#10B981' }}>
                {position ? `±${position.accuracy_m} m` : '—'}
              </div>
            </div>
            <div className="telemetry-box">
              <div className="telemetry-label">Last Update</div>
              <div className="telemetry-value">{position ? position.local_time : '—'}</div>
            </div>
          </div>

          {mapsUrl && (
            <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary" style={{ width: '100%' }}>
              <MapPin size={15} />
              Open Current Location in Google Maps
              <ExternalLink size={13} />
            </a>
          )}
        </div>

        {/* Automatic Emergency Call Section */}
        <div className={`card ${lastCallEvent?.status === 'CALL_INITIATED' ? 'card-emergency' : ''}`} style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
          <div className="card-header" style={{ marginBottom: 0 }}>
            <div className="card-title">
              <PhoneCall size={16} color="#EF4444" />
              Automatic Emergency Call
            </div>
            <span className={`badge ${autoCallEnabled ? 'success' : 'muted'}`}>
              {autoCallEnabled
                ? (nativeServiceActive ? 'Enabled (Service Poll)' : 'Enabled (Foreground Poll)')
                : 'Disabled'}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
            <div className="telemetry-box">
              <div className="telemetry-label">CALL_PHONE Permission</div>
              <div className="telemetry-value" style={{ fontSize: '0.84rem', color: capabilities.callPermission === 'granted' ? '#10B981' : '#F59E0B' }}>
                {capabilities.callPermission}
              </div>
            </div>
            <div className="telemetry-box">
              <div className="telemetry-label">Cellular SIM State</div>
              <div className="telemetry-value" style={{ fontSize: '0.84rem', color: capabilities.simReady ? '#10B981' : '#F59E0B' }}>
                {capabilities.supported ? capabilities.simState : 'NO_TELEPHONY'}
              </div>
            </div>
            <div className="telemetry-box">
              <div className="telemetry-label">Emergency Contact</div>
              <div className="telemetry-value" style={{ fontSize: '0.84rem' }}>
                {callConfig?.emergency_contact_masked || 'Unpaired'}
              </div>
              <div className="telemetry-sub">Configured &amp; consented contact only</div>
            </div>
            <div className="telemetry-box">
              <div className="telemetry-label">Call Poll Mode</div>
              <div className="telemetry-value" style={{ fontSize: '0.84rem' }}>
                {nativeServiceActive
                  ? 'Foreground Service'
                  : capabilities.isAppForeground
                    ? 'Foreground Active'
                    : 'Backgrounded'}
              </div>
              <div className="telemetry-sub">
                {nativeServiceActive ? '3s persistent service poll' : 'Every 3s while open'}
              </div>
            </div>
          </div>

          {nativeAndroid && (
            <div
              style={{
                padding: '0.7rem',
                borderRadius: '0.5rem',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-input)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.6rem',
                flexWrap: 'wrap'
              }}
            >
              <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', flex: '1 1 200px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                  <BatteryCharging size={14} color={capabilities.batteryOptimizationIgnored ? '#10B981' : '#F59E0B'} />
                  Battery Optimization:{' '}
                  <span style={{ color: capabilities.batteryOptimizationIgnored ? '#10B981' : '#F59E0B' }}>
                    {capabilities.batteryOptimizationIgnored ? 'Unrestricted' : 'Optimized (May Throttle)'}
                  </span>
                </div>
                <div style={{ marginTop: '0.25rem', lineHeight: 1.4 }}>
                  For iQOO/OriginOS reliability: set Battery to High background power consumption, enable Auto-start, lock app in Recents, and allow Notifications.
                </div>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => EmergencyCallNative.openBatteryOptimizationSettings().catch(() => {})}
              >
                <Settings size={13} />
                Battery Settings
              </button>
            </div>
          )}

          <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn ${autoCallEnabled ? 'btn-secondary' : 'btn-operational'}`}
              style={{ flex: '1 1 180px' }}
              onClick={handleToggleAutoCall}
            >
              <ShieldCheck size={15} />
              {autoCallEnabled ? 'Disable Auto Calling' : 'Enable Auto Calling'}
            </button>

            <button
              type="button"
              className="btn btn-secondary"
              style={{ flex: '1 1 160px' }}
              onClick={handleRequestCallPermissions}
            >
              Request Phone Permission
            </button>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.6rem', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <Radio size={13} color="#38BDF8" />
              {callStateText}
            </span>

            <button
              type="button"
              className="btn btn-emergency btn-sm"
              disabled={!callConfig?.contact_configured || !nativeAndroid}
              onClick={() => setConfirmTestCallOpen(true)}
            >
              <PhoneCall size={13} />
              Test Call
            </button>
          </div>

          {confirmTestCallOpen && (
            <div className="notice-banner danger" style={{ flexDirection: 'column', gap: '0.6rem' }}>
              <div>
                <strong>Confirm Real Outgoing SIM Test Call:</strong> This will dial{' '}
                <strong className="mono">{callConfig?.emergency_contact_masked}</strong> using this phone&apos;s SIM card via <code>Intent.ACTION_CALL</code>.
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', width: '100%', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={testCallBusy}
                  onClick={() => setConfirmTestCallOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-emergency btn-sm"
                  disabled={testCallBusy}
                  onClick={handleConfirmedTestCall}
                >
                  {testCallBusy ? 'Launching...' : 'Confirm & Place Test Call'}
                </button>
              </div>
            </div>
          )}

          {callError && (
            <div className="notice-banner danger">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>{callError}</span>
            </div>
          )}

          {lastCallEvent && (
            <div className="notice-banner info">
              <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>
                Last event ({lastCallEvent.time}): <strong>{lastCallEvent.incidentId}</strong> ({lastCallEvent.callRequestId}) — status{' '}
                <strong className="mono">{lastCallEvent.status}</strong>.
              </span>
            </div>
          )}

          <div className="notice-banner info">
            <Info size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
            <span>
              Places a normal outgoing SIM call via <code>Intent.ACTION_CALL</code> after the 15s cancellation window (never calls for cancelled or simulated incidents) as an attention alert so the recipient checks the emergency SMS. Keep this companion app open and active; Android restricts automatic background or locked-screen activity launches, posting an actionable notification fallback instead.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
