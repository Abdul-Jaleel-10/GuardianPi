import React, { useEffect, useState } from 'react';
import { ShieldCheck, Siren, FlaskConical } from 'lucide-react';
import { parseServerTimestamp } from '../../utils/formatters';
import { isDemo } from '../../utils/labels';

const WINDOW_SECONDS = 15;

/** Seconds left, computed the same way as the global alert so both always agree. */
function secondsLeftFor(acc, serverReceivedAtMs, nowMs) {
  const deadline = parseServerTimestamp(acc.cancel_deadline);
  const serverNow = parseServerTimestamp(acc.server_time);
  if (deadline && serverNow && serverReceivedAtMs) {
    const offset = serverNow.getTime() - serverReceivedAtMs;
    return Math.max(0, Math.ceil((deadline.getTime() - (nowMs + offset)) / 1000));
  }
  return acc.remaining_cancel_seconds ?? 0;
}

/** Inline cancel-window banner. It owns its 250 ms clock so only this block re-renders. */
export default function CountdownBanner({ acc, serverReceivedAtMs, disabled, onCancel, onSendSos }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  const left = secondsLeftFor(acc, serverReceivedAtMs, nowMs);
  const ratio = Math.max(0, Math.min(1, left / WINDOW_SECONDS));
  const demo = isDemo(acc);

  return (
    <section className="em-window" aria-labelledby="em-window-title">
      <div className="em-window-clock" role="timer" aria-label={`${left} seconds left to cancel`}>
        <b className="num">{left}</b>
        <span>{left === 1 ? 'second' : 'seconds'}</span>
      </div>
      <div className="em-window-body">
        <h3 id="em-window-title"><Siren size={16} aria-hidden="true" /> {left > 0 ? 'Cancellation window open' : 'Sending the emergency message'}</h3>
        <p>
          {demo
            ? 'This is a demo. When the time runs out nothing real is sent.'
            : left > 0
              ? 'If nobody cancels, GuardianPi texts the emergency contact and asks the rider\u2019s phone to place a call when the clock reaches zero.'
              : 'The window has ended. The status below updates in a moment.'}
        </p>
        <div className="em-window-bar" aria-hidden="true"><i style={{ transform: `scaleX(${ratio})` }} /></div>
      </div>
      <div className="em-window-actions">
        <button type="button" className="btn btn-safe btn-lg" disabled={disabled || left === 0} onClick={onCancel}>
          <ShieldCheck size={18} aria-hidden="true" /> I&apos;m safe, cancel alert
        </button>
        <button type="button" className="btn btn-danger btn-lg" disabled={disabled || left === 0} onClick={onSendSos}>
          {demo ? <FlaskConical size={18} aria-hidden="true" /> : <Siren size={18} aria-hidden="true" />} Send help now
        </button>
      </div>
    </section>
  );
}
