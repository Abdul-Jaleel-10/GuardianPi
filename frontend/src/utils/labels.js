// Plain-language labels for incident data. The raw status codes stay in the API;
// screens should only ever show these words.
import { getIncidentOrigin, parseServerTimestamp } from './formatters';

export function timeAgo(ts, nowMs = Date.now()) {
  const d = parseServerTimestamp(ts);
  if (!d) return '';
  const sec = Math.max(0, Math.round((nowMs - d.getTime()) / 1000));
  if (sec < 10) return 'just now';
  if (sec < 60) return `${sec} s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} min ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} h ago`;
  const days = Math.floor(hr / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export function clockTime(ts) {
  const d = parseServerTimestamp(ts);
  if (!d) return '';
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function shortDate(ts) {
  const d = parseServerTimestamp(ts);
  if (!d) return '';
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  if (same) return 'Today';
  const y = new Date(today.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export function whenText(ts, nowMs) {
  const c = clockTime(ts);
  if (!c) return ts || '';
  const day = shortDate(ts);
  const ago = day === 'Today' ? timeAgo(ts, nowMs) : '';
  return `${day}, ${c}${ago ? ` (${ago})` : ''}`;
}

export function isDemo(acc) {
  return getIncidentOrigin(acc) === 'SIMULATED';
}

// Backend sometimes stores a source label ("Mobile GPS (Rider Phone)") in location_name.
// Only treat it as a place when it reads like one.
export function placeName(acc) {
  const name = (acc?.location_name || '').trim();
  if (!name) return null;
  if (/gps|rider phone|last known|unavailable|fallback/i.test(name)) return null;
  return name;
}

export function whereHeadline(acc) {
  const place = placeName(acc);
  if (place) return place;
  const src = acc?.location_source;
  if (src === 'MOBILE_GPS') return "Position from the rider's phone";
  if (src === 'LAST_KNOWN_GPS') return "Last known position of the rider's phone";
  if (acc?.latitude == null || acc?.longitude == null) return 'Position unavailable';
  return 'Reported position';
}

export function incidentTitle(acc) {
  const kind = isDemo(acc) ? 'Demo crash' : 'Crash';
  const place = placeName(acc);
  if (place) return `${kind} near ${place}`;
  const t = clockTime(acc?.timestamp);
  return t ? `${kind} at ${t}` : kind;
}

export function fmtG(value) {
  if (value == null || value === '' || Number.isNaN(Number(value))) return null;
  return `${Number(value).toFixed(1)} g`;
}

/** The one status a person should see for an incident. */
export function incidentState(acc) {
  if (!acc) return { key: 'unknown', label: '', tone: '' };
  if (acc.status === 'CANCELLED' || acc.response_status === 'FALSE_ALARM_CANCELLED') {
    return { key: 'cancelled', label: 'False alarm', tone: '' };
  }
  if (acc.status === 'RESOLVED' || acc.response_status === 'RESOLVED') {
    return { key: 'resolved', label: 'Resolved', tone: 'ok' };
  }
  if (acc.sms_status === 'PENDING' && acc.status === 'ACTIVE') {
    return { key: 'deciding', label: 'Waiting for cancel', tone: 'bad' };
  }
  if (acc.response_status === 'ASSISTANCE_ARRANGED') {
    return { key: 'help', label: 'Help arranged', tone: 'info' };
  }
  if (acc.response_status === 'ACKNOWLEDGED') {
    return { key: 'seen', label: 'Seen', tone: 'warn' };
  }
  return { key: 'new', label: 'Needs attention', tone: 'bad' };
}

export function messageState(acc) {
  const s = acc?.sms_status;
  switch (s) {
    case 'DELIVERED':
      return { label: 'Delivered', tone: 'ok', done: true, note: 'The emergency contact received the text message.' };
    case 'SENT':
    case 'SUBMITTED':
      return { label: 'Sent', tone: 'ok', done: true, note: 'The text message was sent. Delivery is being confirmed.' };
    case 'DISPATCHING':
      return { label: 'Sending', tone: 'info', done: false, note: 'The text message is being sent now.' };
    case 'PENDING':
      return { label: 'Waiting', tone: 'warn', done: false, note: 'It will be sent when the cancel window ends.' };
    case 'FAILED':
      return { label: 'Failed', tone: 'bad', done: false, note: acc?.status === 'ACTIVE' ? 'The text message could not be sent. Contact the rider directly.' : 'The text message could not be sent.' };
    case 'CANCELLED':
      return { label: 'Not sent', tone: '', done: false, note: 'Cancelled before sending.' };
    case 'SKIPPED_SIMULATION':
      return { label: 'Not sent (demo)', tone: '', done: false, note: 'Demo incidents never send real messages.' };
    case 'SKIPPED_TEST_MODE':
      return { label: 'Not sent (test mode)', tone: '', done: false, note: 'Messages are switched off in test mode.' };
    default:
      return { label: 'No record', tone: '', done: false, note: '' };
  }
}

export function callState(acc) {
  const s = (acc?.call_status || '').toUpperCase();
  switch (s) {
    case 'CALL_INITIATED':
      return { label: 'Call placed', tone: 'ok', done: true, note: "The rider's phone dialed the emergency contact. Whether it was answered is not known." };
    case 'CLAIMED':
    case 'NOTIFICATION_TAPPED':
      return { label: 'Dialing', tone: 'info', done: false, note: "The rider's phone is placing the call." };
    case 'PENDING':
      return acc?.call_request_id
        ? { label: 'Waiting for phone', tone: 'warn', done: false, note: "The call is queued. The rider's phone has not picked it up yet." }
        : { label: 'Not placed yet', tone: '', done: false, note: 'A call is placed only after the cancel window ends.' };
    case 'USER_INTERACTION_REQUIRED':
      return { label: 'Phone needs a tap', tone: 'warn', done: false, note: "The phone is locked. Tapping the GuardianPi notification on it will place the call." };
    case 'CALL_BLOCKED':
      return { label: 'Blocked by phone', tone: 'bad', done: false, note: acc?.status === 'ACTIVE' ? 'Android stopped the automatic call. Contact the emergency contact directly.' : 'Android stopped the automatic call.' };
    case 'PERMISSION_UNAVAILABLE':
      return { label: 'Phone permission missing', tone: 'bad', done: false, note: 'The phone app does not have permission to place calls.' };
    case 'FAILED':
      return { label: 'Call failed', tone: 'bad', done: false, note: 'The call could not be started.' };
    case 'EXPIRED':
      return { label: 'Not placed', tone: 'warn', done: false, note: "The rider's phone did not pick up the call in time." };
    case 'DISABLED':
      return { label: 'Auto-call off', tone: '', done: false, note: 'Automatic calling is switched off in the phone app.' };
    case 'CANCELLED':
      return { label: 'Not needed', tone: '', done: false, note: 'Cancelled before any call was placed.' };
    case 'SKIPPED_SIMULATION':
      return { label: 'Not placed (demo)', tone: '', done: false, note: 'Demo incidents never place real calls.' };
    case 'SKIPPED_TEST_MODE':
      return { label: 'Not placed (test mode)', tone: '', done: false, note: 'Calls are switched off in test mode.' };
    default:
      return { label: 'No record', tone: '', done: false, note: '' };
  }
}

export function locationState(acc) {
  const src = acc?.location_source;
  const hasCoords = acc?.latitude != null && acc?.longitude != null;
  if (src === 'MOBILE_GPS') {
    const acc_m = acc.location_accuracy_m != null ? `, accurate to about ${Math.round(Number(acc.location_accuracy_m))} m` : '';
    return { label: 'Live phone GPS', tone: 'ok', precise: true, hasCoords, note: `Taken from the rider's phone at the time of the crash${acc_m}.` };
  }
  if (src === 'LAST_KNOWN_GPS') {
    return { label: 'Last known position', tone: 'warn', precise: false, hasCoords, note: 'The phone was not sending GPS at the time of the crash, so this is the last place it was seen. The rider may have moved.' };
  }
  if (src === 'LOCATION_UNAVAILABLE' || !hasCoords) {
    return { label: 'Position unavailable', tone: 'bad', precise: false, hasCoords: false, note: 'No GPS position was available. Call the rider.' };
  }
  if (src === 'SIMULATION_STATIC_DEMO' || acc?.is_simulated) {
    return { label: 'Demo location', tone: '', precise: false, hasCoords, note: 'Fixed demonstration position, not a real crash site.' };
  }
  return { label: 'Reported position', tone: 'info', precise: false, hasCoords, note: '' };
}

/** What the operator should do next, in order. */
export function nextStep(acc) {
  if (!acc || acc.status !== 'ACTIVE') return null;
  if (acc.sms_status === 'PENDING') return { key: 'wait', label: 'Waiting for the rider to cancel', helper: 'Messages go out automatically when the countdown ends.' };
  if (acc.response_status === 'UNACKNOWLEDGED') return { key: 'acknowledge', label: 'Mark as seen', helper: 'Tell the team you are handling this incident.' };
  if (acc.response_status === 'ACKNOWLEDGED') return { key: 'assist', label: 'Record that help is arranged', helper: 'Use this once you have contacted the rider, a hospital or an ambulance. It only logs it here; nothing is dispatched automatically.' };
  return { key: 'resolve', label: 'Mark as resolved', helper: 'Close the incident once the rider is safe.' };
}

export function pendingCount(accidents) {
  return accidents.filter((a) => a.status === 'ACTIVE' && !isDemo(a)).length;
}

export function priority(acc) {
  if (acc.status === 'ACTIVE' && acc.sms_status === 'PENDING') return 0;
  if (acc.status === 'ACTIVE' && acc.response_status === 'UNACKNOWLEDGED') return 1;
  if (acc.status === 'ACTIVE') return 2;
  return 3;
}

export function mapsLink(acc) {
  if (acc?.latitude == null || acc?.longitude == null) return null;
  if (acc.maps_url && !String(acc.maps_url).includes('None')) return String(acc.maps_url);
  return `https://www.google.com/maps?q=${encodeURIComponent(acc.latitude)},${encodeURIComponent(acc.longitude)}`;
}

export function eventLabel(log) {
  const map = {
    ACCIDENT_DETECTED: 'Crash detected',
    ACCIDENT_REGISTERED: 'Incident created',
    IMAGE_UPLOADED: 'Photo received',
    CANCEL_WINDOW_EXPIRED: 'Cancel window ended',
    ALERT_CANCELLED: 'Cancelled as a false alarm',
    SOS_IMMEDIATE_TRIGGERED: 'Help requested immediately',
    SMS_SUBMITTED: 'Text message sent',
    SMS_SENT: 'Text message sent',
    SMS_DELIVERED: 'Text message delivered',
    SMS_FAILED: 'Text message failed',
    SMS_SKIPPED_SIMULATION: 'Text message skipped (demo)',
    OPERATOR_ACKNOWLEDGED: 'Marked as seen',
    ASSISTANCE_ARRANGED: 'Help arranged',
    ACCIDENT_RESOLVED: 'Resolved',
    CALL_REQUESTED: 'Call requested',
    CALL_INITIATED: 'Call placed',
    CALL_REQUEST_CREATED: 'Call requested',
    CALL_REQUEST_CLAIMED: "Rider's phone picked up the call",
    CALL_USER_INTERACTION_REQUIRED: 'Phone needs a tap to call',
    CALL_NOTIFICATION_TAPPED: 'Call notification tapped',
    CALL_BLOCKED: 'Call blocked by the phone',
    CALL_FAILED: 'Call failed',
    CALL_EXPIRED: 'Call not placed in time',
    CALL_DISABLED: 'Automatic call is off',
    CALL_SKIPPED_SIMULATION: 'Call skipped (demo)',
    CALL_SKIPPED_TEST_MODE: 'Call skipped (test mode)',
    HOSPITAL_LOOKUP_SUCCESS: 'Nearby hospitals found',
    HOSPITAL_LOOKUP_EMPTY: 'No hospitals found nearby',
    HOSPITAL_LOOKUP_FAILED: 'Hospital search failed',
    SMS_COUNTDOWN_STARTED: 'Cancel window started',
    SMS_INTERRUPTED: 'Text message interrupted',
    SMS_DELIVERY_FAILED: 'Text message not delivered',
    SMS_SKIPPED_TEST_MODE: 'Text message skipped (test mode)',
    LOCATION_SNAPSHOT: 'Location saved',
    LOCATION_LAST_KNOWN: 'Last known location saved',
    LOCATION_UNAVAILABLE: 'No location available',
    LOCATION_FALLBACK: 'Fallback location saved',
    BUZZER_ACTIVATED: 'Motorcycle buzzer sounded',
    INCIDENT_SHARE_CREATED: 'Share link created',
    INCIDENT_SHARE_TOKEN_ISSUED: 'Share link issued',
    INCIDENT_SHARE_REVOKED: 'Share links turned off',
    PAIRING_TOKEN_ROTATED: 'Pairing code replaced',
    PUBLIC_URL_UPDATED: 'Public web address saved',
    PUBLIC_URL_CLEARED: 'Public web address cleared',
    CALL_SETTING_UPDATED: 'Call setting changed',
    AUTH_LOGIN_SUCCESS: 'Operator signed in',
    AUTH_LOGIN_FAILED: 'Sign-in failed',
    AUTH_LOGIN_RATE_LIMITED: 'Sign-in blocked after repeated failures',
    AUTH_LOGOUT: 'Operator signed out',
    AUTH_USER_CREATED: 'Operator account created',
    AUTH_PASSWORD_UPDATED: 'Operator password changed',
    SERVER_ERROR: 'Server error',
    SHARE_LINK_TEST: 'Sample share link created',
    SHARE_LINK_CREATED: 'Share link created',
    SHARE_LINK_REVOKED: 'Share link turned off'
  };
  return map[log?.event_type] || null;
}
