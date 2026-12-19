import React, { useCallback, useState } from 'react';
import { Check, Copy, ExternalLink, RefreshCw, Link2, RotateCcw, ShieldCheck, Trash2, FlaskConical, PhoneCall } from 'lucide-react';
import { Banner, Dialog, Pill } from '../ui';
import ConfigTabs from './ConfigTabs';
import { checkPublicBaseUrl, savePublicBaseUrl, generateTestShareLink } from '../../services/api';
import { copyText, isHttpsUrl, maskPairingLink, maskShareLink, clockFromMs } from './format';
import { timeAgo } from '../../utils/labels';
import { formatDateTimeString } from '../../utils/formatters';

const TABS = [
  { id: 'pairing', label: 'Pairing' },
  { id: 'gateway', label: 'Gateway and public URL' },
  { id: 'calling', label: 'Emergency contact and calling' },
  { id: 'testing', label: 'Testing' }
];

function ConfirmDialog({ title, onCancel, onConfirm, confirmLabel, danger = false, busy = false, children, labelledBy }) {
  return (
    <Dialog
      title={title}
      labelledBy={labelledBy}
      onClose={onCancel}
      footer={(
        <>
          <button type="button" className="btn btn-secondary" data-autofocus onClick={onCancel}>Cancel</button>
          <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy} onClick={onConfirm}>{confirmLabel}</button>
        </>
      )}
    >
      {children}
    </Dialog>
  );
}

function Row({ label, children, note }) {
  return (
    <div className="dv-row">
      <dt>{label}</dt>
      <dd>{children}{note && <span className="dv-row-note">{note}</span>}</dd>
    </div>
  );
}

/** Plain-language outcome of a public URL check, with when it ran. */
export function VerifyResult({ verify, stale }) {
  if (!verify) return <p className="hint">The public URL has not been checked on this page yet.</p>;
  const when = `${clockFromMs(verify.at)}`;
  let tone = 'warn';
  let text;
  if (verify.configured === false) {
    text = 'No public URL is saved, so there is nothing to check.';
  } else if (verify.reachable) {
    tone = 'ok';
    text = `The public address reached the restricted gateway (HTTP ${verify.status_code ?? 200}). The tunnel and the gateway both answered.`;
  } else {
    tone = 'bad';
    text = `The public address did not reach the gateway.${verify.status_code ? ` It answered HTTP ${verify.status_code}.` : ''}${verify.error ? ` ${verify.error}` : ''} The check cannot say whether the tunnel or the gateway is at fault.`;
  }
  return (
    <Banner tone={tone}>
      <b>Checked at {when}.</b> {text}{stale ? ' This result is older than the current setting or the backend is unreachable.' : ''}
    </Banner>
  );
}

export default function ConfigCenter({ ctx, verify, setVerify, tunnelUrl, setTunnelUrl }) {
  const { stats, isRemote, busy, handlers, nowMs, backendOnline } = ctx;
  const mob = stats?.mobile_location || {};

  const [tab, setTab] = useState('pairing');
  const [copied, setCopied] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [publicInput, setPublicInput] = useState('');
  const [publicBusy, setPublicBusy] = useState(false);
  const [publicNote, setPublicNote] = useState(null);
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [testError, setTestError] = useState(null);
  const [copiedShare, setCopiedShare] = useState(false);

  // Stable callbacks: the shared Dialog re-runs its focus effect whenever onClose changes identity.
  const closeRotate = useCallback(() => setRotateOpen(false), []);
  const closeClear = useCallback(() => setClearOpen(false), []);

  const companionPath = mob.companion_path || '';
  const base = tunnelUrl.trim().replace(/\/+$/, '');
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const phoneLink = companionPath ? `${base || origin}${companionPath}` : '';

  const copyLink = async () => {
    if (!phoneLink) return;
    if (await copyText(phoneLink)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } else {
      window.prompt('Copy the phone link:', phoneLink);
    }
  };

  const confirmRotate = async () => {
    await handlers.rotateToken();
    setRotateOpen(false);
  };

  const candidate = (publicInput || tunnelUrl || '').trim();

  const save = async () => {
    setPublicBusy(true);
    setPublicNote(null);
    try {
      const res = await savePublicBaseUrl(candidate);
      if (res.configured) {
        setVerify({ configured: true, public_base_url: res.public_base_url, reachable: Boolean(res.reachability?.reachable), status_code: res.reachability?.status_code ?? null, error: res.reachability?.error ?? null, at: Date.now() });
        setPublicNote({ tone: 'ok', text: `Saved. Incident links in text messages will use ${res.public_base_url}.` });
      } else {
        setVerify(null);
        setPublicNote({ tone: 'warn', text: 'Cleared. Text messages will go out with a map link only.' });
      }
      setPublicInput('');
      handlers.refresh(true);
    } catch (err) {
      setPublicNote({ tone: 'bad', text: err.message });
    } finally {
      setPublicBusy(false);
    }
  };

  const clearSaved = async () => {
    setPublicBusy(true);
    setPublicNote(null);
    try {
      await savePublicBaseUrl('');
      setVerify(null);
      setPublicNote({ tone: 'warn', text: 'Cleared. Text messages will go out with a map link only.' });
      handlers.refresh(true);
    } catch (err) {
      setPublicNote({ tone: 'bad', text: err.message });
    } finally {
      setPublicBusy(false);
      setClearOpen(false);
    }
  };

  const verifyNow = async () => {
    setPublicBusy(true);
    setPublicNote(null);
    try {
      const res = await checkPublicBaseUrl();
      setVerify({ ...res, at: Date.now() });
    } catch (err) {
      setPublicNote({ tone: 'bad', text: err.message });
    } finally {
      setPublicBusy(false);
    }
  };

  const makeTestLink = async () => {
    setTestBusy(true);
    setTestError(null);
    setCopiedShare(false);
    try {
      setTestResult(await generateTestShareLink());
    } catch (err) {
      setTestError(err.message);
    } finally {
      setTestBusy(false);
    }
  };

  const shareTarget = testResult ? (testResult.share_url || testResult.share_path || '') : '';
  const fullShare = shareTarget && shareTarget.startsWith('/') ? `${origin}${shareTarget}` : shareTarget;

  const verifyStale = Boolean(verify) && (!backendOnline || (mob.public_base_url !== undefined && (verify.public_base_url || '') !== (mob.public_base_url || '')));

  // ---- Calling status (non-sensitive, exposed in both scopes) ----------------------------------
  const perm = String(mob.android_call_permission || 'unknown').toLowerCase();
  const permLabel = perm === 'granted' ? 'Granted' : perm === 'denied' ? 'Denied' : 'Not reported yet';
  const issues = [];
  if (stats) {
    if (mob.server_auto_call_enabled === false) issues.push('Automatic calling is switched off on the server.');
    if (mob.device_auto_call_enabled === false) issues.push('Automatic calling is switched off in the phone app.');
    if (perm !== 'granted') issues.push('The phone has not reported that it may place calls.');
    if (mob.android_sim_ready === false) issues.push('The phone reports that its SIM is not ready.');
    if (mob.android_sim_ready == null) issues.push('The phone has not reported SIM readiness.');
  }
  const callReady = Boolean(stats) && issues.length === 0 && Boolean(mob.auto_call_enabled);
  const lastPoll = mob.last_call_poll_at;

  const calling = (
    <div className="dv-pane">
      <div className="dv-pane-head">
        <PhoneCall size={18} aria-hidden="true" />
        <div>
          <h3>Emergency contact and automatic calling</h3>
          <p className="hint">Read-only. These settings live on the phone and the server; this dashboard only reports them.</p>
        </div>
      </div>
      {!stats ? (
        <Banner>No reading from the backend yet.</Banner>
      ) : (
        <>
          {!backendOnline && <Banner tone="warn">The backend is unreachable. These are the last cached readings and cannot be verified.</Banner>}
          <dl className="dv-rows">
            <Row label="Emergency contact" note="The contact number is configured in the Android companion. It is not sent to this dashboard, so it is never shown here.">
              <Pill>Configured on the phone</Pill>
            </Row>
            <Row label="Automatic calling" note={callReady ? 'Everything the phone reports is in place. This does not prove a call will be answered.' : issues[0]}>
              {callReady ? <Pill tone="ok" dot>Ready</Pill> : <Pill tone="warn" dot>Not ready</Pill>}
            </Row>
            <Row label="Server setting">{mob.server_auto_call_enabled == null ? <Pill>Not reported</Pill> : mob.server_auto_call_enabled ? <Pill tone="ok">On</Pill> : <Pill tone="bad">Off</Pill>}</Row>
            <Row label="Phone app setting">{mob.device_auto_call_enabled == null ? <Pill>Not reported</Pill> : mob.device_auto_call_enabled ? <Pill tone="ok">On</Pill> : <Pill tone="bad">Off</Pill>}</Row>
            <Row label="Call permission on the phone">{<Pill tone={perm === 'granted' ? 'ok' : perm === 'denied' ? 'bad' : ''}>{permLabel}</Pill>}</Row>
            <Row label="SIM ready">{mob.android_sim_ready == null ? <Pill>Not reported</Pill> : mob.android_sim_ready ? <Pill tone="ok">Yes</Pill> : <Pill tone="bad">No</Pill>}</Row>
            <Row label="Last call-request check" note="The phone asks the backend for pending call requests about every 3 seconds while the app is running.">
              {lastPoll ? <><span className="mono">{formatDateTimeString(lastPoll)}</span> <span className="muted">({timeAgo(lastPoll, nowMs)})</span></> : <span className="muted">Never</span>}
            </Row>
            <Row label="Call request lifetime">{mob.call_expiry_seconds != null ? <span className="mono">{mob.call_expiry_seconds} s</span> : <span className="muted">Not reported</span>}</Row>
          </dl>
          <p className="hint">Text-message sending is configured on the server. Whether Twilio is set up is not exposed to this dashboard.</p>
        </>
      )}
    </div>
  );

  if (isRemote) {
    return (
      <section className="card dv-config" aria-labelledby="dv-config-title">
        <div className="card-head">
          <h2 id="dv-config-title">Configuration</h2>
          <Pill>Remote view</Pill>
        </div>
        <div className="card-body stack">
          <Banner tone="info" icon={ShieldCheck}>
            Pairing, the public web address and testing tools are only available on the computer that runs GuardianPi. Pairing codes, phone links and internal settings are never sent to the remote view.
          </Banner>
          {calling}
        </div>
      </section>
    );
  }

  const pairing = (
    <div className="dv-pane">
      <div className="dv-pane-head">
        <Link2 size={18} aria-hidden="true" />
        <div>
          <h3>Pair the rider&apos;s phone</h3>
          <p className="hint">The phone opens a link that carries a secret pairing code. Only share it with the rider&apos;s phone.</p>
        </div>
      </div>
      <ol className="dv-steps">
        <li><b>Start the gateway and tunnel</b> on this computer, then paste the tunnel address below.</li>
        <li><b>Copy the phone link</b> and open it on the rider&apos;s phone, or use the Android companion app.</li>
        <li>On the phone, tap <b>Start sharing</b>. The Android companion card above turns Online when GPS arrives.</li>
      </ol>
      <div className="field">
        <label className="label" htmlFor="dv-tunnel">Gateway address (tunnel base URL)</label>
        <input id="dv-tunnel" className="input mono" type="url" inputMode="url" autoComplete="off" placeholder="https://your-tunnel.trycloudflare.com" value={tunnelUrl} onChange={(e) => setTunnelUrl(e.target.value)} />
        {tunnelUrl.trim() && !isHttpsUrl(tunnelUrl) ? (
          <span className="hint dv-warn-text">Phones need a secure (https) address to share their location.</span>
        ) : (
          <span className="hint">Optional. Leave empty to use this computer&apos;s address, which only works on the same network.</span>
        )}
      </div>
      <div className="field">
        <span className="label" id="dv-phone-link-label">Phone link</span>
        <div className="dv-linkbox mono" aria-labelledby="dv-phone-link-label">{phoneLink ? maskPairingLink(phoneLink) : 'Unavailable until the backend responds'}</div>
        <span className="hint">The pairing code is hidden on screen. Copying gives the full link.</span>
      </div>
      <div className="row-wrap">
        <button type="button" className="btn btn-primary" disabled={!phoneLink} onClick={copyLink}>
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />} {copied ? 'Copied' : 'Copy phone link'}
        </button>
        <button type="button" className="btn btn-secondary" disabled={!companionPath} onClick={() => window.open(companionPath, '_blank', 'noopener,noreferrer')}>
          Preview phone page <ExternalLink size={15} aria-hidden="true" />
        </button>
        <button type="button" className="btn btn-ghost" disabled={busy || !stats} onClick={() => setRotateOpen(true)}>
          <RotateCcw size={16} aria-hidden="true" /> Make a new pairing code
        </button>
      </div>
      {rotateOpen && (
        <ConfirmDialog
          title="Make a new pairing code?"
          labelledBy="dv-rotate-title"
          onCancel={closeRotate}
          onConfirm={confirmRotate}
          confirmLabel="Make new code"
          danger
          busy={busy}
        >
          <p>The phone that is paired now will be <b>disconnected</b> and its link will stop working. Location sharing from it stops until you pair it again with the new link.</p>
          <p style={{ marginTop: 10 }}>Do this if the phone link was shared by mistake or the phone is lost. If a crash is being handled right now, wait until it is closed.</p>
        </ConfirmDialog>
      )}
    </div>
  );

  const gateway = (
    <div className="dv-pane">
      <div className="dv-pane-head">
        <ShieldCheck size={18} aria-hidden="true" />
        <div>
          <h3>Gateway and public web address</h3>
          <p className="hint">The text message carries a link so family and responders can open the incident on mobile data. That link needs a public address.</p>
        </div>
      </div>
      <dl className="dv-rows">
        <Row label="Saved public URL">
          {mob.public_base_url_configured == null ? <span className="muted">Not shown</span> : mob.public_base_url_configured ? <><Pill tone="ok" dot>Saved</Pill> <span className="mono dv-url">{mob.public_base_url}</span></> : <Pill tone="warn" dot>Not set</Pill>}
        </Row>
        <Row label="Companion gateway port">{mob.companion_gateway_port != null ? <span className="mono">{mob.companion_gateway_port}</span> : <span className="muted">Not reported</span>}</Row>
      </dl>
      <div className="field">
        <label className="label" htmlFor="dv-gw">Gateway address (tunnel base URL)</label>
        <input id="dv-gw" className="input mono" type="url" inputMode="url" autoComplete="off" placeholder="https://your-tunnel.trycloudflare.com" value={tunnelUrl} onChange={(e) => setTunnelUrl(e.target.value)} />
        <span className="hint">The same address used for the phone link on the Pairing tab.</span>
      </div>
      <div className="field">
        <label className="label" htmlFor="dv-pub">Trusted public base URL</label>
        <input id="dv-pub" className="input mono" type="url" inputMode="url" autoComplete="off" placeholder={mob.public_base_url || tunnelUrl || 'https://your-tunnel.trycloudflare.com'} value={publicInput} onChange={(e) => setPublicInput(e.target.value)} />
        <span className="hint">Only the https address, with no path. If left empty, the gateway address above is used.</span>
      </div>
      <div className="row-wrap">
        <button type="button" className="btn btn-primary" disabled={publicBusy || !candidate} onClick={save}>Save public URL</button>
        <button type="button" className="btn btn-secondary" disabled={publicBusy} onClick={verifyNow}>
          <RefreshCw size={16} className={publicBusy ? 'spin' : ''} aria-hidden="true" /> Verify public URL
        </button>
        <button type="button" className="btn btn-ghost" disabled={publicBusy || !mob.public_base_url_configured} onClick={() => setClearOpen(true)}>
          <Trash2 size={16} aria-hidden="true" /> Clear saved URL
        </button>
      </div>
      {publicNote && <Banner tone={publicNote.tone}>{publicNote.text}</Banner>}
      <VerifyResult verify={verify} stale={verifyStale} />
      <p className="hint">The check runs from the GuardianPi computer and asks the public address for the gateway health page. Without a public URL, text messages are sent with a map link only.</p>
      {clearOpen && (
        <ConfirmDialog
          title="Clear the saved public URL?"
          labelledBy="dv-clear-title"
          onCancel={closeClear}
          onConfirm={clearSaved}
          confirmLabel="Clear URL"
          danger
          busy={publicBusy}
        >
          <p>Emergency text messages will no longer include an incident link. They will still carry the map link.</p>
        </ConfirmDialog>
      )}
    </div>
  );

  const hw = Boolean(stats?.hardware_evidence_test_mode);
  const sup = Boolean(stats?.sms_test_suppressed);
  const testEnabled = Boolean(mob.share_link_test_enabled);

  const testing = (
    <div className="dv-pane">
      <div className="dv-pane-head">
        <FlaskConical size={18} aria-hidden="true" />
        <div>
          <h3>Testing</h3>
          <p className="hint">Credit-free ways to check the incident link without sending a message or placing a call.</p>
        </div>
      </div>
      <dl className="dv-rows">
        <Row
          label="Hardware evidence test mode"
          note={hw ? 'Real hardware crashes keep their evidence, GPS snapshot and secure link, but text messages and automatic calls are suppressed.' : 'Off. A real crash follows the normal emergency flow.'}
        >
          {hw ? <Pill tone="warn" dot>On</Pill> : <Pill>Off</Pill>}
        </Row>
        <Row
          label="Text messages"
          note={sup ? (hw ? 'Suppressed because of hardware evidence test mode.' : 'Suppressed by the call-workflow test option. Call requests are still created.') : 'No test suppression is active on this computer.'}
        >
          {sup ? <Pill tone="warn" dot>Suppressed</Pill> : <Pill>Not suppressed</Pill>}
        </Row>
        <Row label="Sample link tool" note={testEnabled ? undefined : 'Start the backend with ENABLE_SHARE_LINK_TEST=true or --enable-share-test to turn it on.'}>
          {testEnabled ? <Pill tone="ok" dot>Enabled</Pill> : <Pill>Disabled</Pill>}
        </Row>
      </dl>
      {testEnabled && (
        <div className="dv-testbox">
          <p>Create a sample incident link to see what family and responders will see. No message is sent and no call is placed. It does add a clearly marked test incident record to the database.</p>
          <div>
            <button type="button" className="btn btn-secondary" disabled={testBusy} onClick={makeTestLink}>
              <Link2 size={16} aria-hidden="true" /> {testBusy ? 'Creating…' : 'Create sample link'}
            </button>
          </div>
          {testError && <Banner tone="bad">{testError}</Banner>}
          {testResult && (
            <div className="dv-testresult" aria-live="polite">
              <div className="between row-wrap">
                <span>Incident <b className="mono">{testResult.incident_id}</b></span>
                <span className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={async () => {
                      if (await copyText(fullShare)) {
                        setCopiedShare(true);
                        setTimeout(() => setCopiedShare(false), 2400);
                      }
                    }}
                  >
                    {copiedShare ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copiedShare ? 'Copied' : 'Copy link'}
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.open(shareTarget, '_blank', 'noopener,noreferrer')}>
                    <ExternalLink size={14} aria-hidden="true" /> Open
                  </button>
                </span>
              </div>
              <div className="dv-linkbox mono">{maskShareLink(fullShare)}</div>
              <ul className="dv-testmeta">
                {testResult.expires_at && <li>Expires {formatDateTimeString(testResult.expires_at)}</li>}
                {testResult.sms_metrics && <li>Message preview: {testResult.sms_metrics.body_length ?? testResult.sms_metrics.char_count ?? 0} characters, about {testResult.sms_metrics.estimated_segments} segment(s) on a trial account</li>}
                {!testResult.share_url && <li>No public URL is saved, so only a local path was created.</li>}
                {testResult.notice && <li>{testResult.notice}</li>}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <section className="card dv-config" aria-labelledby="dv-config-title">
      <div className="card-head">
        <div>
          <h2 id="dv-config-title">Configuration center</h2>
          <div className="sub">Local controls for this computer</div>
        </div>
        <Pill tone="info">Local only</Pill>
      </div>
      <div className="dv-config-body">
        <ConfigTabs idBase="dv-cfg" tabs={TABS} value={tab} onChange={setTab} label="Configuration sections">
          {{ pairing, gateway, calling, testing }}
        </ConfigTabs>
      </div>
    </section>
  );
}
