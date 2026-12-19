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
    return 'Protection stopped on this phone, but the server was not told.';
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
  return 'Something went wrong. The full message is under Technical details in Settings.';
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
 * Decide what the home screen should say. Priority order matches the design:
 * pairing, location permission, monitoring stopped, GPS, network, server,
 * call permission. Returns a hero description with at most one action.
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

  const notYet = 'Not protected yet';

  if (!paired) {
    return {
      tone: 'warn',
      icon: 'off',
      headline: notYet,
      sentence: 'Connect this phone to GuardianPi to get started.',
      action: { key: 'setup', label: 'Set up' }
    };
  }
  if (backendStatus === 'UNAUTHORIZED') {
    return {
      tone: 'danger',
      icon: 'off',
      headline: notYet,
      sentence: 'The pairing code was rejected. Enter a new one.',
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
      tone: 'warn',
      icon: 'off',
      headline: notYet,
      sentence:
        permissionState === 'denied'
          ? "Location is blocked. Allow it for GuardianPi so your location can be shared."
          : 'Allow location so GuardianPi can share where you are.',
      action: { key: 'allowLocation', label: 'Allow location' }
    };
  }
  if (!monitoring) {
    return {
      tone: 'warn',
      icon: 'off',
      headline: notYet,
      sentence: 'Protection is off. Start it to share your location.',
      action: { key: 'start', label: 'Start protection' }
    };
  }
  if (isGpsError(gpsStatus)) {
    return {
      tone: 'danger',
      icon: 'off',
      headline: notYet,
      sentence: gpsProblemSentence(gpsStatus),
      action: { key: 'start', label: 'Try again' }
    };
  }
  if (gpsStatus !== 'ACTIVE') {
    return {
      tone: 'info',
      icon: 'busy',
      headline: notYet,
      sentence: 'Finding your location\u2026',
      action: null
    };
  }
  if (!networkConnected) {
    return {
      tone: 'danger',
      icon: 'offline',
      headline: notYet,
      sentence: 'No connection. GuardianPi will retry.',
      action: null
    };
  }
  if (backendStatus === 'OFFLINE') {
    return {
      tone: 'danger',
      icon: 'offline',
      headline: notYet,
      sentence: "Can't reach the GuardianPi server. Check the web address in Settings.",
      action: { key: 'retry', label: 'Try again' }
    };
  }
  if (pollFailing) {
    return {
      tone: 'warn',
      icon: 'offline',
      headline: notYet,
      sentence: 'The connection is unstable. GuardianPi will keep trying.',
      action: null
    };
  }
  if (autoCallEnabled && nativeAndroid && callPermission !== 'granted') {
    return {
      tone: 'warn',
      icon: 'off',
      headline: notYet,
      sentence: 'Emergency calls need permission to use the phone.',
      action: { key: 'allowCalls', label: 'Allow calls' }
    };
  }
  return {
    tone: 'ok',
    icon: 'ok',
    headline: "You're protected",
    sentence: autoCallEnabled
      ? 'GuardianPi is sharing your location. Emergency calls are on.'
      : 'GuardianPi is sharing your location. Calls are off.',
    action: null
  };
}
