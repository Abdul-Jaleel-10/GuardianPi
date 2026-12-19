import React, { useState } from 'react';
import { MessageSquare, PhoneCall, CheckCircle2, AlertTriangle, Clock, MinusCircle, RefreshCw } from 'lucide-react';
import { callState, messageState } from '../../utils/labels';
import { maskSensitiveText } from '../../utils/formatters';
import { verifyAccidentSms } from '../../services/api';
import { fullStamp } from './model';

function ToneIcon({ tone }) {
  if (tone === 'ok') return <CheckCircle2 size={13} aria-hidden="true" />;
  if (tone === 'bad') return <AlertTriangle size={13} aria-hidden="true" />;
  if (tone === 'warn' || tone === 'info') return <Clock size={13} aria-hidden="true" />;
  return <MinusCircle size={13} aria-hidden="true" />;
}

function Channel({ icon: Lead, title, state, stamp, extra, action }) {
  return (
    <li className="em-channel">
      <span className={`em-channel-icon ${state.tone === 'info' ? 'warn' : state.tone}`} aria-hidden="true"><Lead size={16} /></span>
      <div className="em-channel-main">
        <div className="em-channel-top">
          <span className="em-channel-title">{title}</span>
          <span className={`pill ${state.tone}`}><ToneIcon tone={state.tone} /> {state.label}</span>
        </div>
        {state.note && <p className="em-channel-note">{state.note}</p>}
        {(stamp || extra) && <p className="em-channel-meta">{stamp}{stamp && extra ? ' · ' : ''}{extra}</p>}
        {action}
      </div>
    </li>
  );
}

/** Text message and SIM call to the emergency contact, in plain language. */
export default function CommsPanel({ acc, afterCheck, disabled }) {
  const [checking, setChecking] = useState(false);
  const msg = messageState(acc);
  const call = callState(acc);
  const canRecheck = Boolean(acc.sms_sid) && (acc.sms_status === 'SUBMITTED' || acc.sms_status === 'FAILED');

  const recheck = async () => {
    setChecking(true);
    try {
      await verifyAccidentSms(acc.id);
      await afterCheck();
    } catch {
      /* status stays as recorded */
    } finally {
      setChecking(false);
    }
  };

  const callStamp = acc.call_initiated_at ? `Started ${fullStamp(acc.call_initiated_at)}`
    : acc.call_claimed_at ? `Phone picked up ${fullStamp(acc.call_claimed_at)}`
      : acc.call_requested_at ? `Requested ${fullStamp(acc.call_requested_at)}` : null;

  return (
    <section className="em-sec" aria-labelledby="em-comms-title">
      <div className="em-sec-head"><h3 id="em-comms-title">Emergency communication</h3></div>
      <ul className="em-channels">
        <Channel
          icon={MessageSquare}
          title="Text message"
          state={msg}
          stamp={acc.sms_dispatched_at ? `Submitted ${fullStamp(acc.sms_dispatched_at)}` : null}
          extra={acc.sms_status === 'FAILED' && acc.sms_error ? maskSensitiveText(acc.sms_error) : null}
          action={canRecheck && (
            <button type="button" className="btn btn-ghost btn-sm em-recheck" onClick={recheck} disabled={checking || disabled}>
              <RefreshCw size={13} aria-hidden="true" className={checking ? 'spin' : ''} /> {checking ? 'Checking' : 'Check delivery again'}
            </button>
          )}
        />
        <Channel
          icon={PhoneCall}
          title="SIM call"
          state={call}
          stamp={callStamp}
          extra={acc.call_recipient_masked ? `To ${acc.call_recipient_masked}` : null}
        />
      </ul>
      {acc.call_error && ['CALL_BLOCKED', 'FAILED', 'PERMISSION_UNAVAILABLE', 'USER_INTERACTION_REQUIRED'].includes((acc.call_status || '').toUpperCase()) && (
        <p className="em-channel-meta em-call-error">{maskSensitiveText(acc.call_error)}</p>
      )}
    </section>
  );
}
