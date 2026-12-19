import React from 'react';
import { MessageSquare, PhoneCall, CheckCircle2, Clock, AlertTriangle, MinusCircle } from 'lucide-react';
import { callState, messageState } from '../utils/labels';

function StateIcon({ tone }) {
  if (tone === 'ok') return <CheckCircle2 size={13} aria-hidden="true" />;
  if (tone === 'bad') return <AlertTriangle size={13} aria-hidden="true" />;
  if (tone === 'warn' || tone === 'info') return <Clock size={13} aria-hidden="true" />;
  return <MinusCircle size={13} aria-hidden="true" />;
}

function Step({ icon: Lead, title, state, onRecheck, rechecking }) {
  return (
    <li className="step">
      <span className={`step-icon ${state.tone === 'info' ? 'warn' : state.tone}`} aria-hidden="true">
        <Lead size={16} />
      </span>
      <div className="grow">
        <div className="row between" style={{ alignItems: 'flex-start' }}>
          <span className="step-title">{title}</span>
          <span className={`pill ${state.tone}`}>
            <StateIcon tone={state.tone} /> {state.label}
          </span>
        </div>
        {state.note && <div className="step-note">{state.note}</div>}
        {onRecheck && (
          <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 4, paddingLeft: 0 }} onClick={onRecheck} disabled={rechecking}>
            {rechecking ? 'Checking…' : 'Check again'}
          </button>
        )}
      </div>
    </li>
  );
}

/** "What has GuardianPi done?" — the text message and the phone call, in plain words. */
export default function EmergencyCallCard({ accident, onRecheckMessage, rechecking, bare = false }) {
  const msg = messageState(accident);
  const call = callState(accident);
  const canRecheck = accident?.sms_sid && (accident.sms_status === 'SUBMITTED' || accident.sms_status === 'FAILED');
  const list = (
    <ul className="steps" style={{ listStyle: 'none' }}>
      <Step icon={MessageSquare} title="Text message to the emergency contact" state={msg} onRecheck={canRecheck ? onRecheckMessage : null} rechecking={rechecking} />
      <Step icon={PhoneCall} title="Phone call to the emergency contact" state={call} />
    </ul>
  );
  if (bare) return list;
  return (
    <section className="card" aria-labelledby="sent-title">
      <div className="card-head"><h3 id="sent-title">What GuardianPi has done</h3></div>
      <div className="card-body">{list}</div>
    </section>
  );
}
