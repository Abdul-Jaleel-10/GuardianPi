// Builds the emergency response timeline from what was actually recorded:
// real event_logs rows (detail.timeline) first, accident columns as a fallback.
// A stage appears only when there is evidence for it, or when its absence is
// itself a recorded fact (for example "delivery not yet confirmed").
import { maskSensitiveText, parseServerTimestamp } from '../../utils/formatters';
import { locationState } from '../../utils/labels';
import { FRAME_TARGET, num, sourceInfo, triggerLabel } from './model';

const ORDER = [
  'detected', 'telemetry', 'evidence', 'gps', 'window_start', 'window_end', 'sms_attempt', 'sms_outcome',
  'call_request', 'call_progress', 'ack', 'assist', 'resolved'
];

const clean = (text) => maskSensitiveText(text || '');

/** "Operator manually acknowledged GPI-...: note" -> "note" */
function noteFrom(description) {
  const text = clean(description);
  const i = text.indexOf(': ');
  if (i < 0) return '';
  return text.slice(i + 2).replace(/\.$/, '').trim();
}

export function buildStages(acc, timeline, images) {
  if (!acc) return [];
  const logs = timeline || [];
  const ofType = (types) => logs.filter((l) => types.includes(l.event_type));
  const firstOf = (types) => ofType(types)[0] || null;
  const lastOf = (types) => ofType(types).slice(-1)[0] || null;
  const out = [];
  const add = (stage) => out.push({ state: 'done', ...stage });

  const src = sourceInfo(acc);
  const detectLog = firstOf(['ACCIDENT_DETECTED']);
  const detectTs = detectLog?.timestamp || acc.timestamp;

  // 1. Accident detected
  add({
    key: 'detected', order: 0, ts: detectTs, tone: src.key === 'sim' ? 'demo' : 'alert',
    title: src.key === 'sim' ? 'Demo crash started' : src.key === 'legacy' ? 'Incident recorded from an image upload' : 'Accident detected',
    detail: src.key === 'hw'
      ? (triggerLabel(acc.trigger_reason) || 'Impact detected on the motorcycle unit')
      : src.key === 'sim' ? 'Created by the demo tool. Nothing real is sent for it.' : 'No sensor readings were recorded for this incident.'
  });

  // 2. Sensor telemetry (stored with the detection record, there is no separate event)
  const g = num(acc.accel_g, 2);
  if (g != null) {
    const bits = [`${g} g peak`];
    if (num(acc.gyro_dps, 0) != null) bits.push(`${num(acc.gyro_dps, 0)} °/s rotation`);
    if (num(acc.tilt_deg, 0) != null) bits.push(`tilt ${num(acc.tilt_deg, 0)}° from baseline`);
    add({ key: 'telemetry', order: 1, ts: detectTs, title: 'Sensor telemetry recorded', detail: bits.join(' · ') });
  }

  // 3. Evidence captured
  const frames = (images?.length ?? acc.images_count ?? 0);
  const imageLogs = ofType(['IMAGE_UPLOADED']);
  const lastFrameTs = imageLogs.length ? imageLogs[imageLogs.length - 1].timestamp : images?.[images.length - 1]?.timestamp;
  if (frames > 0 && lastFrameTs) {
    add({
      key: 'evidence', order: 2, ts: lastFrameTs, title: 'Evidence captured',
      detail: `${frames} of ${FRAME_TARGET} frames stored${frames < FRAME_TARGET ? '. Some frames did not arrive.' : ''}`
    });
  } else if (frames === 0 && src.key === 'hw') {
    add({ key: 'evidence', order: 2, ts: null, after: 'detected', state: 'off', title: 'Evidence frames', detail: 'Not recorded. No camera frames have arrived.' });
  }

  // 3b. AI severity triage events
  const sevEvents = ofType([
    'SEVERITY_ANALYSIS_STARTED', 'SEVERITY_CLASSIFIED', 'SEVERITY_SENSOR_FLOOR_APPLIED',
    'SEVERITY_HIGH_FAST_TRACK', 'SEVERITY_FAILED_FALLBACK', 'SEVERITY_OVERRIDDEN'
  ]);
  sevEvents.forEach((l, i) => {
    const base = { key: `severity_${l.id ?? i}`, order: 3.5, ts: l.timestamp };
    if (l.event_type === 'SEVERITY_ANALYSIS_STARTED') {
      add({ ...base, title: 'Severity analysis started', detail: clean(l.description) });
    } else if (l.event_type === 'SEVERITY_HIGH_FAST_TRACK') {
      add({ ...base, state: 'bad', tone: 'bad', title: '15-second wait skipped (HIGH severity)', detail: clean(l.description) });
    } else if (l.event_type === 'SEVERITY_SENSOR_FLOOR_APPLIED') {
      add({ ...base, state: 'bad', tone: 'bad', title: 'Sensor safety floor enforced HIGH', detail: clean(l.description) });
    } else if (l.event_type === 'SEVERITY_FAILED_FALLBACK') {
      add({ ...base, state: 'warn', tone: 'warn', title: 'Severity check failed (fail-safe HIGH)', detail: clean(l.description) });
    } else if (l.event_type === 'SEVERITY_OVERRIDDEN') {
      add({ ...base, state: 'info', tone: 'info', title: 'Severity manually overridden', detail: clean(l.description) });
    } else {
      add({ ...base, tone: l.status === 'danger' ? 'bad' : 'warn', title: 'Severity classified', detail: clean(l.description) });
    }
  });

  // 4. GPS snapshot
  const gpsLog = firstOf(['LOCATION_SNAPSHOT', 'LOCATION_LAST_KNOWN', 'LOCATION_UNAVAILABLE', 'LOCATION_FALLBACK']);
  if (gpsLog) {
    const loc = locationState(acc);
    const t = gpsLog.event_type;
    const acc_m = acc.location_accuracy_m != null ? `accurate to about ${Math.round(Number(acc.location_accuracy_m))} m` : null;
    add({
      key: 'gps', order: 3, ts: gpsLog.timestamp,
      tone: t === 'LOCATION_UNAVAILABLE' ? 'bad' : t === 'LOCATION_LAST_KNOWN' ? 'warn' : '',
      state: t === 'LOCATION_UNAVAILABLE' ? 'bad' : t === 'LOCATION_LAST_KNOWN' ? 'warn' : 'done',
      title: t === 'LOCATION_SNAPSHOT' ? 'GPS snapshot stored'
        : t === 'LOCATION_LAST_KNOWN' ? 'Last known position stored'
          : t === 'LOCATION_UNAVAILABLE' ? 'No GPS position available'
            : 'Fixed reference position attached',
      detail: t === 'LOCATION_SNAPSHOT' ? (acc_m ? `Live phone GPS, ${acc_m}` : 'Live phone GPS')
        : t === 'LOCATION_LAST_KNOWN' ? 'The phone was not sending GPS at impact. The rider may have moved.'
          : t === 'LOCATION_UNAVAILABLE' ? 'Contact the rider directly.'
            : loc.note
    });
  }

  // 5. Cancellation window started
  const windowStart = firstOf(['SMS_COUNTDOWN_STARTED']);
  const windowEnd = firstOf(['CANCEL_WINDOW_EXPIRED', 'ALERT_CANCELLED', 'SOS_IMMEDIATE_TRIGGERED']);
  if (windowStart) {
    add({
      key: 'window_start', order: 4, ts: windowStart.timestamp, title: 'Cancellation window started',
      detail: 'Time for the rider to cancel a false alarm'
    });
  }

  // 6. Window completed or alert cancelled
  if (windowEnd || acc.cancelled_at) {
    const type = windowEnd?.event_type || 'ALERT_CANCELLED';
    const ts = windowEnd?.timestamp || acc.cancelled_at;
    if (type === 'CANCEL_WINDOW_EXPIRED') {
      add({ key: 'window_end', order: 5, ts, title: 'Cancellation window completed', detail: 'No cancellation was received.' });
    } else if (type === 'SOS_IMMEDIATE_TRIGGERED') {
      add({ key: 'window_end', order: 5, ts, tone: 'alert', title: 'Help requested without waiting', detail: 'An operator sent the emergency message before the window ended.' });
    } else {
      add({ key: 'window_end', order: 5, ts, tone: 'info', title: 'Alert cancelled as a false alarm', detail: 'No emergency message or call was sent. Photos and readings were kept.' });
    }
  } else if (acc.status === 'ACTIVE' && acc.sms_status === 'PENDING' && windowStart) {
    add({ key: 'window_end', order: 5, ts: null, after: 'window_start', state: 'pending', title: 'Cancellation window open', detail: 'The emergency message goes out when it ends.' });
  }

  // 7. Emergency SMS attempted
  const smsLog = firstOf(['SMS_SUBMITTED', 'SMS_SENT', 'SMS_FAILED', 'SMS_SKIPPED_SIMULATION', 'SMS_SKIPPED_TEST_MODE', 'SMS_INTERRUPTED']);
  if (smsLog) {
    const t = smsLog.event_type;
    const base = { key: 'sms_attempt', order: 6, ts: smsLog.timestamp };
    if (t === 'SMS_SUBMITTED' || t === 'SMS_SENT') add({ ...base, title: 'Emergency text message submitted', detail: 'Handed to the messaging service for the emergency contact.' });
    else if (t === 'SMS_FAILED') add({ ...base, state: 'bad', tone: 'bad', title: 'Emergency text message failed', detail: clean(acc.sms_error) || 'The text message could not be sent.' });
    else if (t === 'SMS_SKIPPED_SIMULATION') add({ ...base, state: 'off', title: 'Text message not sent (demo)', detail: 'Demo incidents never send real messages.' });
    else if (t === 'SMS_SKIPPED_TEST_MODE') add({ ...base, state: 'off', title: 'Text message not sent (test mode)', detail: 'Messages are switched off in test mode.' });
    else add({ ...base, state: 'warn', tone: 'warn', title: 'Text message interrupted', detail: clean(smsLog.description) });
  } else if (acc.sms_dispatched_at && ['SUBMITTED', 'DELIVERED', 'FAILED'].includes(acc.sms_status)) {
    add({ key: 'sms_attempt', order: 6, ts: acc.sms_dispatched_at, title: 'Emergency text message submitted', detail: 'Handed to the messaging service for the emergency contact.' });
  }

  // 8. SMS delivery outcome
  const delivered = firstOf(['SMS_DELIVERED']);
  const deliveryFailed = firstOf(['SMS_DELIVERY_FAILED']);
  if (delivered) add({ key: 'sms_outcome', order: 7, ts: delivered.timestamp, tone: 'ok', state: 'ok', title: 'Text message delivered', detail: 'Delivery was confirmed by the messaging service.' });
  else if (deliveryFailed) add({ key: 'sms_outcome', order: 7, ts: deliveryFailed.timestamp, tone: 'bad', state: 'bad', title: 'Text message not delivered', detail: clean(acc.sms_error) || 'The messaging service reported a failure.' });
  else if (acc.sms_status === 'SUBMITTED' || acc.sms_status === 'DISPATCHING') {
    add({ key: 'sms_outcome', order: 7, ts: null, after: 'sms_attempt', state: 'pending', title: 'Delivery not yet confirmed', detail: 'Waiting for the messaging service to report back.' });
  }

  // 9. SIM call requested
  const callReq = firstOf(['CALL_REQUEST_CREATED', 'CALL_SKIPPED_SIMULATION', 'CALL_SKIPPED_TEST_MODE', 'CALL_DISABLED']);
  if (callReq) {
    const t = callReq.event_type;
    const base = { key: 'call_request', order: 8, ts: callReq.timestamp };
    if (t === 'CALL_REQUEST_CREATED') add({ ...base, title: "SIM call requested from the rider's phone", detail: acc.call_recipient_masked ? `Emergency contact ${acc.call_recipient_masked}` : 'Queued for the companion app.' });
    else if (t === 'CALL_DISABLED') add({ ...base, state: 'off', title: 'Automatic call is off', detail: 'Switched off in the phone app.' });
    else add({ ...base, state: 'off', title: t === 'CALL_SKIPPED_SIMULATION' ? 'Call not placed (demo)' : 'Call not placed (test mode)', detail: 'No real call is made in this mode.' });
  } else if (acc.call_requested_at && acc.call_request_id) {
    add({ key: 'call_request', order: 8, ts: acc.call_requested_at, title: "SIM call requested from the rider's phone", detail: acc.call_recipient_masked ? `Emergency contact ${acc.call_recipient_masked}` : 'Queued for the companion app.' });
  }

  // 10. SIM call progress. Every recorded step is listed; "answered" is never claimed.
  const callEvents = ofType([
    'CALL_REQUEST_CLAIMED', 'CALL_USER_INTERACTION_REQUIRED', 'CALL_NOTIFICATION_TAPPED', 'CALL_INITIATED',
    'CALL_BLOCKED', 'CALL_PERMISSION_UNAVAILABLE', 'CALL_FAILED', 'CALL_EXPIRED'
  ]);
  callEvents.forEach((l, i) => {
    const base = { key: `call_progress_${l.id ?? i}`, order: 9, ts: l.timestamp };
    switch (l.event_type) {
      case 'CALL_REQUEST_CLAIMED': add({ ...base, title: "Rider's phone picked up the call request", detail: 'The companion app is preparing the call.' }); break;
      case 'CALL_USER_INTERACTION_REQUIRED': add({ ...base, state: 'warn', tone: 'warn', title: 'Phone needs a tap to place the call', detail: 'The phone is locked. A tap-to-call notification was posted.' }); break;
      case 'CALL_NOTIFICATION_TAPPED': add({ ...base, title: 'Call notification tapped on the phone', detail: 'Someone tapped the GuardianPi notification.' }); break;
      case 'CALL_INITIATED': add({ ...base, state: 'ok', tone: 'ok', title: 'SIM call started on the rider\u2019s phone', detail: 'Whether the call was answered is not recorded.' }); break;
      case 'CALL_BLOCKED': add({ ...base, state: 'bad', tone: 'bad', title: 'Android blocked the automatic call', detail: clean(acc.call_error) || 'Contact the emergency contact directly.' }); break;
      case 'CALL_PERMISSION_UNAVAILABLE': add({ ...base, state: 'bad', tone: 'bad', title: 'Phone lacks call permission', detail: clean(acc.call_error) || 'The companion app cannot place calls.' }); break;
      case 'CALL_FAILED': add({ ...base, state: 'bad', tone: 'bad', title: 'Call could not be started', detail: clean(acc.call_error) || clean(l.description) }); break;
      default: add({ ...base, state: 'warn', tone: 'warn', title: 'Call request expired', detail: "The rider's phone did not place the call in time." });
    }
  });
  if (!callEvents.length && acc.call_initiated_at) {
    add({ key: 'call_progress_field', order: 9, ts: acc.call_initiated_at, state: 'ok', tone: 'ok', title: 'SIM call started on the rider\u2019s phone', detail: 'Whether the call was answered is not recorded.' });
  }

  // 11-13. Operator steps
  const ackLog = firstOf(['OPERATOR_ACKNOWLEDGED']);
  if (ackLog || acc.acknowledged_at) {
    const note = ackLog ? noteFrom(ackLog.description) : '';
    add({ key: 'ack', order: 10, ts: ackLog?.timestamp || acc.acknowledged_at, tone: 'info', title: 'Incident acknowledged', detail: note ? `\u201C${note}\u201D` : 'Seen by an operator.' });
  }
  const assistLog = lastOf(['ASSISTANCE_ARRANGED']);
  if (assistLog || acc.assistance_arranged_at) {
    const note = assistLog ? noteFrom(assistLog.description) : '';
    add({
      key: 'assist', order: 11, ts: assistLog?.timestamp || acc.assistance_arranged_at, tone: 'info', title: 'Assistance recorded as arranged',
      detail: `${note ? `\u201C${note}\u201D. ` : ''}Logged by an operator. GuardianPi does not dispatch anyone.`
    });
  }
  const resLog = lastOf(['ACCIDENT_RESOLVED']);
  if (resLog || acc.resolved_at) {
    const note = resLog ? noteFrom(resLog.description) : '';
    add({ key: 'resolved', order: 12, ts: resLog?.timestamp || acc.resolved_at, tone: 'ok', state: 'ok', title: 'Incident resolved', detail: note ? `\u201C${note}\u201D` : 'Closed by an operator.' });
  }

  // Chronological, ties broken by the order of the response stages. Open stages follow the stage they wait on.
  const tsByKey = {};
  out.forEach((s) => { if (s.ts) tsByKey[s.key] = s.ts; });
  const at = (s) => {
    const ts = s.ts || (s.after ? tsByKey[s.after] : null);
    return ts ? (parseServerTimestamp(ts)?.getTime() ?? Infinity) : Infinity;
  };
  return out
    .map((s, i) => ({ ...s, _i: i, _ms: at(s) }))
    .sort((a, b) => a._ms - b._ms || a.order - b.order || a._i - b._i)
    .map(({ _i, _ms, ...rest }) => rest);
}

export { ORDER as STAGE_ORDER };
