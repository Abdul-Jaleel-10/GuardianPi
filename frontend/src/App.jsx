import React, { useState, useEffect, useRef, useCallback } from 'react';
import TopBar from './components/TopBar';
import { NAV } from './components/nav';
import EmergencyAlertModal from './components/EmergencyAlertModal';
import SimulationModal from './components/SimulationModal';
import ImageLightbox from './components/ImageLightbox';
import AboutDialog from './components/AboutDialog';
import { Banner } from './components/ui';
import { ToastProvider } from './components/Toasts';
import { useToast } from './components/useToast';
import { evaluateLiveDeviceSnapshot } from './utils/formatters';
import { isDemo } from './utils/labels';
import LivePage from './pages/LivePage';
import IncidentsPage from './pages/IncidentsPage';
import SetupPage from './pages/SetupPage';
import ActivityPage from './pages/ActivityPage';
import LocationCompanionPage from './pages/LocationCompanionPage';
import SharedIncidentPage from './pages/SharedIncidentPage';
import LoginPage from './pages/LoginPage';
import UnauthorizedPage from './pages/UnauthorizedPage';
import {
  fetchStats,
  fetchAccidents,
  fetchLogs,
  fetchAuthSession,
  logoutOperator,
  setUnauthorizedHandler,
  cancelAccidentAlert,
  sendSosImmediately,
  acknowledgeAccident,
  assistanceArranged,
  resolveAccident,
  rotateLocationToken
} from './services/api';

const TITLES = { live: 'Live', incidents: 'Incidents', setup: 'Setup', activity: 'Activity' };

// The remote gateway only serves a fixed list of page paths, so Activity lives on
// /dashboard?view=activity instead of its own path.
function pageFromPath(pathname, search = '') {
  if (pathname === '/history' || pathname === '/blackbox') return 'incidents';
  if (pathname === '/monitoring') return 'setup';
  if (pathname === '/logs') return 'activity';
  if (new URLSearchParams(search).get('view') === 'activity') return 'activity';
  return 'live';
}

function computeHealth(live, stats, backendOnline) {
  const mob = stats?.mobile_location || {};
  if (!stats && backendOnline) {
    return { tone: '', text: 'Checking…', detail: 'Checking the connection.' };
  }
  if (!backendOnline) {
    return { tone: 'bad', text: 'Server unreachable', detail: 'Cannot reach the GuardianPi server. Status below may be out of date.' };
  }
  if (!live.esp32Online) {
    return { tone: 'warn', text: 'Bike unit offline', detail: 'The bike unit has not been heard from recently. Open Setup for details.' };
  }
  if (!(mob.sharing_active && live.mobIsFresh)) {
    return { tone: 'warn', text: 'Phone location off', detail: "The rider's phone is not sharing its location. A crash would use the last known position." };
  }
  return { tone: '', text: 'All systems working', detail: 'The bike unit, the rider\'s phone and the server are all connected.' };
}

export default function App() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  const sharedIncidentMatch = pathname.match(/^\/i\/([^/]+)\/?$/);

  if (sharedIncidentMatch) return <SharedIncidentPage token={sharedIncidentMatch[1]} />;
  if (pathname === '/location-companion') return <LocationCompanionPage />;

  return (
    <ToastProvider>
      <CommandCentreApp initialPath={pathname} initialSearch={typeof window !== 'undefined' ? window.location.search : ''} />
    </ToastProvider>
  );
}

function CommandCentreApp({ initialPath = '/', initialSearch = '' }) {
  const toast = useToast();
  const [page, setPage] = useState(() => pageFromPath(initialPath, initialSearch));
  const [aboutOpen, setAboutOpen] = useState(initialPath === '/about');

  const [authChecked, setAuthChecked] = useState(false);
  const [authSession, setAuthSession] = useState(null);
  const [authNotice, setAuthNotice] = useState({ reason: null, text: '' });
  const [showUnauthorized, setShowUnauthorized] = useState(initialPath === '/unauthorized');
  const [loginRequested, setLoginRequested] = useState(initialPath === '/login');

  const [liveSelectedId, setLiveSelectedId] = useState(null);
  const [incidentSelectedId, setIncidentSelectedId] = useState(null);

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

  const inFlight = useRef(false);
  const logsPausedRef = useRef(logsPaused);
  useEffect(() => { logsPausedRef.current = logsPaused; }, [logsPaused]);

  const requiresLogin = Boolean(authChecked && (authSession?.remote_mode || authSession?.local_auth_required || loginRequested));
  const blocked = Boolean(!authChecked || (requiresLogin && !authSession?.authenticated));
  const isRemote = Boolean(authSession?.remote_mode || stats?.access_scope === 'remote');

  const navigate = useCallback((id) => {
    const item = NAV.find((n) => n.id === id) || NAV[0];
    setPage(item.id);
    if (typeof window !== 'undefined' && `${window.location.pathname}${window.location.search}` !== item.path) {
      window.history.pushState({}, '', item.path);
    }
    window.scrollTo?.({ top: 0 });
  }, []);

  useEffect(() => {
    const onPop = () => setPage(pageFromPath(window.location.pathname, window.location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    document.title = `${TITLES[page] || 'GuardianPi'} · GuardianPi`;
  }, [page]);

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
      if (wantLogs) reqs.push(fetchLogs({ limit: 150 }));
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

  const onCancelAlert = (id) => run(() => cancelAccidentAlert(id), 'Could not cancel the alert.');
  const onSendSos = (id) => run(() => sendSosImmediately(id), 'Could not send help.');
  const onAcknowledge = (id, notes = '') => run(() => acknowledgeAccident(id, notes), 'Could not mark this as seen.');
  const onAssist = (id, notes = '') => run(() => assistanceArranged(id, notes), 'Could not record that help is arranged.');
  const onResolve = (id, notes = '') => run(() => resolveAccident(id, notes), 'Could not mark this as resolved.');
  const onRotateToken = () => run(async () => {
    await rotateLocationToken();
    toast.push('New pairing code created. Pair the phone again.');
  }, 'Could not create a new pairing code.');

  const openIncident = (id) => {
    setIncidentSelectedId(id);
    navigate('incidents');
  };

  const openImage = (image, list = []) => {
    setLightbox(image);
    setLightboxList(list.length ? list : [image]);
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

  if (!authChecked) {
    return <div className="center-page muted" role="status">Loading GuardianPi…</div>;
  }

  if (showUnauthorized && !authSession?.authenticated) {
    return (
      <UnauthorizedPage
        message={authNotice.text}
        onGoToLogin={() => {
          setShowUnauthorized(false);
          setLoginRequested(true);
          window.history.replaceState({}, '', '/login');
        }}
      />
    );
  }

  if (requiresLogin && !authSession?.authenticated) {
    return (
      <LoginPage
        setupRequired={Boolean(authSession?.setup_required)}
        remoteMode={Boolean(authSession?.remote_mode)}
        noticeReason={authNotice.reason}
        noticeText={authNotice.text}
        onLoginSuccess={onLoginSuccess}
        onSetupCompleted={onLoginSuccess}
      />
    );
  }

  const live = evaluateLiveDeviceSnapshot(stats, backendOnline, nowMs);
  const health = computeHealth(live, stats, backendOnline);
  const activeCount = accidents.filter((a) => a.status === 'ACTIVE' && !isDemo(a)).length;
  const demoActive = accidents.some((a) => a.status === 'ACTIVE' && isDemo(a));
  const pendingAlert = stats?.pending_alert || null;

  const caseHandlers = { busy, onAcknowledge, onAssist, onResolve, onCancelAlert, onSendSos, onImageClick: openImage };

  return (
    <div className="app">
      <TopBar
        page={page}
        onNavigate={navigate}
        health={health}
        activeCount={activeCount}
        authUser={authSession?.user || null}
        isRemote={isRemote}
        onDemo={() => setDemoOpen(true)}
        onAbout={() => setAboutOpen(true)}
        onLogout={onLogout}
      />

      {demoActive && (
        <div className="ribbon no-print" role="status">You are looking at a demo incident. No real messages or calls are sent.</div>
      )}

      {!backendOnline && (
        <Banner tone="bad" className="banner-wide no-print">
          Cannot reach the GuardianPi server. Make sure it is running on the computer.
          {live.lastSyncClock ? ` Showing what was received at ${live.lastSyncClock}.` : ''} Live status is not verified until it reconnects.
        </Banner>
      )}

      {Boolean(stats?.hardware_evidence_test_mode) && (
        <Banner tone="warn" className="banner-wide no-print">
          Test mode is on. Crashes save photos and location, but no text messages or calls are sent. Turn it off before real rides.
        </Banner>
      )}

      <main className="page">
        {page === 'live' && (
          <LivePage
            stats={stats}
            live={live}
            accidents={accidents}
            nowMs={nowMs}
            selectedId={liveSelectedId}
            onSelectId={setLiveSelectedId}
            isRemote={isRemote}
            onOpenIncident={openIncident}
            {...caseHandlers}
          />
        )}
        {page === 'incidents' && (
          <IncidentsPage
            accidents={accidents}
            nowMs={nowMs}
            selectedId={incidentSelectedId}
            onSelectId={setIncidentSelectedId}
            isRemote={isRemote}
            {...caseHandlers}
          />
        )}
        {page === 'setup' && (
          <SetupPage
            stats={stats}
            backendOnline={backendOnline}
            nowMs={nowMs}
            isRemote={isRemote}
            busy={busy}
            onRotatePairingToken={onRotateToken}
          />
        )}
        {page === 'activity' && (
          <ActivityPage
            logs={logs}
            accidents={accidents}
            paused={logsPaused}
            onTogglePause={() => setLogsPaused((p) => !p)}
            onRefresh={() => refresh(true)}
            onOpenIncident={openIncident}
          />
        )}
      </main>

      <EmergencyAlertModal
        alertAccident={pendingAlert}
        serverReceivedAtMs={stats?._receivedAtMs}
        onCancelAlert={onCancelAlert}
        onSendSos={onSendSos}
        busy={busy}
      />

      {lightbox && (
        <ImageLightbox
          image={lightbox}
          imagesList={lightboxList}
          onClose={() => setLightbox(null)}
          onNavigate={setLightbox}
        />
      )}

      <SimulationModal isOpen={demoOpen} onClose={() => setDemoOpen(false)} onSimulationSuccess={() => refresh(true)} />
      {aboutOpen && <AboutDialog onClose={() => setAboutOpen(false)} />}
    </div>
  );
}
