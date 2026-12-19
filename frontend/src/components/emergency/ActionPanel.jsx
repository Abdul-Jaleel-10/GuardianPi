import React, { useCallback, useState } from 'react';
import { CheckCircle2, Eye, HandHelping, ShieldCheck, Siren, WifiOff, StickyNote } from 'lucide-react';
import { Dialog } from '../ui';
import { isDemo } from '../../utils/labels';
import { maskSensitiveText } from '../../utils/formatters';
import CountdownBanner from './CountdownBanner';
import { actionPlan, fullStamp, sigOf } from './model';

const PRIMARY = {
  acknowledge: {
    title: 'Acknowledge this incident',
    helper: 'Tell the team this incident is being handled. It is logged with your note, if you add one.',
    label: 'Acknowledge incident', icon: Eye, cls: 'btn-primary'
  },
  assist: {
    title: 'Record that assistance is arranged',
    helper: 'Use this after you have contacted the rider, a hospital or an ambulance. It only updates the log. GuardianPi does not dispatch anyone.',
    label: 'Record assistance arranged', icon: HandHelping, cls: 'btn-primary'
  },
  resolve: {
    title: 'Resolve once the rider is safe',
    helper: 'Closing removes the incident from the active queue. The photos, readings and timeline are kept.',
    label: 'Resolve incident', icon: CheckCircle2, cls: 'btn-safe'
  }
};

const SECONDARY_LABEL = { assist: 'Record assistance arranged', resolve: 'Resolve incident' };

/** The one prominent next step, quieter secondary actions, the response note, and confirmations. */
export default function ActionPanel({
  acc, ctx, note, onNote, afterAction, serverReceivedAtMs
}) {
  const [confirm, setConfirm] = useState(null);
  const plan = actionPlan(acc);
  const { handlers } = ctx;
  const offline = !ctx.backendOnline;
  const locked = ctx.busy || offline;
  const demo = isDemo(acc);
  const closeConfirm = useCallback(() => setConfirm(null), []);

  // A confirmation for something that is no longer possible must not stay open.
  const shown = (confirm === 'resolve' && plan.mode === 'work') || ((confirm === 'cancel' || confirm === 'sos') && plan.mode === 'window')
    ? confirm : null;

  const run = async (fn) => {
    const before = sigOf(acc);
    // Keep showing this incident after it changes state, so the outcome is visible.
    ctx.selection.setEmergencyId(acc.id);
    await fn();
    const fresh = await afterAction();
    // Handlers swallow errors into a toast. Only clear the note when the incident really moved on.
    if (fresh && sigOf(fresh) !== before) onNote('');
  };

  const doAction = (kind) => {
    const id = acc.id;
    if (kind === 'acknowledge') return run(() => handlers.acknowledge(id, note));
    if (kind === 'assist') return run(() => handlers.assist(id, note));
    if (kind === 'resolve') return run(() => handlers.resolve(id, note));
    if (kind === 'cancel') return run(() => handlers.cancelAlert(id));
    return run(() => handlers.sendSos(id));
  };

  const confirmThen = (kind) => {
    setConfirm(null);
    doAction(kind);
  };

  if (plan.mode === 'closed') {
    const resolved = acc.status === 'RESOLVED' || acc.response_status === 'RESOLVED';
    const when = resolved ? acc.resolved_at : acc.cancelled_at;
    return (
      <section className="em-closed" aria-label="Incident outcome">
        <ShieldCheck size={18} aria-hidden="true" />
        <div>
          <b>{resolved ? 'This incident is resolved.' : 'This alert was cancelled as a false alarm.'}</b>
          <span>
            {when ? ` ${fullStamp(when)}.` : ''}{' '}
            {resolved ? 'No further action is needed. The record is kept.' : 'No emergency message or call was sent. Photos and readings were kept.'}
          </span>
          {acc.operator_notes && <p className="em-saved-note"><StickyNote size={13} aria-hidden="true" /> {maskSensitiveText(acc.operator_notes)}</p>}
        </div>
        <button type="button" className="btn btn-secondary btn-sm em-closed-done" onClick={() => ctx.selection.setEmergencyId(null)}>Close view</button>
      </section>
    );
  }

  return (
    <>
      {offline && (
        <div className="banner warn" role="status">
          <WifiOff size={16} aria-hidden="true" />
          <span>The server cannot be reached, so actions are paused. What you see is the last information received.</span>
        </div>
      )}

      {plan.mode === 'window' && (
        <CountdownBanner
          acc={acc}
          serverReceivedAtMs={serverReceivedAtMs}
          disabled={locked}
          onCancel={() => setConfirm('cancel')}
          onSendSos={() => setConfirm('sos')}
        />
      )}

      {acc.call_status === 'SKIPPED_SEVERITY' && plan.mode === 'work' && (
        <div className="banner info" role="status">
          <Siren size={16} aria-hidden="true" />
          <span>Automatic SIM call was skipped for MEDIUM severity. Override to HIGH in Severity assessment below if urgent escalation is needed.</span>
        </div>
      )}

      {plan.mode === 'work' && (() => {
        const p = PRIMARY[plan.primary];
        const Icon = p.icon;
        const urgent = plan.primary === 'acknowledge' && !demo;
        return (
          <section className={`em-next ${urgent ? 'is-urgent' : ''}`} aria-labelledby="em-next-title">
            <div className="em-next-main">
              <div className="em-eyebrow">Next step</div>
              <h3 id="em-next-title">{p.title}</h3>
              <p>{p.helper}</p>
            </div>
            <div className="em-next-actions">
              <button
                type="button"
                className={`btn btn-lg ${p.cls}`}
                disabled={locked}
                onClick={() => (plan.primary === 'resolve' ? setConfirm('resolve') : doAction(plan.primary))}
              >
                <Icon size={18} aria-hidden="true" /> {p.label}
              </button>
              {plan.secondary.length > 0 && (
                <div className="em-secondary">
                  <span className="em-secondary-label">Or</span>
                  {plan.secondary.map((k) => (
                    <button
                      key={k}
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={locked}
                      onClick={() => (k === 'resolve' ? setConfirm('resolve') : doAction(k))}
                    >
                      {SECONDARY_LABEL[k]}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="em-note">
              <label className="label" htmlFor="em-note-input">Response note <span className="muted">(optional)</span></label>
              <textarea
                id="em-note-input"
                className="textarea"
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => onNote(e.target.value)}
                placeholder="For example: spoke to the rider, walking and conscious."
                aria-describedby="em-note-hint"
              />
              <p className="hint" id="em-note-hint">
                Saved with the next step you take. The latest note replaces the previous one.
                {acc.operator_notes ? '' : ' Nothing is saved until then.'}
              </p>
              {acc.operator_notes && (
                <p className="em-saved-note"><StickyNote size={13} aria-hidden="true" /> <span><b>Saved note:</b> {maskSensitiveText(acc.operator_notes)}</span></p>
              )}
            </div>
          </section>
        );
      })()}

      {shown === 'cancel' && (
        <Dialog
          title="Cancel this alert as a false alarm?"
          onClose={closeConfirm}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" data-autofocus onClick={closeConfirm}>Keep the alert</button>
              <button type="button" className="btn btn-safe" disabled={locked} onClick={() => confirmThen('cancel')}>
                <ShieldCheck size={16} aria-hidden="true" /> Yes, cancel alert
              </button>
            </>
          )}
        >
          <p>
            No text message or call will be sent. The photos and sensor readings are kept in the record.
            Only cancel if you know the rider is safe.
          </p>
        </Dialog>
      )}

      {shown === 'sos' && (
        <Dialog
          title="Send help now?"
          onClose={closeConfirm}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" data-autofocus onClick={closeConfirm}>Back</button>
              <button type="button" className="btn btn-danger" disabled={locked} onClick={() => confirmThen('sos')}>
                <Siren size={16} aria-hidden="true" /> Send now
              </button>
            </>
          )}
        >
          <p>
            {demo
              ? 'This is a demo incident, so nothing real is sent.'
              : 'GuardianPi will text the emergency contact and ask the rider\u2019s phone to place a call now, without waiting for the countdown to finish.'}
          </p>
        </Dialog>
      )}

      {shown === 'resolve' && (
        <Dialog
          title="Resolve this incident?"
          onClose={closeConfirm}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={closeConfirm}>Not yet</button>
              <button type="button" className="btn btn-safe" data-autofocus disabled={locked} onClick={() => confirmThen('resolve')}>
                <CheckCircle2 size={16} aria-hidden="true" /> Resolve incident
              </button>
            </>
          )}
        >
          <p>Use this once the rider is safe or the case has been handed over. The incident leaves the active queue and cannot be reopened here. The record is kept.</p>
          {note.trim() && <p className="em-confirm-note"><b>Note to save:</b> {note.trim()}</p>}
        </Dialog>
      )}
    </>
  );
}
