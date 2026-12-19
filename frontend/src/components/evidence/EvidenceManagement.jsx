import React, { useEffect, useRef, useState } from 'react';
import { Link2, Copy, Check, Ban, Download, FileText, Lock } from 'lucide-react';
import { createAccidentShareLink, revokeAccidentShareTokens, getImageUrl } from '../../services/api';
import { Banner } from '../ui';
import { downloadFile, frameFileName } from './evidenceModel';

/** Secure incident link: create, copy, turn off. Same calls as the earlier dashboard, new layout. */
function ShareLinks({ acc }) {
  const id = acc.id;
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(null);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const cancelled = acc.status === 'CANCELLED';
  const url = info ? info.share_url || `${window.location.origin}${info.share_path}` : '';

  const create = async () => {
    setBusy(true); setCopied(false); setNote(null);
    try {
      const res = await createAccidentShareLink(id);
      setInfo(res);
      if (!res.public_base_url_configured) {
        setNote({ tone: 'warn', text: 'This link only works on this network. Add a public web address in Setup so it opens on mobile data.' });
      }
    } catch (err) {
      setNote({ tone: 'bad', text: err.message || 'Could not create the link.' });
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
      setNote({ tone: 'warn', text: 'Could not copy automatically. Select the link below and copy it.' });
    }
  };

  const revoke = async () => {
    setBusy(true); setNote(null);
    try {
      const res = await revokeAccidentShareTokens(id);
      setInfo(null);
      setNote({ tone: 'info', text: `Turned off ${res.revoked_count ?? 0} link${res.revoked_count === 1 ? '' : 's'}. Anyone with an old link will see that it is no longer available.` });
    } catch (err) {
      setNote({ tone: 'bad', text: err.message || 'Could not turn off the links.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bb-mgmt-block">
      <h3><Link2 size={15} aria-hidden="true" /> Secure incident link</h3>
      <p className="hint">A read-only page with the location, photos and what has been done. It expires automatically (48 hours by default) and can be turned off sooner.</p>
      <div className="row-wrap">
        <button type="button" className="btn btn-secondary btn-sm" onClick={create} disabled={busy || cancelled}>
          <Link2 size={14} aria-hidden="true" /> {info ? 'Create a new link' : 'Create secure link'}
        </button>
        {url && (
          <button type="button" className="btn btn-primary btn-sm" onClick={copy}>
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? 'Copied' : 'Copy link'}
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={revoke} disabled={busy}>
          <Ban size={14} aria-hidden="true" /> Turn off links
        </button>
      </div>
      {cancelled && <p className="hint">Links cannot be created for a cancelled incident.</p>}
      {url && (
        <>
          <label className="sr-only" htmlFor="bb-share-url">Secure incident link</label>
          <input id="bb-share-url" className="input id" readOnly value={url} onFocus={(e) => e.target.select()} />
        </>
      )}
      <div aria-live="polite">{note && <Banner tone={note.tone}>{note.text}</Banner>}</div>
    </div>
  );
}

/** Evidence controls: report and frame downloads for everyone who can see the record; secure links on the local dashboard only. */
export default function EvidenceManagement({ acc, frames, missing, onPrint, busyPrint, canShare = true }) {
  const available = frames.filter((f) => f.image && !missing[f.image.filename]);
  const [queued, setQueued] = useState(false);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);

  const downloadAll = async () => {
    setQueued(true);
    stop.current = false;
    for (const f of available) {
      if (stop.current) break;
      downloadFile(getImageUrl(f.image.filename), frameFileName(acc, f.image, f.n));
      // Browsers throttle bursts of downloads; a short gap keeps every file.
      await new Promise((r) => setTimeout(r, 450));
    }
    setQueued(false);
  };

  return (
    <section className="bb-mgmt" aria-labelledby="bb-mgmt-title">
      <div className="bb-sec-head">
        <h2 id="bb-mgmt-title"><Lock size={16} aria-hidden="true" /> Secure evidence management</h2>
        <span className="hint">{canShare ? 'Secure links are created on this computer only' : 'Secure links are managed on the local dashboard'}</span>
      </div>
      <div className="bb-mgmt-grid">
        <div className="bb-mgmt-block">
          <h3><FileText size={15} aria-hidden="true" /> Accident report</h3>
          <p className="hint">An A4 report with the sensor snapshot, evidence frames, communication history and timeline. Choose Save as PDF in the print window.</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={onPrint} disabled={busyPrint}>
            <FileText size={14} aria-hidden="true" /> Print / Save PDF report
          </button>
        </div>

        <div className="bb-mgmt-block">
          <h3><Download size={15} aria-hidden="true" /> Download evidence</h3>
          <p className="hint">{available.length} of {frames.length} frame slots have a file you can download.</p>
          <div className="row-wrap">
            {frames.map((f) => {
              const ok = f.image && !missing[f.image.filename];
              return (
                <button key={f.n} type="button" className="btn btn-secondary btn-sm bb-dl-chip" disabled={!ok}
                  onClick={() => downloadFile(getImageUrl(f.image.filename), frameFileName(acc, f.image, f.n))}
                  aria-label={ok ? `Download frame ${f.n}` : `Frame ${f.n} is not available`}>
                  <span className="mono">{f.n}</span>
                </button>
              );
            })}
            <button type="button" className="btn btn-ghost btn-sm" onClick={downloadAll} disabled={available.length === 0 || queued}>
              <Download size={14} aria-hidden="true" /> {queued ? 'Downloading…' : `Download all (${available.length} file${available.length === 1 ? '' : 's'})`}
            </button>
          </div>
          {available.length > 1 && <p className="hint">Your browser may ask permission to save several files.</p>}
        </div>

        {canShare && <ShareLinks key={acc.id} acc={acc} />}
      </div>
    </section>
  );
}
