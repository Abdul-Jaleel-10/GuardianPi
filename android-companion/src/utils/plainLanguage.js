// Pure helpers that turn the app's internal state into plain words.
// Nothing here changes behaviour: the raw values stay in App state and are
// only translated at render time.

export function formatMasked(raw) {
  const text = (raw || '').trim();
  if (!text) return '';
  return text.replace(/[*xX#]/g, '\u2022');
}

export function friendlyError(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  const lower = text.toLowerCase();

  if (lower.includes('temporary gateway/network issue')) {
    const m = text.match(/retrying in (\d+)s/i);
    return m
      ? `Can't reach the server right now. Trying again in ${m[1]} seconds.`
      : "Can't reach the server right now. Trying again soon.";
  }
  if (lower.includes('call_phone')) {
    return 'Phone calls are blocked. Turn on the Phone permission for GuardianPi in Android settings.';
  }
  if (lower.includes('unsupported_device')) {
    return 'This only works in the GuardianPi Android app.';
  }
  if (lower.includes('no cellular telephony')) {
    return "This phone can't make SIM calls, so automatic calling can't be turned on.";
  }
  if (lower.includes('backend sync warning')) {
    return "Couldn't send your location. GuardianPi will keep trying.";
  }
  if (lower.includes('stopped locally')) {
    return 'Monitoring stopped on this phone, but the server was not told.';
  }
  if (lower.includes('claim failed')) {
    return 'An emergency call request expired before it could start.';
  }
  if (lower.includes('pairing token rejected') || lower.includes('unauthorized')) {
    return 'The pairing code was rejected. Enter a new one in Settings.';
  }
  if (lower.includes('location permission denied')) {
    return "Location is blocked. Turn it on for GuardianPi in your phone's settings.";
  }
  if (lower.includes('requires https')) {
    return 'This browser only shares location over a secure (https) connection.';
  }
  if (lower.includes('geolocation unsupported')) {
    return "This browser can't share location.";
  }
  if (lower.includes('enter your https') || lower.includes('configure https')) {
    return 'Enter the gateway web address first.';
  }
  if (lower.includes('timed out')) {
    return 'The server took too long to answer.';
  }
  if (
    lower.includes('failed to fetch') ||
    lower.includes('failed to resolve') ||
    lower.includes('networkerror') ||
    lower.includes('load failed') ||
    lower.includes('unable to connect') ||
    lower.includes('network request failed')
  ) {
    return "Can't reach the server. Check the gateway web address and your connection.";
  }
  if (/^http \d{3}/.test(lower)) {
    return 'The server answered with an error. Check the gateway web address.';
  }
  if (lower.includes('permission')) {
    return 'GuardianPi needs a permission it does not have yet.';
  }
  return 'Something went wrong. The full message is under Advanced technical details in Settings.';
}

export function permissionWords(state) {
  switch (state) {
    case 'granted':
      return 'Allowed';
    case 'denied':
      return 'Blocked';
    case 'unsupported':
      return 'Not available here';
    case 'prompt':
    case 'prompt-with-rationale':
    default:
      return 'Not asked yet';
  }
}

export function simWords(caps) {
  if (!caps) return 'Unknown';
  if (caps.simState === 'WEB_BROWSER') return 'Not available in a browser';
  if (!caps.supported) return 'No phone or SIM found';
  if (caps.simReady) return 'Ready';
  switch (caps.simState) {
    case 'CHECKING':
      return 'Looking for SIM\u2026';
    case 'ABSENT':
      return 'No SIM card';
    case 'PIN_REQUIRED':
    case 'PUK_REQUIRED':
    case 'NETWORK_LOCKED':
    case 'PERM_DISABLED':
      return 'SIM is locked';
    case 'CARD_IO_ERROR':
    case 'ERROR':
    case 'UNAVAILABLE':
      return "Couldn't read the SIM";
    case 'NOT_READY':
      return 'SIM is starting up';
    default:
      return 'Not ready';
  }
}

export function connectionChip({ backendStatus, networkConnected }) {
  if (backendStatus === 'CONNECTED') {
    return networkConnected
      ? { tone: 'ok', label: 'Paired' }
      : { tone: 'danger', label: 'No network' };
  }
  if (backendStatus === 'CHECKING') return { tone: 'info', label: 'Connecting\u2026' };
  if (backendStatus === 'UNAUTHORIZED') return { tone: 'danger', label: 'Pairing rejected' };
  if (backendStatus === 'OFFLINE') {
    return networkConnected
      ? { tone: 'danger', label: "Can't reach server" }
      : { tone: 'danger', label: 'No network' };
  }
  return { tone: 'neutral', label: 'Not paired' };
}

export function callEventSentence(evt) {
  if (!evt || !evt.callRequestId) return '';
  const who = formatMasked(evt.recipientMasked) || 'your emergency contact';
  const at = evt.time ? ` at ${evt.time}` : '';
  switch (evt.status) {
    case 'CALL_INITIATED':
      return `Emergency call placed to ${who}${at}.`;
    case 'USER_INTERACTION_REQUIRED':
      return `Tap the GuardianPi notification to call ${who}. Android needed a tap${at}.`;
    case 'CALL_BLOCKED':
      return `Android blocked the emergency call to ${who}${at}.`;
    case 'FAILED':
      return `The emergency call to ${who} didn't go through${at}.`;
    default:
      return `Emergency call update for ${who}${at}.`;
  }
}

const GPS_ERROR_STATES = ['ERROR', 'INSECURE', 'PERMISSION_DENIED', 'PROVIDER_DISABLED'];

export function isGpsError(gpsStatus) {
  return GPS_ERROR_STATES.includes(gpsStatus);
}

function gpsProblemSentence(gpsStatus) {
  switch (gpsStatus) {
    case 'PROVIDER_DISABLED':
      return "Location is switched off on this phone. Turn it on, then try again.";
    case 'PERMISSION_DENIED':
      return "Location is blocked. Allow it for GuardianPi, then try again.";
    case 'INSECURE':
      return 'This browser only shares location over a secure (https) connection.';
    default:
      return "Location isn't working right now. Try again.";
  }
}

/**
 * Decide what the monitor ring should say. Priority order: pairing, connecting, location
 * permission, monitoring stopped, GPS, network, gateway, call permission. Returns a
 * description with at most one action. `icon` picks the ring badge.
 */
export function deriveHero(s) {
  const {
    paired,
    backendStatus,
    networkConnected,
    permissionState,
    monitoring,
    gpsStatus,
    pollFailing,
    autoCallEnabled,
    nativeAndroid,
    callPermission
  } = s;

  const stopped = 'Monitoring stopped';

  if (!paired) {
    return {
      tone: 'neutral',
      icon: 'pause',
      headline: 'Not paired',
      sentence: 'Connect this phone to GuardianPi to get started.',
      action: { key: 'setup', label: 'Set up' }
    };
  }
  if (backendStatus === 'UNAUTHORIZED') {
    return {
      tone: 'danger',
      icon: 'alert',
      headline: 'Pairing rejected',
      sentence: 'The gateway did not accept the pairing code. Enter a new one.',
      action: { key: 'pairing', label: 'Update pairing' }
    };
  }
  if (backendStatus === 'CHECKING') {
    return {
      tone: 'info',
      icon: 'busy',
      headline: 'Connecting\u2026',
      sentence: 'Reaching GuardianPi. This usually takes a few seconds.',
      action: null
    };
  }
  if (permissionState === 'denied' || (permissionState !== 'granted' && !monitoring)) {
    return {
      tone: permissionState === 'denied' ? 'warn' : 'neutral',
      icon: 'pause',
      headline: stopped,
      sentence:
        permissionState === 'denied'
          ? 'Location is blocked. Allow it for GuardianPi so your location can be shared.'
          : 'Allow location so GuardianPi can share where you are.',
      action: { key: 'allowLocation', label: 'Allow location and start' }
    };
  }
  if (!monitoring) {
    return {
      tone: 'neutral',
      icon: 'pause',
      headline: stopped,
      sentence: 'Start monitoring to share your location and keep emergency calling ready.',
      action: { key: 'start', label: 'Start Safety Monitoring' }
    };
  }
  if (isGpsError(gpsStatus)) {
    return {
      tone: 'danger',
      icon: 'alert',
      headline: 'Location not working',
      sentence: gpsProblemSentence(gpsStatus),
      action: { key: 'start', label: 'Try again' }
    };
  }
  if (gpsStatus !== 'ACTIVE') {
    return {
      tone: 'info',
      icon: 'busy',
      headline: 'Finding your location',
      sentence: 'Monitoring is on. Waiting for a GPS fix.',
      action: null
    };
  }
  if (!networkConnected) {
    return {
      tone: 'danger',
      icon: 'offline',
      headline: 'No network',
      sentence: 'Monitoring is on, but this phone has no connection. GuardianPi will keep retrying.',
      action: null
    };
  }
  if (backendStatus === 'OFFLINE') {
    return {
      tone: 'danger',
      icon: 'offline',
      headline: 'Gateway unreachable',
      sentence: "Monitoring is on, but GuardianPi can't reach the gateway. Check the web address in Settings.",
      action: { key: 'retry', label: 'Try again' }
    };
  }
  if (pollFailing) {
    return {
      tone: 'warn',
      icon: 'offline',
      headline: 'Connection unstable',
      sentence: 'Monitoring is on. The gateway connection is unstable, and GuardianPi will keep trying.',
      action: null
    };
  }
  if (autoCallEnabled && nativeAndroid && callPermission !== 'granted') {
    return {
      tone: 'warn',
      icon: 'alert',
      headline: 'Monitoring active',
      sentence: 'Emergency calls need permission to use the phone.',
      action: { key: 'allowCalls', label: 'Allow phone calls' }
    };
  }
  return {
    tone: 'ok',
    icon: 'ok',
    headline: 'Monitoring active',
    sentence: autoCallEnabled
      ? 'Your location is being shared. Automatic emergency calling is on.'
      : 'Your location is being shared. Automatic emergency calling is off.',
    action: null
  };
}

/** Show a server timestamp as a local time when it is an ISO string; otherwise show it as given. */
export function formatSyncTime(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    const d = new Date(text);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    }
  }
  return text;
}

/**
 * The rider-facing status rows, grouped. Every row is derived from state the app already
 * holds; anything the app cannot know is reported as "Unknown". Tones: ok (verified),
 * warn (needs attention), danger (failing), neutral (off / idle), unknown.
 */
export function deriveStatus(s) {
  const {
    backendStatus,
    networkConnected,
    permissionState,
    monitoring,
    gpsStatus,
    position,
    accuracyPoor,
    lastSync,
    syncFailing,
    pollFailing,
    autoCallEnabled,
    nativeAndroid,
    capabilities,
    maskedContact,
    deviceId
  } = s;

  const accuracy = position && position.accuracy_m > 0 ? Math.round(position.accuracy_m) : null;
  const lastSyncText = formatSyncTime(lastSync);
  const authRejected = backendStatus === 'UNAUTHORIZED';

  // GPS collection
  let gps;
  if (monitoring) {
    if (gpsStatus === 'ACTIVE') gps = { tone: 'ok', value: 'Collecting' };
    else if (isGpsError(gpsStatus)) gps = { tone: 'danger', value: 'Not working' };
    else gps = { tone: 'warn', value: 'Waiting for a fix' };
  } else if (permissionState === 'denied') {
    gps = { tone: 'warn', value: 'Blocked', meta: 'Location permission is off' };
  } else {
    gps = { tone: 'neutral', value: 'Off', meta: 'Monitoring is stopped' };
  }

  // Accuracy
  let acc;
  if (monitoring && accuracy !== null) {
    acc = {
      tone: accuracyPoor ? 'warn' : 'ok',
      value: `\u00b1${accuracy} m`,
      mono: true,
      meta: accuracyPoor ? 'Weak signal' : ''
    };
  } else {
    acc = { tone: 'unknown', value: 'Unknown' };
  }

  // GPS synchronisation
  let sync;
  if (authRejected) {
    sync = { tone: 'danger', value: 'Rejected' };
  } else if (!monitoring) {
    sync = { tone: 'neutral', value: 'Not running' };
  } else if (!networkConnected) {
    sync = { tone: 'warn', value: 'Waiting for network' };
  } else if (backendStatus === 'OFFLINE') {
    sync = { tone: 'warn', value: 'Waiting for the gateway' };
  } else if (syncFailing) {
    sync = { tone: 'warn', value: "Couldn't send" };
  } else if (lastSyncText) {
    sync = { tone: 'ok', value: 'Successful' };
  } else {
    sync = { tone: 'unknown', value: 'Not sent yet' };
  }
  sync.meta = `Last success: ${lastSyncText || 'Unknown'}`;
  sync.metaMono = true;

  // Gateway
  let gateway;
  if (backendStatus === 'CHECKING') gateway = { tone: 'neutral', value: 'Connecting\u2026' };
  else if (authRejected) gateway = { tone: 'danger', value: 'Reached, pairing rejected' };
  else if (!networkConnected) gateway = { tone: 'danger', value: 'No network on this phone' };
  else if (backendStatus === 'OFFLINE') gateway = { tone: 'danger', value: "Can't reach the gateway" };
  else if (backendStatus === 'CONNECTED' && pollFailing) gateway = { tone: 'warn', value: 'Unstable' };
  else if (backendStatus === 'CONNECTED') gateway = { tone: 'ok', value: 'Reachable' };
  else gateway = { tone: 'unknown', value: 'Unknown' };

  // Pairing
  let pairing;
  if (authRejected) pairing = { tone: 'danger', value: 'Code rejected' };
  else if (backendStatus === 'CONNECTED') {
    pairing = { tone: 'ok', value: 'Paired', meta: deviceId || '', metaMono: true };
  } else if (backendStatus === 'CHECKING') pairing = { tone: 'neutral', value: 'Verifying\u2026' };
  else pairing = { tone: 'neutral', value: 'Saved, not verified' };

  // Automatic calling
  let call;
  if (!autoCallEnabled) call = { tone: 'neutral', value: 'Off' };
  else if (!nativeAndroid) call = { tone: 'neutral', value: 'Only in the Android app' };
  else if (capabilities?.callPermission !== 'granted') call = { tone: 'warn', value: 'Needs phone permission' };
  else if (capabilities?.simReady) call = { tone: 'ok', value: 'Available' };
  else call = { tone: 'warn', value: simWords(capabilities) };

  const masked = formatMasked(maskedContact);

  return [
    {
      key: 'location',
      title: 'Location',
      section: 'section-location',
      rows: [
        { key: 'gps', icon: 'gps', label: 'GPS collection', ...gps },
        { key: 'accuracy', icon: 'accuracy', label: 'Location accuracy', ...acc },
        { key: 'sync', icon: 'sync', label: 'GPS synchronisation', ...sync }
      ]
    },
    {
      key: 'link',
      title: 'Connection',
      section: 'section-connection',
      rows: [
        { key: 'gateway', icon: 'gateway', label: 'Gateway', ...gateway },
        { key: 'pairing', icon: 'pairing', label: 'Pairing', ...pairing }
      ]
    },
    {
      key: 'emergency',
      title: 'Emergency',
      section: 'section-call',
      rows: [
        {
          key: 'contact',
          icon: 'contact',
          label: 'Emergency contact',
          tone: masked ? 'neutral' : 'warn',
          value: masked || 'Not set',
          mono: Boolean(masked)
        },
        { key: 'call', icon: 'call', label: 'Automatic calling', ...call }
      ]
    }
  ];
}
