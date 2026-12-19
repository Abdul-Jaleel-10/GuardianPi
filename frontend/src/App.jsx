import React, { Suspense, lazy, useState, useEffect, useRef, useCallback } from 'react';
import Sidebar from './components/Sidebar';
import AppHeader from './components/AppHeader';
import EmergencyAlertModal from './components/EmergencyAlertModal';
import SimulationModal from './components/SimulationModal';
import ImageLightbox from './components/ImageLightbox';
const PrintHost = lazy(() => import('./components/evidence/PrintHost'));
import { ToastProvider } from './components/Toasts';
import { useToast } from './components/useToast';
import { NAV, pageFromLocation } from './components/nav';
import { evaluateLiveDeviceSnapshot } from './utils/formatters';
import { isDemo } from './utils/labels';
const OverviewPage = lazy(() => import('./pages/OverviewPage'));
const EmergencyPage = lazy(() => import('./pages/EmergencyPage'));
const BlackBoxPage = lazy(() => import('./pages/BlackBoxPage'));
const HistoryPage = lazy(() => import('./pages/HistoryPage'));
const DevicesPage = lazy(() => import('./pages/DevicesPage'));
const ActivityPage = lazy(() => import('./pages/ActivityPage'));
const AboutPage = lazy(() => import('./pages/AboutPage'));
const LocationCompanionPage = lazy(() => import('./pages/LocationCompanionPage'));
const SharedIncidentPage = lazy(() => import('./pages/SharedIncidentPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const UnauthorizedPage = lazy(() => import('./pages/UnauthorizedPage'));
import {
  fetchStats, fetchAccidents, fetchLogs, fetchAuthSession, logoutOperator, setUnauthorizedHandler,
  cancelAccidentAlert, sendSosImmediately, acknowledgeAccident, assistanceArranged, resolveAccident, rotateLocationToken
} from './services/api';
import { Info } from 'lucide-react';

const PAGES = {
  overview: OverviewPage,
  emergency: EmergencyPage,
  blackbox: BlackBoxPage,
  history: HistoryPage,
  devices: DevicesPage,
  activity: ActivityPage,
  about: AboutPage
};

/** Plain description of what the active test flags actually switch off. */
function describeTestMode(stats) {
  if (!stats) return null;
  if (stats.hardware_evidence_test_mode) {
    return {
      title: 'Hardware evidence test mode',
      text: 'Text messages and automatic emergency calls are switched off. Photos, GPS, sensor readings and the 15-second window still run.'
    };
  }
  if (stats.sms_test_suppressed) {
    return {
      title: 'Call test mode',
      text: "Text messages are switched off. Automatic emergency calls from the rider's phone are still active."
    };
  }
  return null;
}

function syncLabel(stats, backendOnline, nowMs) {
  const at = stats?._receivedAtMs;
  if (!at) return '';
  const sec = Math.max(0, Math.round((nowMs - at) / 1000));
  if (!backendOnline) {
    const clock = new Date(at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
    return `cached ${clock}`;
  }
  return sec < 5 ? 'synced now' : `synced ${sec}s ago`;
}

function PageLoading() {
  return <div className="center-page muted" role="status" aria-live="polite">Loading…</div>;
}

export default function App() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  const shared = pathname.match(/^\/i\/([^/]+)\/?$/);

  if (shared) return <Suspense fallback={<PageLoading />}><SharedIncidentPage token={shared[1]} /></Suspense>;
  if (pathname === '/location-companion') return <Suspense fallback={<PageLoading />}><LocationCompanionPage /></Suspense>;

  return (
    <ToastProvider>
      <CommandCentre initialPath={pathname} initialSearch={typeof window !== 'undefined' ? window.location.search : ''} />
    </ToastProvider>
  );
}

function CommandCentre({ initialPath = '/', initialSearch = '' }) {
  const toast = useToast();
  const [page, setPage] = useState(() => pageFromLocation(initialPath, initialSearch));
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('gp.sidebar') === 'collapsed'; } catch { return false; }
  });
  const [drawer, setDrawer] = useState(false);

  const [authChecked, setAuthChecked] = useState(false);
  const [authSession, setAuthSession] = useState(null);
  const [authNotice, setAuthNotice] = useState({ reason: null, text: '' });
  const [showUnauthorized, setShowUnauthorized] = useState(initialPath === '/unauthorized');
  const [loginRequested, setLoginRequested] = useState(initialPath === '/login');

  const [emergencyId, setEmergencyId] = useState(null);
  const [blackBoxId, setBlackBoxId] = useState(null);

  const [stats, setStats] = useState(null);
  const [accidents, setAccidents] = useState([]);
  const [logs, setLogs] = useState([]);
  const [logsPaused, setLogsPaused] = useState(false);
  const [backendOnline, setBackendOnline] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);

  const [lightbox, setLightbox] = useState(null);
  const [lightboxList, setLightboxList] = useState([]);
  const [demoOpen, setDemoOpen] = useState(false);
  const [printId, setPrintId] = useState(null);

  const inFlight = useRef(false);
  const logsPausedRef = useRef(logsPaused);
  useEffect(() => { logsPausedRef.current = logsPaused; }, [logsPaused]);

  const requiresLogin = Boolean(authChecked && (authSession?.remote_mode || authSession?.local_auth_required || loginRequested));
  const blocked = Boolean(!authChecked || (requiresLogin && !authSession?.authenticated));
  const isRemote = Boolean(authSession?.remote_mode || stats?.access_scope === 'remote');

  const navigate = useCallback((id) => {
    const item = NAV.find((n) => n.id === id) || NAV[0];
    setPage(item.id);
    setDrawer(false);
    if (`${window.location.pathname}${window.location.search}` !== item.path) {
      window.history.pushState({}, '', item.path);
    }
    window.scrollTo?.({ top: 0 });
  }, []);

  useEffect(() => {
    const onPop = () => setPage(pageFromLocation(window.location.pathname, window.location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const item = NAV.find((n) => n.id === page);
    document.title = `${item?.label || 'GuardianPi'} · GuardianPi`;
  }, [page]);

  useEffect(() => {
    try { localStorage.setItem('gp.sidebar', collapsed ? 'collapsed' : 'open'); } catch { /* storage may be unavailable */ }
  }, [collapsed]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const sess = await fetchAuthSession();
        if (!active) return;
        setAuthSession(sess);
        if (!sess.authenticated && (sess.reason === 'SESSION_EXPIRED' || sess.reason === 'LOGGED_OUT')) {
          setAuthNotice({ reason: sess.reason, text: '' });
        }
      } catch {
        if (active) setAuthSession({ authenticated: false, remote_mode: true, setup_required: false });
      } finally {
        if (active) setAuthChecked(true);
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    setUnauthorizedHandler((reason, text) => {
      setAuthSession((prev) => ({ ...(prev || {}), authenticated: false }));
      setAuthNotice({ reason: reason || 'UNAUTHORIZED', text: text || 'Your session ended. Sign in again.' });
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const refresh = useCallback(async (forceLogs = false) => {
    if (blocked) return;
    if (inFlight.current && !forceLogs) return;
    inFlight.current = true;
    try {
      const wantLogs = forceLogs || !logsPausedRef.current;
      const reqs = [fetchStats(), fetchAccidents()];
      if (wantLogs) reqs.push(fetchLogs({ limit: 200 }));
      const [s, a, l] = await Promise.all(reqs);
      setStats(s);
      setAccidents(a);
      if (wantLogs && l) setLogs(l);
      setNowMs(Date.now());
      setBackendOnline(true);
    } catch (err) {
      if (err?.status !== 401) setBackendOnline(false);
    } finally {
      inFlight.current = false;
    }
  }, [blocked]);

  useEffect(() => {
    if (blocked) return undefined;
    let on = true;
    const first = setTimeout(() => on && refresh(true), 0);
    const every = setInterval(() => {
      if (!on) return;
      setNowMs(Date.now());
      refresh(false);
    }, 2000);
    return () => { on = false; clearTimeout(first); clearInterval(every); };
  }, [refresh, blocked]);

  const run = async (fn, failText) => {
    setBusy(true);
    try {
      await fn();
      await refresh(true);
    } catch (err) {
      toast.push(`${failText} ${err.message || ''}`.trim(), 'bad');
    } finally {
      setBusy(false);
    }
  };

  const handlers = {
    cancelAlert: (id) => run(() => cancelAccidentAlert(id), 'Could not cancel the alert.'),
    sendSos: (id) => run(() => sendSosImmediately(id), 'Could not send the emergency alert.'),
    acknowledge: (id, notes = '') => run(() => acknowledgeAccident(id, notes), 'Could not acknowledge the incident.'),
    assist: (id, notes = '') => run(() => assistanceArranged(id, notes), 'Could not record that assistance is arranged.'),
    resolve: (id, notes = '') => run(() => resolveAccident(id, notes), 'Could not resolve the incident.'),
    rotateToken: () => run(async () => {
      await rotateLocationToken();
      toast.push('A new pairing code was created. Pair the phone again.');
    }, 'Could not create a new pairing code.'),
    refresh,
    openImage: (image, list = []) => { setLightbox(image); setLightboxList(list.length ? list : [image]); },
    printReport: (id) => setPrintId(id),
    toast: (text, tone = '') => toast.push(text, tone)
  };

  const openIncident = (id, target = 'blackbox') => {
    if (target === 'emergency') setEmergencyId(id);
    else setBlackBoxId(id);
    navigate(target);
  };

  const onLogout = async () => {
    await logoutOperator();
    setAuthSession((p) => ({ ...(p || {}), authenticated: false, user: null }));
    setAuthNotice({ reason: 'LOGGED_OUT', text: '' });
    setStats(null);
    setAccidents([]);
    setLogs([]);
    setLoginRequested(true);
  };

  const onLoginSuccess = (res) => {
    setAuthSession({
      authenticated: true,
      remote_mode: Boolean(res?.remote_mode ?? authSession?.remote_mode),
      local_auth_required: Boolean(authSession?.local_auth_required),
      setup_required: false,
      user: res?.user || null
    });
    setAuthNotice({ reason: null, text: '' });
    setShowUnauthorized(false);
    setLoginRequested(false);
    if (window.location.pathname === '/login' || window.location.pathname === '/unauthorized') {
      window.history.replaceState({}, '', '/dashboard');
    }
  };

  if (!authChecked) return <div className="center-page muted" role="status">Loading GuardianPi…</div>;

  if (showUnauthorized && !authSession?.authenticated) {
    return (
      <Suspense fallback={<PageLoading />}>
        <UnauthorizedPage
          message={authNotice.text}
          onGoToLogin={() => { setShowUnauthorized(false); setLoginRequested(true); window.history.replaceState({}, '', '/login'); }}
        />
      </Suspense>
    );
  }

  if (requiresLogin && !authSession?.authenticated) {
    return (
      <Suspense fallback={<PageLoading />}>
        <LoginPage
          setupRequired={Boolean(authSession?.setup_required)}
          remoteMode={Boolean(authSession?.remote_mode)}
          noticeReason={authNotice.reason}
          noticeText={authNotice.text}
          onLoginSuccess={onLoginSuccess}
          onSetupCompleted={onLoginSuccess}
        />
      </Suspense>
    );
  }

  const live = evaluateLiveDeviceSnapshot(stats, backendOnline, nowMs);
  const mob = stats?.mobile_location || {};
  const loaded = Boolean(stats);
  const activeCount = accidents.filter((a) => a.status === 'ACTIVE' && !isDemo(a)).length;
  const demoActive = accidents.some((a) => a.status === 'ACTIVE' && isDemo(a));
  const testMode = describeTestMode(stats);

  const hardware = !loaded
    ? { value: 'Checking', tone: 'off', dot: 'off', health: 'off' }
    : !live.backendConnected ? { value: 'Unverified', tone: 'warn', dot: 'warn', health: 'warn' }
      : live.esp32Online ? { value: 'Online', tone: 'ok', dot: 'ok', health: 'ok' }
        : { value: 'Offline', tone: 'bad', dot: 'bad', health: 'bad' };
  const phone = !loaded
    ? { value: 'Checking', health: 'off' }
    : !live.backendConnected ? { value: 'Unverified', health: 'warn' }
      : mob.sharing_active && live.mobIsFresh ? { value: 'Live GPS', health: 'ok' }
        : mob.sharing_active ? { value: 'Stale', health: 'warn' }
          : { value: 'Not sharing', health: 'off' };
  const backend = !loaded && backendOnline
    ? { value: 'Checking', tone: 'off', dot: 'off' }
    : backendOnline ? { value: 'Online', tone: 'ok', dot: 'ok' } : { value: 'Unreachable', tone: 'bad', dot: 'bad' };

  const connectivity = [
    { id: 'backend', label: 'Backend', ...backend, detail: backendOnline ? 'The GuardianPi server is reachable.' : 'The GuardianPi server cannot be reached.' },
    { id: 'hardware', label: 'ESP32-CAM', ...hardware, detail: 'Heartbeat status of the motorcycle unit.' }
  ];
  const healthRows = [
    { id: 'hw', label: 'ESP32-CAM', value: hardware.value, tone: hardware.health },
    { id: 'phone', label: 'Companion', value: phone.value, tone: phone.health },
    { id: 'api', label: 'Backend', value: backend.value, tone: backend.tone === 'ok' ? 'ok' : backend.tone === 'bad' ? 'bad' : 'off' }
  ];

  /**
   * One context object for every workspace page. See docs/ui-architecture.md.
   */
  const ctx = {
    page, stats, accidents, logs, live, loaded, nowMs, backendOnline, isRemote, busy, testMode,
    authUser: authSession?.user || null,
    handlers,
    go: navigate,
    openIncident,
    selection: { emergencyId, setEmergencyId, blackBoxId, setBlackBoxId },
    logsPaused,
    setLogsPaused,
    syncText: syncLabel(stats, backendOnline, nowMs)
  };

  const Page = PAGES[page] || OverviewPage;

  return (
    <div className={`app ${collapsed ? 'collapsed' : ''} ${drawer ? 'drawer-open' : ''}`}>
      <Sidebar
        page={page}
        onNavigate={navigate}
        collapsed={collapsed}
        onToggle={() => setCollapsed((c) => !c)}
        mobileOpen={drawer}
        onCloseMobile={() => setDrawer(false)}
        activeCount={activeCount}
        healthRows={healthRows}
        authUser={authSession?.user || null}
        isRemote={isRemote}
        onDemo={() => setDemoOpen(true)}
        onLogout={onLogout}
      />

      <div className="workspace">
        <AppHeader
          page={page}
          connectivity={connectivity}
          activeCount={activeCount}
          syncText={ctx.syncText}
          onOpenMenu={() => setDrawer(true)}
          onNavigate={navigate}
        />

        {testMode && (
          <div className="test-banner no-print" role="status">
            <Info size={16} aria-hidden="true" />
            <span><b>{testMode.title}.</b> {testMode.text}</span>
          </div>
        )}
        {demoActive && (
          <div className="demo-ribbon no-print" role="status">
            <Info size={16} aria-hidden="true" />
            <span>A demo incident is active. It is labelled as a demo, and no real message or call is sent for it.</span>
          </div>
        )}
        {!backendOnline && (
          <div className="offline-banner no-print" role="alert">
            <Info size={16} aria-hidden="true" style={{ marginTop: 2 }} />
            <span>
              <b>The GuardianPi server cannot be reached.</b>{' '}
              {live.lastSyncClock ? `Showing information cached at ${live.lastSyncClock}.` : 'No cached information is available.'} Hardware and GPS status are not verified until the connection returns.
            </span>
          </div>
        )}

        <main className="content">
          <div key={page} className="page-key">
            <Suspense fallback={<div className="stack" aria-busy="true"><div className="skeleton" style={{ height: 36, width: 260 }} /><div className="skeleton" style={{ height: 120 }} /><div className="skeleton" style={{ height: 280 }} /></div>}>
              <Page ctx={ctx} />
            </Suspense>
          </div>
        </main>
      </div>

      <EmergencyAlertModal
        alertAccident={stats?.pending_alert || null}
        serverReceivedAtMs={stats?._receivedAtMs}
        onCancelAlert={handlers.cancelAlert}
        onSendSos={handlers.sendSos}
        busy={busy}
      />

      {lightbox && (
        <ImageLightbox image={lightbox} imagesList={lightboxList} onClose={() => setLightbox(null)} onNavigate={setLightbox} />
      )}

      <SimulationModal isOpen={demoOpen} onClose={() => setDemoOpen(false)} onSimulationSuccess={() => refresh(true)} />
      {printId != null && (
        <Suspense fallback={null}>
          <PrintHost accidentId={printId} onDone={() => setPrintId(null)} />
        </Suspense>
      )}
    </div>
  );
}
