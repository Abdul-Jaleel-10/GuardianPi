import React, { useState } from 'react';
import { Check, Copy, ExternalLink, RefreshCw, Link2 } from 'lucide-react';
import { Banner, Pill } from '../components/ui';
import { SystemHealth } from './LivePage';
import { evaluateLiveDeviceSnapshot, formatRelativeAge, getRssiQuality } from '../utils/formatters';
import { savePublicBaseUrl, checkPublicBaseUrl, generateTestShareLink } from '../services/api';

function Availability({ value }) {
  if (value === true) return <Pill tone="ok">Working</Pill>;
  if (value === false) return <Pill tone="bad">Not working</Pill>;
  return <Pill>Not reported</Pill>;
}

export default function SetupPage({ stats, backendOnline, nowMs, isRemote, busy, onRotatePairingToken }) {
  const live = evaluateLiveDeviceSnapshot(stats, backendOnline, nowMs);
  const dev = stats?.device_status || {};
  const mob = stats?.mobile_location || {};
  const rssi = getRssiQuality(dev.wifi_rssi);

  const [tunnel, setTunnel] = useState('');
  const [copied, setCopied] = useState(false);
  const [publicInput, setPublicInput] = useState('');
  const [publicBusy, setPublicBusy] = useState(false);
  const [publicNote, setPublicNote] = useState(null);
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [testError, setTestError] = useState(null);

  const companionPath = mob.companion_path || '/location-companion';
  const base = tunnel.trim().replace(/\/+$/, '');
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const phoneLink = `${base || origin}${companionPath}`;

  const copy = async (text, set) => {
    try {
      await navigator.clipboard.writeText(text);
      set(true);
      setTimeout(() => set(false), 2200);
    } catch {
      window.prompt('Copy this link:', text);
    }
  };

  const save = async () => {
    const value = (publicInput || tunnel || '').trim();
    setPublicBusy(true);
    setPublicNote(null);
    try {
      const res = await savePublicBaseUrl(value);
      setPublicNote({ tone: res.configured ? 'ok' : 'warn', text: res.configured ? `Saved. Share links will use ${res.public_base_url}.` : 'Cleared. Text messages will go out without an incident link.' });
    } catch (err) {
      setPublicNote({ tone: 'bad', text: err.message });
    } finally {
      setPublicBusy(false);
    }
  };

  const check = async () => {
    setPublicBusy(true);
    setPublicNote(null);
    try {
      const res = await checkPublicBaseUrl();
      if (!res.configured) setPublicNote({ tone: 'warn', text: 'No public web address is saved yet.' });
      else if (res.reachable) setPublicNote({ tone: 'ok', text: 'The public address is reachable from the internet.' });
      else setPublicNote({ tone: 'bad', text: `The public address could not be reached. ${res.error || ''}`.trim() });
    } catch (err) {
      setPublicNote({ tone: 'bad', text: err.message });
    } finally {
      setPublicBusy(false);
    }
  };

  const makeTestLink = async () => {
    setTestBusy(true);
    setTestError(null);
    try {
      setTestResult(await generateTestShareLink());
    } catch (err) {
      setTestError(err.message);
    } finally {
      setTestBusy(false);
    }
  };

  return (
    <div className="stack-lg" style={{ maxWidth: 860 }}>
      <div className="page-head">
        <div>
          <h1>Setup</h1>
          <p>Check that everything is connected, and pair the rider&apos;s phone.</p>
        </div>
      </div>

      <section className="card" aria-labelledby="chk-title" style={{ overflow: 'hidden' }}>
        <div className="card-head"><h2 id="chk-title" style={{ fontSize: '1rem' }}>Is everything working?</h2></div>
        <SystemHealth stats={stats} live={live} />
        <details className="more" style={{ border: 0, borderTop: '1px solid var(--line)', borderRadius: 0 }}>
          <summary>Bike unit details</summary>
          <div className="more-body">
            <dl className="kv">
              <dt>Camera</dt><dd><Availability value={dev.camera_available} /></dd>
              <dt>Crash sensor</dt><dd><Availability value={dev.mpu_available} /></dd>
              <dt>Wi-Fi signal</dt><dd>{dev.wifi_rssi != null ? `${rssi.label} (${dev.wifi_rssi} dBm)` : 'Not reported'}</dd>
              <dt>Last contact</dt><dd>{dev.last_communication ? formatRelativeAge(dev.last_communication) : 'Never'}</dd>
              <dt>Last photo</dt><dd>{dev.last_image_upload ? formatRelativeAge(dev.last_image_upload) : 'Never'}</dd>
              <dt>Network address</dt><dd className="id">{dev.ip_address || 'Unknown'}</dd>
            </dl>
            <p className="hint" style={{ marginTop: 14 }}>
              The buzzer on the bike sounds for 1.5 seconds on impact. It runs on the bike itself and cannot be controlled from here.
            </p>
          </div>
        </details>
      </section>

      {isRemote ? (
        <Banner tone="info">Phone pairing and web address settings are only available on the computer that runs GuardianPi.</Banner>
      ) : (
        <>
          <section className="card" aria-labelledby="pair-title">
            <div className="card-head">
              <h2 id="pair-title" style={{ fontSize: '1rem' }}>Pair the rider&apos;s phone</h2>
              {mob.sharing_active && live.mobIsFresh ? <Pill tone="ok" dot>Phone is connected</Pill> : <Pill dot>Phone not connected</Pill>}
            </div>
            <div className="card-body stack">
              <ol className="stack-sm" style={{ paddingLeft: 20, color: 'var(--text-2)' }}>
                <li>Start the secure tunnel on this computer and paste its web address below.</li>
                <li>Copy the phone link and open it on the rider&apos;s phone.</li>
                <li>On the phone, tap <strong>Start sharing</strong>.</li>
              </ol>
              <div className="field">
                <label className="label" htmlFor="tunnel">Tunnel web address</label>
                <input id="tunnel" className="input" type="url" placeholder="https://your-tunnel.trycloudflare.com" value={tunnel} onChange={(e) => setTunnel(e.target.value)} />
                <span className="hint">Phones need a secure (https) address to share their location.</span>
              </div>
              <div className="row-wrap">
                <button type="button" className="btn btn-primary" onClick={() => copy(phoneLink, setCopied)}>
                  {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />} {copied ? 'Copied' : 'Copy phone link'}
                </button>
                <a className="btn btn-secondary" href={companionPath} target="_blank" rel="noopener noreferrer">
                  Preview phone page <ExternalLink size={15} aria-hidden="true" />
                </a>
                {onRotatePairingToken && (
                  <button type="button" className="btn btn-ghost" disabled={busy} onClick={onRotatePairingToken}>
                    <RefreshCw size={16} aria-hidden="true" /> Make a new pairing code
                  </button>
                )}
              </div>
              <p className="hint">A new pairing code disconnects any phone that is already paired.</p>
            </div>
          </section>

          <section className="card" aria-labelledby="pub-title">
            <div className="card-head">
              <h2 id="pub-title" style={{ fontSize: '1rem' }}>Public web address for incident links</h2>
              {mob.public_base_url_configured ? <Pill tone="ok" dot>Saved</Pill> : <Pill tone="warn" dot>Not set</Pill>}
            </div>
            <div className="card-body stack">
              <p className="muted">
                Text messages include a link so family and responders can see the crash on their phones. That link needs an address that works over mobile data.
                {mob.public_base_url ? <> Currently <span className="id">{mob.public_base_url}</span>.</> : ' Without one, messages are sent with a map link only.'}
              </p>
              <div className="field">
                <label className="label" htmlFor="pub">Address</label>
                <input id="pub" className="input" type="url" placeholder={mob.public_base_url || tunnel || 'https://your-tunnel.trycloudflare.com'} value={publicInput} onChange={(e) => setPublicInput(e.target.value)} />
              </div>
              <div className="row-wrap">
                <button type="button" className="btn btn-primary" disabled={publicBusy} onClick={save}>Save address</button>
                <button type="button" className="btn btn-secondary" disabled={publicBusy} onClick={check}>Check it works</button>
              </div>
              {publicNote && <Banner tone={publicNote.tone}>{publicNote.text}</Banner>}
            </div>
          </section>

          {mob.share_link_test_enabled && (
            <details className="more">
              <summary>Testing tools</summary>
              <div className="more-body stack">
                <p className="muted">Make a sample incident link to see what family and responders will see. No message is sent and no call is placed.</p>
                <div><button type="button" className="btn btn-secondary" disabled={testBusy} onClick={makeTestLink}><Link2 size={16} aria-hidden="true" /> {testBusy ? 'Creating…' : 'Create sample link'}</button></div>
                {testError && <Banner tone="bad">{testError}</Banner>}
                {testResult && (
                  <div className="stack-sm">
                    <input className="input id" readOnly value={testResult.share_url || testResult.share_path} aria-label="Sample link" onFocus={(e) => e.target.select()} />
                    <a className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }} href={testResult.share_url || testResult.share_path} target="_blank" rel="noopener noreferrer">Open sample <ExternalLink size={14} aria-hidden="true" /></a>
                  </div>
                )}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}
