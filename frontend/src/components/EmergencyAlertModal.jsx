import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck, Siren } from 'lucide-react';
import { parseServerTimestamp } from '../utils/formatters';
import { fmtG, isDemo, locationState, placeName } from '../utils/labels';

const WINDOW_SECONDS = 15;
const R = 76;
const C = 2 * Math.PI * R;

export default function EmergencyAlertModal({ alertAccident, serverReceivedAtMs, onCancelAlert, onSendSos, busy }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const dialogRef = useRef(null);

  const pending = Boolean(alertAccident && alertAccident.sms_status === 'PENDING' && alertAccident.status === 'ACTIVE');

  useEffect(() => {
    if (!pending) return undefined;
    const t = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(t);
  }, [pending]);

  useEffect(() => {
    if (!pending) return undefined;
    // Move focus into the alert without landing on a button, so a stray Enter or Space
    // cannot cancel a real emergency. Keep Tab inside the alert.
    const previous = document.activeElement;
    dialogRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') e.preventDefault();
      if (e.key === 'Tab' && dialogRef.current) {
        const items = dialogRef.current.querySelectorAll('button:not(:disabled)');
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === dialogRef.current)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [pending]);

  if (!pending) return null;

  const deadline = parseServerTimestamp(alertAccident.cancel_deadline);
  const serverNow = parseServerTimestamp(alertAccident.server_time);
  let secondsLeft = alertAccident.remaining_cancel_seconds ?? 0;
  if (deadline && serverNow && serverReceivedAtMs) {
    const offset = serverNow.getTime() - serverReceivedAtMs;
    secondsLeft = Math.max(0, Math.ceil((deadline.getTime() - (nowMs + offset)) / 1000));
  }
  const ratio = Math.max(0, Math.min(1, secondsLeft / WINDOW_SECONDS));
  const impact = fmtG(alertAccident.accel_g);
  const loc = locationState(alertAccident);
  const demo = isDemo(alertAccident);

  return (
    <div className="scrim" role="presentation">
      <div ref={dialogRef} tabIndex={-1} className="dialog alert" role="alertdialog" aria-modal="true" aria-labelledby="alert-title" aria-describedby="alert-desc">
        <div className="dialog-body" style={{ paddingTop: 24, textAlign: 'center' }}>
          <div className="row" style={{ justifyContent: 'center', color: 'var(--danger-text)', fontWeight: 650 }}>
            <Siren size={20} aria-hidden="true" />
            <span>{demo ? 'Demo crash detected' : 'Crash detected'}</span>
          </div>
          <h2 id="alert-title" style={{ fontSize: '1.5rem', marginTop: 4 }}>Is the rider safe?</h2>
          <p id="alert-desc" style={{ color: 'var(--text-2)', marginTop: 4 }}>
            {impact ? `Impact of ${impact}` : 'Impact detected'}
            {placeName(alertAccident) ? ` near ${placeName(alertAccident)}` : ''}.
          </p>

          <div className="countdown" role="timer" aria-label={`${secondsLeft} seconds left to cancel`}>
            <svg width="168" height="168" viewBox="0 0 168 168" aria-hidden="true">
              <circle cx="84" cy="84" r={R} fill="none" stroke="#fde4e1" strokeWidth="10" />
              <circle
                cx="84" cy="84" r={R} fill="none" stroke="#d92d20" strokeWidth="10" strokeLinecap="round"
                strokeDasharray={C} strokeDashoffset={C * (1 - ratio)}
                style={{ transition: 'stroke-dashoffset 0.3s linear' }}
              />
            </svg>
            <div className="countdown-num">
              <b>{secondsLeft}</b>
              <span>seconds left</span>
            </div>
          </div>

          <p style={{ color: 'var(--text-2)', marginBottom: 20 }}>
            {demo
              ? 'This is a demo. When the time runs out nothing real is sent.'
              : 'When the time runs out, GuardianPi texts and calls the emergency contact.'}
          </p>

          <div className="alert-actions">
            <button type="button" className="btn btn-safe btn-lg" disabled={busy} onClick={() => onCancelAlert(alertAccident.id)}>
              <ShieldCheck size={20} aria-hidden="true" />
              I&apos;m safe, cancel
            </button>
            <button type="button" className="btn btn-danger btn-lg" disabled={busy} onClick={() => onSendSos(alertAccident.id)}>
              Send help now
            </button>
          </div>

          {!loc.hasCoords && (
            <p className="hint" style={{ marginTop: 14 }}>No GPS position is available for this crash.</p>
          )}
        </div>
      </div>
    </div>
  );
}
