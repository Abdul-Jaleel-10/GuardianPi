// Formatting, status mapping, timestamp math, and privacy utilities for GuardianPi 2.0

export function parseServerTimestamp(ts) {
  if (!ts || typeof ts !== 'string') return null;
  const normalized = ts.trim().replace(' ', 'T');
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDateTime(ts) {
  const d = parseServerTimestamp(ts);
  if (!d) return { date: ts || 'N/A', time: '' };
  return {
    date: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
    time: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  };
}

export function formatDateTimeString(ts, fallback = 'N/A') {
  if (ts == null || ts === '') return fallback;
  if (typeof ts === 'object') {
    const objDate = ts.date != null ? String(ts.date).trim() : '';
    const objTime = ts.time != null ? String(ts.time).trim() : '';
    if (objDate && objTime) return `${objDate}, ${objTime}`;
    return objDate || objTime || fallback;
  }
  const formatted = formatDateTime(String(ts));
  if (typeof formatted === 'string') return formatted || fallback;
  const datePart = formatted?.date != null ? String(formatted.date).trim() : '';
  const timePart = formatted?.time != null ? String(formatted.time).trim() : '';
  if (datePart && timePart) return `${datePart}, ${timePart}`;
  return datePart || timePart || fallback;
}

export function formatElapsedSeconds(startTs, endTs) {
  const start = parseServerTimestamp(startTs);
  const end = parseServerTimestamp(endTs);
  if (!start || !end) return null;
  const diffSec = Math.round((end.getTime() - start.getTime()) / 1000);
  if (diffSec < 0) return null;
  if (diffSec < 60) return `+${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return `+${mins}m ${secs}s`;
}

export function formatRelativeAge(ts) {
  const d = parseServerTimestamp(ts);
  if (!d) return 'Never';
  const diffSec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (diffSec < 5) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function maskSensitiveText(text) {
  if (!text) return '';
  let out = String(text).replace(/(?<![\w-])(\+?\d[\d\-\s]{6,}\d)(?!\w)/g, (match) => {
    // Dates such as 2026-12-19 are not phone numbers.
    if (/^\d{4}-\d{2}-\d{2}/.test(match)) return match;
    const clean = match.replace(/[\s-]/g, '');
    if (clean.length <= 4) return '****';
    const prefix = clean.startsWith('+') ? clean.slice(0, 3) : clean.slice(0, 2);
    const stars = '*'.repeat(Math.max(2, clean.length - prefix.length - 4));
    return `${prefix}${stars}${clean.slice(-4)}`;
  });
  out = out.replace(/\b(SM[0-9a-zA-Z_]{8,}|AC[0-9a-zA-Z_]{8,})\b/g, (sid) => {
    return `${sid.slice(0, 4)}****${sid.slice(-4)}`;
  });
  return out;
}

export function maskSid(sid) {
  if (!sid) return 'None';
  if (sid.length <= 10) return sid;
  return `${sid.slice(0, 6)}••••${sid.slice(-4)}`;
}

export function getIncidentOrigin(acc) {
  if (!acc) return 'HARDWARE';
  if (acc.is_simulated) return 'SIMULATED';
  if (acc.sensor_data_source === 'LEGACY_UPLOAD' || acc.accel_g == null) return 'LEGACY';
  return 'HARDWARE';
}

export function getLocationSourceMeta(acc) {
  const src = acc?.location_source;
  if (src === 'MOBILE_GPS') {
    const fixText = acc.location_timestamp ? formatDateTimeString(acc.location_timestamp, acc.location_timestamp) : '';
    return {
      label: 'Mobile GPS',
      tone: 'success',
      isMobileGps: true,
      detail: acc.location_accuracy_m != null
        ? `±${Number(acc.location_accuracy_m).toFixed(1)}m${fixText ? ` • Fix: ${fixText}` : ''}`
        : (fixText ? `Fix: ${fixText}` : 'Live phone GPS snapshot')
    };
  }
  if (src === 'LAST_KNOWN_GPS') {
    const fixText = acc.location_timestamp ? formatDateTimeString(acc.location_timestamp, acc.location_timestamp) : 'Unknown time';
    return {
      label: 'Last Known Location (Stale)',
      tone: 'warning',
      isMobileGps: false,
      detail: acc?.location_fallback_reason
        ? `${acc.location_fallback_reason} (GPS fix: ${fixText})`
        : `Last known GPS fix: ${fixText}`
    };
  }
  if (src === 'LOCATION_UNAVAILABLE') {
    return {
      label: 'Location Unavailable',
      tone: 'danger',
      isMobileGps: false,
      detail: acc?.location_fallback_reason || 'GPS coordinates unavailable at incident time'
    };
  }
  if (src === 'SIMULATION_STATIC_DEMO' || acc?.is_simulated) {
    return {
      label: 'Static Demo (Simulation)',
      tone: 'warning',
      isMobileGps: false,
      detail: 'Simulated demonstration coordinates'
    };
  }
  if (src === 'EXPLICIT_COORDINATES') {
    return {
      label: 'Reported Coordinates',
      tone: 'info',
      isMobileGps: false,
      detail: 'Explicit coordinates provided'
    };
  }
  return {
    label: 'Static Demo Fallback',
    tone: 'warning',
    isMobileGps: false,
    detail: acc?.location_fallback_reason || 'Historical demonstration fallback coordinates'
  };
}

export function getSmsTone(smsStatus) {
  if (smsStatus === 'DELIVERED' || smsStatus === 'SENT') return 'success';
  if (smsStatus === 'SUBMITTED' || smsStatus === 'PENDING' || smsStatus === 'DISPATCHING') return 'warning';
  if (smsStatus === 'CANCELLED' || smsStatus === 'SKIPPED_SIMULATION' || smsStatus === 'SKIPPED_TEST_MODE') return 'muted';
  return 'danger';
}

export function getCallTone(callStatus) {
  if (callStatus === 'CALL_INITIATED') return 'success';
  if (callStatus === 'CLAIMED' || callStatus === 'NOTIFICATION_TAPPED') return 'info';
  if (callStatus === 'PENDING' || callStatus === 'USER_INTERACTION_REQUIRED') return 'warning';
  if (callStatus === 'FAILED' || callStatus === 'CALL_BLOCKED' || callStatus === 'PERMISSION_UNAVAILABLE') return 'danger';
  return 'muted';
}

export function getCallStatusMeta(accident) {
  const status = (accident?.call_status || 'UNKNOWN').toUpperCase();
  switch (status) {
    case 'CALL_INITIATED':
      return {
        status,
        label: 'Call Intent Launched',
        tone: 'success',
        note: 'Android companion launched outgoing SIM Intent.ACTION_CALL; answer/completion is not verified.'
      };
    case 'CLAIMED':
      return {
        status,
        label: 'Claimed by Android',
        tone: 'info',
        note: 'Paired Android companion claimed this call request and is initiating the SIM dialer.'
      };
    case 'PENDING':
      return {
        status,
        label: accident?.call_request_id ? 'Awaiting Android Poll' : 'Waiting Cancellation Window',
        tone: 'warning',
        note: accident?.call_request_id
          ? 'Call request queued; waiting for active Android companion (~3s poll).'
          : 'Call request will only be created if the 15s cancellation window expires without cancellation.'
      };
    case 'FAILED':
      return {
        status,
        label: 'Call Failed',
        tone: 'danger',
        note: accident?.call_error || accident?.call_request?.failure_reason || 'Android companion or configuration failed to initiate SIM call.'
      };
    case 'USER_INTERACTION_REQUIRED':
      return {
        status,
        label: 'User Action Required',
        tone: 'warning',
        note: accident?.call_error || accident?.call_request?.failure_reason || 'Phone locked or backgrounded: tap emergency notification on rider phone to initiate SIM call.'
      };
    case 'NOTIFICATION_TAPPED':
      return {
        status,
        label: 'Notification Tapped',
        tone: 'info',
        note: 'User tapped the emergency notification on the phone; revalidating call request and launching SIM dialer.'
      };
    case 'CALL_BLOCKED':
      return {
        status,
        label: 'Blocked by Android',
        tone: 'danger',
        note: accident?.call_error || accident?.call_request?.failure_reason || 'Automatic SIM call start blocked by Android security policy.'
      };
    case 'PERMISSION_UNAVAILABLE':
      return {
        status,
        label: 'Permission Unavailable',
        tone: 'danger',
        note: accident?.call_error || accident?.call_request?.failure_reason || 'CALL_PHONE permission missing on Android companion.'
      };
    case 'CANCELLED':
      return {
        status,
        label: 'Cancelled',
        tone: 'muted',
        note: 'Cancelled within the 15-second false-alarm window; no automatic emergency call was placed.'
      };
    case 'EXPIRED':
      return {
        status,
        label: 'Expired',
        tone: 'muted',
        note: accident?.call_error || accident?.call_request?.failure_reason || 'Call request expired before an active Android companion claimed it.'
      };
    case 'DISABLED':
      return {
        status,
        label: 'Disabled',
        tone: 'muted',
        note: accident?.call_error || 'Automatic SIM calling is disabled in companion or server settings.'
      };
    case 'SKIPPED_TEST_MODE':
      return {
        status,
        label: 'Skipped — Test Mode',
        tone: 'muted',
        note: accident?.call_error || 'Skipped — Test Mode: automatic SIM calling was intentionally suppressed.'
      };
    case 'SKIPPED_SIMULATION':
      return {
        status,
        label: 'Skipped (Simulation)',
        tone: 'muted',
        note: 'Simulated incidents never trigger automatic emergency phone calls.'
      };
    default:
      return {
        status: 'UNKNOWN',
        label: 'Unknown / Legacy',
        tone: 'muted',
        note: 'Historical or pre-integration incident without Android companion call tracking.'
      };
  }
}

export function getResponseTone(responseStatus) {
  if (responseStatus === 'RESOLVED') return 'success';
  if (responseStatus === 'ASSISTANCE_ARRANGED') return 'warning';
  if (responseStatus === 'ACKNOWLEDGED') return 'info';
  if (responseStatus === 'FALSE_ALARM_CANCELLED') return 'muted';
  return 'danger';
}

export function getStatusTone(status) {
  if (status === 'ACTIVE') return 'danger';
  if (status === 'RESOLVED') return 'success';
  return 'muted';
}

export function getRssiQuality(rssi) {
  if (rssi === null || rssi === undefined) return { label: 'Unknown', tone: 'muted' };
  if (rssi >= -60) return { label: 'Strong', tone: 'success' };
  if (rssi >= -75) return { label: 'Fair', tone: 'info' };
  if (rssi >= -85) return { label: 'Weak', tone: 'warning' };
  return { label: 'Poor', tone: 'danger' };
}

export function computeTimelineMilestones(accident, timeline = []) {
  if (!accident) return [];
  const baseTs = accident.timestamp;
  const findFirst = (types) => timeline.find((item) => types.includes(item.event_type));

  const detectedLog = findFirst(['ACCIDENT_DETECTED']);
  const firstImgLog = findFirst(['IMAGE_UPLOADED']);
  const lastImgLog = [...timeline].reverse().find((item) => item.event_type === 'IMAGE_UPLOADED');
  const cancelExpLog = findFirst(['CANCEL_WINDOW_EXPIRED', 'ALERT_CANCELLED', 'SOS_IMMEDIATE_TRIGGERED']);
  const smsSubLog = findFirst(['SMS_SUBMITTED', 'SMS_SENT', 'SMS_FAILED', 'SMS_SKIPPED_SIMULATION']);
  const smsDelivLog = findFirst(['SMS_DELIVERED']);
  const ackLog = findFirst(['OPERATOR_ACKNOWLEDGED']);
  const resolvedLog = findFirst(['ACCIDENT_RESOLVED']);

  const startRef = detectedLog?.timestamp || baseTs;

  const milestones = [
    {
      key: 'detected',
      label: 'Accident Detection',
      timestamp: detectedLog?.timestamp || baseTs,
      source: detectedLog?.source || (accident.is_simulated ? 'SIMULATION' : 'AUTOMATIC_SENSOR'),
      detail: accident.accel_g != null ? `${Number(accident.accel_g).toFixed(2)} g impact recorded` : 'Legacy upload trigger'
    },
    {
      key: 'registered',
      label: 'Incident Registration',
      timestamp: accident.timestamp,
      source: 'SYSTEM',
      detail: `Unique ID ${accident.incident_id || `#${accident.id}`} created`
    },
    {
      key: 'evidence',
      label: 'Evidence Collection',
      timestamp: lastImgLog?.timestamp || firstImgLog?.timestamp || null,
      source: lastImgLog?.source || 'AUTOMATIC_SENSOR',
      detail: `${accident.images_count ?? accident.images?.length ?? 0}/5 JPEG frames stored`
    },
    {
      key: 'window',
      label: cancelExpLog?.event_type === 'ALERT_CANCELLED'
        ? 'Alert Cancelled in Window'
        : cancelExpLog?.event_type === 'SOS_IMMEDIATE_TRIGGERED'
          ? 'Immediate SOS Triggered'
          : 'Cancellation Window Expired',
      timestamp: cancelExpLog?.timestamp || accident.cancelled_at || accident.sms_dispatched_at || null,
      source: cancelExpLog?.source || 'SYSTEM',
      detail: cancelExpLog ? cancelExpLog.event_type : (accident.sms_status === 'PENDING' ? 'Countdown active' : 'Not applicable')
    },
    {
      key: 'sms_sub',
      label: 'SMS Submission',
      timestamp: smsSubLog?.timestamp || accident.sms_dispatched_at || null,
      source: smsSubLog?.source || 'AUTOMATIC_TWILIO',
      detail: `Status: ${accident.sms_status}`
    },
    {
      key: 'sms_deliv',
      label: 'SMS Delivery Confirmation',
      timestamp: smsDelivLog?.timestamp || null,
      source: smsDelivLog?.source || 'AUTOMATIC_TWILIO',
      detail: accident.sms_status === 'DELIVERED' ? `Twilio status: ${accident.twilio_raw_status || 'delivered'}` : 'Awaiting / N/A'
    },
    {
      key: 'ack',
      label: 'Operator Acknowledgement',
      timestamp: ackLog?.timestamp || accident.acknowledged_at || null,
      source: 'OPERATOR_MANUAL',
      detail: accident.acknowledged_at ? 'Manually acknowledged by operator' : 'Pending operator acknowledgement'
    },
    {
      key: 'resolved',
      label: 'Incident Resolution',
      timestamp: resolvedLog?.timestamp || accident.resolved_at || null,
      source: 'OPERATOR_MANUAL',
      detail: accident.resolved_at ? 'Manually marked resolved' : 'Unresolved'
    }
  ];

  return milestones.map((m) => ({
    ...m,
    elapsed: m.timestamp ? formatElapsedSeconds(startRef, m.timestamp) : null
  }));
}

export function evaluateLiveDeviceSnapshot(stats, backendOnline = true, nowMs = null) {
  const effectiveNowMs = nowMs ?? Date.now();
  const dev = stats?.device_status || {};
  const mob = stats?.mobile_location || {};
  const receivedAtMs = stats?._receivedAtMs ?? null;
  const cacheAgeSeconds = receivedAtMs != null ? Math.max(0, Math.round((effectiveNowMs - receivedAtMs) / 1000)) : 0;
  const lastSyncClock = receivedAtMs != null
    ? new Date(receivedAtMs).toLocaleTimeString('en-IN', { hour12: false })
    : null;

  const backendConnected = Boolean(backendOnline && stats?.backend_connected);
  const threshold = dev.offline_threshold_seconds ?? 25;
  const baseSeconds = dev.seconds_since_last_seen;
  const secondsSince = baseSeconds != null ? baseSeconds + (backendConnected ? 0 : cacheAgeSeconds) : null;
  const esp32Online = Boolean(
    backendConnected &&
      dev.esp32_online &&
      (secondsSince == null || secondsSince <= threshold)
  );
  const esp32Stale = backendConnected && !esp32Online && Boolean(dev.last_communication);

  const maxAgeSeconds = mob.max_age_seconds ?? 30;
  const mobAgeSeconds = mob.age_seconds != null ? mob.age_seconds + (backendConnected ? 0 : cacheAgeSeconds) : null;
  const mobIsFresh = Boolean(
    backendConnected &&
      mob.is_fresh &&
      (mobAgeSeconds == null || mobAgeSeconds <= maxAgeSeconds)
  );
  const mobIsUsable = Boolean(backendConnected && mob.is_usable && mobIsFresh);

  let mobBadge;
  if (!backendConnected) {
    mobBadge = mob.latitude != null && mob.longitude != null
      ? { text: 'Last Known (Cached — Backend Offline)', tone: 'warning', label: 'STALE_CACHED' }
      : { text: 'Unverified (Backend Offline)', tone: 'muted', label: 'UNVERIFIED' };
  } else if (mob.status_label === 'ACTIVE_VALID' && mobIsFresh) {
    mobBadge = { text: 'Active (Valid GPS)', tone: 'success', label: 'ACTIVE_VALID' };
  } else if (mob.status_label === 'ACTIVE_VALID' && !mobIsFresh) {
    mobBadge = { text: 'Stale Location', tone: 'warning', label: 'STALE' };
  } else if (mob.status_label === 'STALE') {
    mobBadge = { text: 'Stale Location', tone: 'warning', label: 'STALE' };
  } else if (mob.status_label === 'POOR_ACCURACY') {
    mobBadge = { text: 'Poor Accuracy (>100m)', tone: 'warning', label: 'POOR_ACCURACY' };
  } else if (mob.status_label === 'STOPPED') {
    mobBadge = { text: 'Stopped', tone: 'muted', label: 'STOPPED' };
  } else {
    mobBadge = { text: 'Unavailable / Inactive', tone: 'muted', label: 'UNAVAILABLE' };
  }

  return {
    backendConnected,
    lastSyncClock,
    cacheAgeSeconds,
    threshold,
    secondsSince,
    esp32Online,
    esp32Stale,
    mobAgeSeconds,
    maxAgeSeconds,
    mobIsFresh,
    mobIsUsable,
    mobBadge
  };
}
