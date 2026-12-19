// Live topology model. Every state below is derived from data the dashboard really receives.
// Nothing is simulated: where the backend does not expose a fact, the node says so.
import { ageText, clockFromMs } from '../devices/format';
import { messageState } from '../../utils/labels';

/**
 * State vocabulary. `color` is for the graphite instrument surface (SVG art), `tone` is the
 * matching Pill tone for light surfaces. Status is never carried by colour alone: every state
 * also has its own glyph and its own words.
 */
export const STATE_META = {
  online: { label: 'Online', tone: 'ok', color: '#4fd1a0', ink: '#087f5b', glyph: 'check', meaning: 'Verified live right now' },
  stale: { label: 'Stale', tone: 'warn', color: '#f2b84b', ink: '#b7791f', glyph: 'clock', meaning: 'Cached or out of date, cannot be confirmed' },
  offline: { label: 'Offline', tone: 'bad', color: '#ff8a80', ink: '#c62828', glyph: 'cross', meaning: 'Checked and not responding' },
  unverified: { label: 'Unverified', tone: '', color: '#9eabbf', ink: '#66738a', glyph: 'question', meaning: 'Not checked, or not exposed to the dashboard' },
  not_configured: { label: 'Not configured', tone: '', color: '#8593a8', ink: '#66738a', glyph: 'dash', meaning: 'No setting saved for this' },
  derived: { label: 'Via backend', tone: 'info', color: '#8db4f5', ink: '#2455d6', glyph: 'dot', meaning: 'Inferred from another check, not tested on its own' }
};

export const STATE_ORDER = ['online', 'stale', 'offline', 'unverified', 'not_configured', 'derived'];

const RANK = { offline: 5, not_configured: 4, unverified: 3, stale: 2, derived: 1, online: 0 };

/** The weakest state of the two ends decides how a connection is drawn. */
function linkState(a, b) {
  return RANK[a] >= RANK[b] ? a : b;
}

const trim = (s, n = 30) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * @param verify  result of "Verify public URL" run on this page: { configured, public_base_url, reachable, status_code, error, at }
 */
export function buildTopology({ stats, live, backendOnline, isRemote, verify, accidents = [] }) {
  const dev = stats?.device_status || {};
  const mob = stats?.mobile_location || {};
  const hasStats = Boolean(stats);
  const connected = Boolean(live?.backendConnected);
  const backendUnreachable = !backendOnline;
  const threshold = live?.threshold ?? dev.offline_threshold_seconds ?? 25;
  const maxAge = live?.maxAgeSeconds ?? mob.max_age_seconds ?? 30;

  // ---- ESP32-CAM: heartbeat only ----------------------------------------------------------
  const hbAge = ageText(live?.secondsSince);
  let esp32;
  if (!hasStats) {
    esp32 = { state: 'unverified', detail: 'No data yet', live: false };
  } else if (!connected) {
    esp32 = dev.last_communication
      ? { state: 'stale', detail: `Cached${hbAge ? ` · seen ${hbAge} ago` : ''}`, live: false }
      : { state: 'unverified', detail: 'Backend unreachable', live: false };
  } else if (live.esp32Online) {
    esp32 = { state: 'online', detail: `Heartbeat ${hbAge ?? 'now'} ago`, live: true };
  } else if (dev.last_communication) {
    esp32 = { state: 'offline', detail: `No heartbeat ${hbAge ? `for ${hbAge}` : ''}`.trim(), live: false };
  } else {
    esp32 = { state: 'offline', detail: 'No heartbeat yet', live: false };
  }
  esp32.basis = `Age of the last heartbeat reported by the backend, against its ${threshold} s offline threshold.${!connected && hasStats ? ' The backend is unreachable, so the age keeps counting from the last cached reading.' : ''}`;

  // ---- MPU6050: capability flag from the last heartbeat -------------------------------------
  let mpu;
  const mpuFlag = dev.mpu_available;
  if (!hasStats || mpuFlag == null) {
    mpu = { state: 'unverified', detail: hasStats ? 'Not reported' : 'No data yet', live: false };
  } else if (esp32.state === 'online') {
    mpu = mpuFlag
      ? { state: 'online', detail: 'Reported working', live: false }
      : { state: 'offline', detail: 'Reported not working', live: false };
  } else {
    mpu = { state: 'stale', detail: `Last reported ${mpuFlag ? 'working' : 'not working'}`, live: false };
  }
  mpu.basis = 'The mpu_available flag in the last ESP32 heartbeat. It is only current while the ESP32 itself is online; otherwise it is shown as the last reported value.';

  // ---- Android companion: GPS freshness ------------------------------------------------------
  const gpsAge = ageText(live?.mobAgeSeconds);
  let phone;
  if (!hasStats) {
    phone = { state: 'unverified', detail: 'No data yet', live: false };
  } else if (!connected) {
    phone = mob.received_at
      ? { state: 'stale', detail: `Cached${gpsAge ? ` · GPS ${gpsAge} old` : ''}`, live: false }
      : { state: 'unverified', detail: 'Backend unreachable', live: false };
  } else if (!mob.received_at) {
    phone = { state: 'unverified', detail: 'No GPS received yet', live: false };
  } else if (mob.sharing_active && live.mobIsFresh) {
    phone = { state: 'online', detail: `GPS fix ${gpsAge ?? 'now'} old`, live: true };
  } else if (mob.sharing_active) {
    phone = { state: 'stale', detail: `Last GPS ${gpsAge ?? '?'} ago`, live: false };
  } else {
    phone = { state: 'offline', detail: 'Sharing stopped', live: false };
  }
  phone.basis = `Age of the last GPS fix the phone sent, against the ${maxAge} s freshness limit, and whether the rider is sharing.`;

  // ---- Backend: this browser's last request -------------------------------------------------
  let backend;
  if (connected) backend = { state: 'online', detail: 'Responding', live: true };
  else if (backendUnreachable) backend = { state: 'offline', detail: 'Not reachable', live: false };
  else backend = { state: 'unverified', detail: 'Waiting for data', live: false };
  backend.basis = 'Whether this browser\'s most recent request to the backend succeeded.';

  // ---- SQLite: never claimed on its own -----------------------------------------------------
  const sqlite = connected
    ? { state: 'derived', detail: 'Via backend', live: false }
    : { state: 'unverified', detail: 'Backend unreachable', live: false };
  sqlite.basis = 'Not checked on its own. The database is only read through the backend, so it is shown as "via backend".';

  // ---- Public gateway and tunnel ------------------------------------------------------------
  const publicConfigured = isRemote ? null : (mob.public_base_url_configured ?? null);
  const currentUrl = isRemote ? undefined : mob.public_base_url;
  const verifyIsCurrent = Boolean(verify) && connected && (currentUrl === undefined || (verify.public_base_url || '') === (currentUrl || ''));
  const verifyClock = verify ? clockFromMs(verify.at) : null;

  let tunnel;
  let gateway;
  if (isRemote) {
    const ok = connected;
    tunnel = ok
      ? { state: 'online', detail: 'Serving this session', live: true }
      : { state: 'unverified', detail: 'Backend unreachable', live: false };
    gateway = ok
      ? { state: 'online', detail: 'Serving this session', live: true }
      : { state: 'unverified', detail: 'Backend unreachable', live: false };
    tunnel.basis = 'You are viewing this page through the tunnel, and the last request succeeded.';
    gateway.basis = 'You are viewing this page through the restricted gateway, and the last request succeeded.';
  } else if (verify && !connected) {
    tunnel = verify.reachable
      ? { state: 'stale', detail: `Checked ${verifyClock}, not current`, live: false }
      : { state: 'unverified', detail: 'Backend unreachable', live: false };
    gateway = { ...tunnel };
  } else if (verifyIsCurrent && verify.configured === false) {
    tunnel = { state: 'not_configured', detail: 'No public URL saved', live: false };
    gateway = { state: 'unverified', detail: 'Not verified', live: false };
  } else if (verifyIsCurrent && verify.reachable) {
    tunnel = { state: 'online', detail: `Reached at ${verifyClock}`, live: false };
    gateway = { state: 'online', detail: `Health OK at ${verifyClock}`, live: false };
  } else if (verifyIsCurrent && verify.configured) {
    tunnel = { state: 'offline', detail: `Probe failed at ${verifyClock}`, live: false };
    gateway = { state: 'unverified', detail: 'Probe failed, cause unknown', live: false };
  } else if (publicConfigured === false) {
    tunnel = { state: 'not_configured', detail: 'No public URL saved', live: false };
    gateway = { state: 'unverified', detail: 'Not verified', live: false };
  } else {
    tunnel = { state: 'unverified', detail: publicConfigured ? 'Saved, not verified' : 'Not verified', live: false };
    gateway = { state: 'unverified', detail: 'Not verified', live: false };
  }
  if (!isRemote) {
    tunnel.basis = 'Only known when you run "Verify public URL" on this page. The check asks the public address for the gateway health endpoint from the GuardianPi computer.';
    gateway.basis = 'Only known when you run "Verify public URL". A successful check means the gateway answered "restricted" through the tunnel. A failed check cannot say whether the tunnel or the gateway is at fault.';
  }

  // ---- Twilio SMS: configuration is not exposed ---------------------------------------------
  const lastSms = accidents.find((a) => !a.is_simulated && ['SENT', 'SUBMITTED', 'DELIVERED', 'FAILED'].includes(a.sms_status));
  const smsSuppressed = !isRemote && Boolean(stats?.sms_test_suppressed);
  const twilio = {
    state: 'unverified',
    detail: smsSuppressed ? 'Test mode: SMS suppressed' : 'Configuration not shown',
    live: false,
    basis: `The dashboard API does not report Twilio credentials, balance or account status. ${lastSms ? `The last recorded real message outcome was "${messageState(lastSms).label}".` : 'No real message outcome is recorded yet.'}`
  };

  // ---- Destinations -------------------------------------------------------------------------
  const gatewayVerified = !isRemote && verifyIsCurrent && verify.reachable && publicConfigured !== false;
  let dashboard;
  let viewer;
  if (isRemote) {
    dashboard = connected
      ? { state: 'online', detail: 'You are viewing it', live: true }
      : { state: 'unverified', detail: 'Backend unreachable', live: false };
    viewer = { state: 'unverified', detail: 'Not verified here', live: false };
  } else if (gatewayVerified) {
    dashboard = { state: 'derived', detail: 'Available via the gateway', live: false };
    viewer = { state: 'derived', detail: 'Available via the gateway', live: false };
  } else if (publicConfigured === false) {
    dashboard = { state: 'not_configured', detail: 'No public URL saved', live: false };
    viewer = { state: 'not_configured', detail: 'No public URL saved', live: false };
  } else {
    dashboard = { state: 'unverified', detail: 'Not verified', live: false };
    viewer = { state: 'unverified', detail: 'Not verified', live: false };
  }
  dashboard.basis = isRemote
    ? 'This page is the remote rider dashboard, and it is being served right now.'
    : 'A destination, reached through the tunnel and gateway. Shown as available only when a public URL is saved and its health check passed. The dashboard route itself is not requested.';
  viewer.basis = isRemote
    ? 'The incident viewer lives on the same gateway but is not requested from the remote view.'
    : 'The page that opens from the link in the emergency text message, served by the gateway. Shown as available only when a public URL is saved and its health check passed. A real incident link is not requested.';

  // The motorcycle unit follows the ESP32 heartbeat; it has no status of its own.
  const bike = {
    state: esp32.state,
    detail: esp32.state === 'online' ? 'Unit reporting' : esp32.detail,
    live: false,
    basis: 'The motorcycle unit is the ESP32-CAM and MPU6050 together. It follows the ESP32 heartbeat.'
  };

  const nodes = {
    bike: { id: 'bike', name: 'Motorcycle unit', role: 'ESP32-CAM + MPU6050', ...bike },
    esp32: { id: 'esp32', name: 'ESP32-CAM', role: 'Camera and controller', ...esp32 },
    mpu: { id: 'mpu', name: 'MPU6050', role: 'Motion sensor', ...mpu },
    phone: { id: 'phone', name: 'Android companion', role: "Rider's phone", ...phone },
    backend: { id: 'backend', name: 'GuardianPi backend', short: 'Flask backend', role: 'Flask API', ...backend },
    sqlite: { id: 'sqlite', name: 'SQLite storage', short: 'SQLite', role: 'Incidents and logs', ...sqlite },
    gateway: { id: 'gateway', name: 'Restricted gateway', short: 'Gateway', role: 'Public-facing proxy', ...gateway },
    tunnel: { id: 'tunnel', name: 'Cloudflare tunnel', short: 'Cloudflare tunnel', role: 'Secure public route', ...tunnel },
    twilio: { id: 'twilio', name: 'Twilio SMS', role: 'Emergency text messages', ...twilio },
    dashboard: { id: 'dashboard', name: 'Remote rider dashboard', short: 'Rider dashboard', role: 'Remote operator view', ...dashboard },
    viewer: { id: 'viewer', name: 'Emergency-contact incident viewer', short: 'Incident viewer', role: 'Link from the text message', ...viewer }
  };
  for (const n of Object.values(nodes)) {
    n.short = trim(n.short || n.name, 22);
    n.detailShort = trim(n.detail, 25);
  }

  // `flow` links carry real traffic. They may animate only while both ends are verified live.
  const defs = [
    { id: 'mpu-esp32', from: 'mpu', to: 'esp32', label: 'I²C', note: 'sensor bus on the unit', flow: false },
    { id: 'esp32-backend', from: 'esp32', to: 'backend', label: 'Wi-Fi · LAN', note: 'heartbeats and crash photos', flow: true },
    { id: 'backend-sqlite', from: 'backend', to: 'sqlite', label: 'storage', note: 'reads and writes', flow: false },
    { id: 'backend-twilio', from: 'backend', to: 'twilio', label: 'SMS API', note: 'emergency text messages', flow: false },
    { id: 'gateway-backend', from: 'gateway', to: 'backend', label: 'local', note: 'allow-listed requests only', flow: true },
    { id: 'tunnel-gateway', from: 'tunnel', to: 'gateway', label: 'tunnel', note: 'public traffic into the gateway', flow: true },
    { id: 'phone-tunnel', from: 'phone', to: 'tunnel', label: 'HTTPS · GPS and call polling', note: 'location updates and call requests', flow: true },
    { id: 'tunnel-dashboard', from: 'tunnel', to: 'dashboard', label: 'HTTPS', note: 'remote operator session', flow: true },
    { id: 'tunnel-viewer', from: 'tunnel', to: 'viewer', label: 'HTTPS · incident links', note: 'links from the text message', flow: true }
  ];
  const links = defs.map((d) => {
    const a = nodes[d.from];
    const b = nodes[d.to];
    const state = linkState(a.state, b.state);
    const animated = d.flow && a.live && b.live && state === 'online';
    return { ...d, state, animated };
  });

  return { nodes, links, order: ['bike', 'esp32', 'mpu', 'phone', 'backend', 'sqlite', 'gateway', 'tunnel', 'twilio', 'dashboard', 'viewer'] };
}
