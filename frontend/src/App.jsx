import React, { useState, useEffect, useRef, useCallback } from 'react';
import Sidebar from './components/Sidebar';
import TopHeader from './components/TopHeader';
import EmergencyAlertModal from './components/EmergencyAlertModal';
import SimulationModal from './components/SimulationModal';
import ImageLightbox from './components/ImageLightbox';
import { evaluateLiveDeviceSnapshot } from './utils/formatters';
import OverviewPage from './pages/OverviewPage';
import EmergencyResponsePage from './pages/EmergencyResponsePage';
import BlackBoxPage from './pages/BlackBoxPage';
import HistoryPage from './pages/HistoryPage';
import DeviceMonitoringPage from './pages/DeviceMonitoringPage';
import LogsPage from './pages/LogsPage';
import AboutPage from './pages/AboutPage';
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
import { WifiOff } from 'lucide-react';

const PAGE_META = {
  overview: {
    title: 'Operations Overview',
    subtitle: 'Real-time summary, active emergency spotlight, and system telemetry'
  },
  emergency: {
    title: 'Emergency Response',
    subtitle: 'Active incident triage, Twilio SOS verification, and nearby hospitals'
  },
  blackbox: {
    title: 'Digital Black Box',
    subtitle: '5-frame visual evidence repository, impact telemetry, and printable reports'
  },
  history: {
    title: 'Incident History',
    subtitle: 'Searchable archive of hardware, legacy, and simulated incidents'
  },
  monitoring: {
    title: 'Device Monitoring',
    subtitle: 'ESP32-CAM heartbeat, sensor availability, and backend connectivity'
  },
  logs: {
    title: 'System Logs',
    subtitle: 'Chronological audit trail with masked personal identifiers'
  },
  about: {
    title: 'About GuardianPi 2.0',
    subtitle: 'IIT Madras Road Safety Hackathon 2027 — Theme 03 Architecture & Prototype Scope'
  }
};

function getInitialPageFromPath(pathname) {
  if (pathname === '/emergency') return 'emergency';
  if (pathname === '/blackbox') return 'blackbox';
  if (pathname === '/history') return 'history';
  if (pathname === '/monitoring') return 'monitoring';
  if (pathname === '/logs') return 'logs';
  if (pathname === '/about') return 'about';
  return 'overview';
}

export default function App() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  const isLocationCompanionRoute = pathname === '/location-companion';
  const sharedIncidentMatch = pathname.match(/^\/i\/([^/]+)\/?$/);

  if (sharedIncidentMatch) {
    return <SharedIncidentPage token={sharedIncidentMatch[1]} />;
  }

  if (isLocationCompanionRoute) {
    return <LocationCompanionPage />;
  }

  return <CommandCentreApp initialPath={pathname} />;
}

function CommandCentreApp({ initialPath = '/' }) {
  const [activePage, setActivePage] = useState(() => getInitialPageFromPath(initialPath));
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [authChecked, setAuthChecked] = useState(false);
  const [authSession, setAuthSession] = useState(null);
  const [authNotice, setAuthNotice] = useState({ reason: null, text: '' });
  const [showUnauthorizedPage, setShowUnauthorizedPage] = useState(initialPath === '/unauthorized');
  const [loginRouteRequested, setLoginRouteRequested] = useState(initialPath === '/login');

  const [emergencySelectedId, setEmergencySelectedId] = useState(null);
  const [blackBoxSelectedId, setBlackBoxSelectedId] = useState(null);

  const [stats, setStats] = useState(null);
  const [accidents, setAccidents] = useState([]);
  const [logs, setLogs] = useState([]);
  const [logsPaused, setLogsPaused] = useState(false);
  const [backendOnline, setBackendOnline] = useState(true);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  const [actionBusy, setActionBusy] = useState(false);

  const [lightboxImage, setLightboxImage] = useState(null);
  const [lightboxList, setLightboxList] = useState([]);
  const [isSimModalOpen, setIsSimModalOpen] = useState(false);

  const pollingInFlightRef = useRef(false);
  const logsPausedRef = useRef(logsPaused);

  useEffect(() => {
    logsPausedRef.current = logsPaused;
  }, [logsPaused]);

  const requiresLogin = Boolean(
    authChecked &&
      (authSession?.remote_mode || authSession?.local_auth_required || loginRouteRequested)
  );
  const isBlockedUnauthenticated = Boolean(
    !authChecked || (requiresLogin && !authSession?.authenticated)
  );
  const isRemoteScope = Boolean(authSession?.remote_mode || stats?.access_scope === 'remote');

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
        if (!active) return;
        setAuthSession({ authenticated: false, remote_mode: true, setup_required: false });
      } finally {
        if (active) setAuthChecked(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setUnauthorizedHandler((reason, errText) => {
      setAuthSession((prev) => ({ ...(prev || {}), authenticated: false }));
      setAuthNotice({ reason: reason || 'UNAUTHORIZED', text: errText || 'Session expired or unauthorized. Please sign in again.' });
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const refreshData = useCallback(async (forceLogs = false) => {
    if (isBlockedUnauthenticated) return;
    if (pollingInFlightRef.current && !forceLogs) return;
    pollingInFlightRef.current = true;
    try {
      const shouldFetchLogs = forceLogs || !logsPausedRef.current;
      const requests = [fetchStats(), fetchAccidents()];
      if (shouldFetchLogs) {
        requests.push(fetchLogs({ limit: 150 }));
      }
      const [statsData, accidentsData, logsData] = await Promise.all(requests);
      setStats(statsData);
      setAccidents(accidentsData);
      if (shouldFetchLogs && logsData) {
        setLogs(logsData);
      }
      setNowTickMs(Date.now());
      setBackendOnline(true);
    } catch (err) {
      if (err?.status !== 401) {
        setBackendOnline(false);
      }
    } finally {
      pollingInFlightRef.current = false;
    }
  }, [isBlockedUnauthenticated]);

  useEffect(() => {
    if (isBlockedUnauthenticated) return () => {};
    let active = true;
    const t = setTimeout(() => {
      if (active) refreshData(true);
    }, 0);
    const interval = setInterval(() => {
      if (active) {
        setNowTickMs(Date.now());
        refreshData(false);
      }
    }, 2000);
    return () => {
      active = false;
      clearTimeout(t);
      clearInterval(interval);
    };
  }, [refreshData, isBlockedUnauthenticated]);

  const runAction = async (fn, errorLabel) => {
    setActionBusy(true);
    try {
      await fn();
      await refreshData(true);
    } catch (err) {
      alert(`${errorLabel}: ${err.message}`);
    } finally {
      setActionBusy(false);
    }
  };

  const handleCancelAlert = (id) =>
    runAction(() => cancelAccidentAlert(id), 'Could not cancel alert');

  const handleSendSos = (id) =>
    runAction(() => sendSosImmediately(id), 'Could not dispatch immediate SOS');

  const handleAcknowledge = (id, notes = '') =>
    runAction(() => acknowledgeAccident(id, notes), 'Could not acknowledge incident');

  const handleAssistanceArranged = (id, notes = '') =>
    runAction(() => assistanceArranged(id, notes), 'Could not record assistance arranged');

  const handleResolveAccident = (id, notes = '') =>
    runAction(() => resolveAccident(id, notes), 'Could not mark incident resolved');

  const handleRotatePairingToken = () =>
    runAction(() => rotateLocationToken(), 'Could not rotate mobile pairing token');

  const openBlackBoxForIncident = (id) => {
    setBlackBoxSelectedId(id);
    setActivePage('blackbox');
  };

  const openEmergencyForIncident = (id) => {
    if (id) setEmergencySelectedId(id);
    setActivePage('emergency');
  };

  const handleImageClick = (image, list = []) => {
    setLightboxImage(image);
    setLightboxList(list.length > 0 ? list : [image]);
  };

  const handleLogout = async () => {
    await logoutOperator();
    setAuthSession((prev) => ({ ...(prev || {}), authenticated: false, user: null }));
    setAuthNotice({ reason: 'LOGGED_OUT', text: '' });
    setStats(null);
    setAccidents([]);
    setLogs([]);
    setLoginRouteRequested(true);
  };

  const handleLoginSuccess = (loginRes) => {
    setAuthSession({
      authenticated: true,
      remote_mode: Boolean(loginRes?.remote_mode ?? authSession?.remote_mode),
      local_auth_required: Boolean(authSession?.local_auth_required),
      setup_required: false,
      user: loginRes?.user || null
    });
    setAuthNotice({ reason: null, text: '' });
    setShowUnauthorizedPage(false);
    setLoginRouteRequested(false);
    if (typeof window !== 'undefined' && (window.location.pathname === '/login' || window.location.pathname === '/unauthorized')) {
      window.history.replaceState({}, '', '/dashboard');
    }
  };

  if (!authChecked) {
    return (
      <div
        style={{
          minHeight: '100vh',
          background: 'var(--bg-main)',
          color: 'var(--text-secondary)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '0.9rem'
        }}
      >
        Verifying GuardianPi session...
      </div>
    );
  }

  if (showUnauthorizedPage && !authSession?.authenticated) {
    return (
      <UnauthorizedPage
        message={authNotice.text}
        onGoToLogin={() => {
          setShowUnauthorizedPage(false);
          setLoginRouteRequested(true);
          if (typeof window !== 'undefined') {
            window.history.replaceState({}, '', '/login');
          }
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
        onLoginSuccess={handleLoginSuccess}
        onSetupCompleted={handleLoginSuccess}
      />
    );
  }

  const activeEmergencyCount = accidents.filter((a) => a.status === 'ACTIVE').length;
  const pendingCountdownCount = accidents.filter(
    (a) => a.status === 'ACTIVE' && a.sms_status === 'PENDING'
  ).length;
  const liveState = evaluateLiveDeviceSnapshot(stats, backendOnline, nowTickMs);
  const esp32Online = liveState.esp32Online;
  const pendingAlert = stats?.pending_alert || null;
  const pageInfo = PAGE_META[activePage] || PAGE_META.overview;

  return (
    <div className="command-shell">
      <Sidebar
        activePage={activePage}
        onSelectPage={setActivePage}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        activeEmergencyCount={activeEmergencyCount}
      />

      <div className="workspace">
        <TopHeader
          pageTitle={pageInfo.title}
          pageSubtitle={pageInfo.subtitle}
          backendOnline={backendOnline}
          esp32Online={esp32Online}
          activeEmergencyCount={activeEmergencyCount}
          pendingCountdownCount={pendingCountdownCount}
          isRemoteScope={isRemoteScope}
          authUser={authSession?.user || null}
          onLogout={handleLogout}
          onOpenEmergency={() => setActivePage('emergency')}
          onOpenSimulate={() => setIsSimModalOpen(true)}
          onOpenMobileMenu={() => setMobileNavOpen(true)}
        />

        {!backendOnline && (
          <div className="notice-banner danger" style={{ borderRadius: 0, borderLeft: 0, borderRight: 0 }}>
            <WifiOff size={16} />
            <span>
              {isRemoteScope
                ? 'GuardianPi gateway or local backend is currently unreachable.'
                : 'Flask backend API is currently unreachable. Verify python server.py is running on port 5000.'}{' '}
              {liveState.lastSyncClock
                ? `Showing cached records from ${liveState.lastSyncClock} (${liveState.cacheAgeSeconds}s ago); live ESP32/GPS status is unverified until connection resumes.`
                : 'Live ESP32/GPS status is unverified until connection resumes.'}
            </span>
          </div>
        )}

        {Boolean(stats?.hardware_evidence_test_mode) && (
          <div className="notice-banner warning" style={{ borderRadius: 0, borderLeft: 0, borderRight: 0 }}>
            <span>
              <strong>HARDWARE EVIDENCE TEST MODE ACTIVE:</strong> Physical ESP32 triggers capture images, record GPS snapshots, and run the 15-second cancellation window while <strong>Twilio SMS and automatic SIM calling are suppressed</strong>. Do not leave active for road use.
            </span>
          </div>
        )}

        <main key={activePage} className="page-container">
          {activePage === 'overview' && (
            <OverviewPage
              stats={stats}
              accidents={accidents}
              backendOnline={backendOnline}
              nowMs={nowTickMs}
              onOpenBlackBox={openBlackBoxForIncident}
              onOpenEmergency={openEmergencyForIncident}
              onAcknowledge={handleAcknowledge}
              busy={actionBusy}
            />
          )}

          {activePage === 'emergency' && (
            <EmergencyResponsePage
              accidents={accidents}
              selectedId={emergencySelectedId}
              onSelectId={setEmergencySelectedId}
              onCancelAlert={handleCancelAlert}
              onSendSos={handleSendSos}
              onAcknowledge={handleAcknowledge}
              onAssistanceArranged={handleAssistanceArranged}
              onResolveAccident={handleResolveAccident}
              isRemoteScope={isRemoteScope}
              busy={actionBusy}
            />
          )}

          {activePage === 'blackbox' && (
            <BlackBoxPage
              accidents={accidents}
              selectedId={blackBoxSelectedId}
              onSelectId={setBlackBoxSelectedId}
              onImageClick={handleImageClick}
              isRemoteScope={isRemoteScope}
            />
          )}

          {activePage === 'history' && (
            <HistoryPage
              accidents={accidents}
              onSelectIncident={openBlackBoxForIncident}
            />
          )}

          {activePage === 'monitoring' && (
            <DeviceMonitoringPage
              stats={stats}
              backendOnline={backendOnline}
              nowMs={nowTickMs}
              onRotatePairingToken={handleRotatePairingToken}
              isRemoteScope={isRemoteScope}
              busy={actionBusy}
            />
          )}

          {activePage === 'logs' && (
            <LogsPage
              logs={logs}
              accidents={accidents}
              autoRefreshPaused={logsPaused}
              onTogglePause={() => setLogsPaused((p) => !p)}
              onManualRefresh={() => refreshData(true)}
            />
          )}

          {activePage === 'about' && (
            <AboutPage accidents={accidents} />
          )}
        </main>
      </div>

      {/* Global Backend-Controlled 15s Cancellation Countdown Popup */}
      <EmergencyAlertModal
        alertAccident={pendingAlert}
        serverReceivedAtMs={stats?._receivedAtMs}
        onCancelAlert={handleCancelAlert}
        onSendSos={handleSendSos}
        busy={actionBusy}
      />

      {/* Full-Screen Evidence Image Lightbox */}
      {lightboxImage && (
        <ImageLightbox
          image={lightboxImage}
          imagesList={lightboxList}
          onClose={() => setLightboxImage(null)}
          onNavigate={(nextImg) => setLightboxImage(nextImg)}
        />
      )}

      {/* Safe Simulation Modal */}
      <SimulationModal
        isOpen={isSimModalOpen}
        onClose={() => setIsSimModalOpen(false)}
        onSimulationSuccess={() => refreshData(true)}
      />
    </div>
  );
}
