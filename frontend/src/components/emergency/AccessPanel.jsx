import React, { useState } from 'react';
import { Link2, Copy, Check, Ban, Lock } from 'lucide-react';
import { createAccidentShareLink, revokeAccidentShareTokens } from '../../services/api';

/** Read-only incident link for family and responders. Local operators only. */
export default function AccessPanel({ acc, disabled }) {
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(null);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState(null);
  const cancelled = acc.status === 'CANCELLED';

  const url = info ? info.share_url || `${window.location.origin}${info.share_path}` : '';

  const create = async () => {
    setBusy(true); setCopied(false); setNote(null);
    try {
      const res = await createAccidentShareLink(acc.id);
      setInfo(res);
      if (!res.public_base_url_configured) {
        setNote({ tone: 'warn', text: 'This link only opens on this network. Add a public web address in Setup so it works on mobile data.' });
      }
    } catch (err) {
      setNote({ tone: 'bad', text: err.message || 'Could not create the link.' });
    } finally { setBusy(false); }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch { setCopied(false); }
  };

  const revoke = async () => {
    setBusy(true); setNote(null);
    try {
      const res = await revokeAccidentShareTokens(acc.id);
      setInfo(null);
      setNote({ tone: 'info', text: `Turned off ${res.revoked_count ?? 0} link${res.revoked_count === 1 ? '' : 's'}. Anyone holding an old link will see it is no longer available.` });
    } catch (err) {
      setNote({ tone: 'bad', text: err.message || 'Could not turn off the links.' });
    } finally { setBusy(false); }
  };

  return (
    <section className="em-sec em-access" aria-labelledby="em-access-title">
      <div className="em-sec-head">
        <h3 id="em-access-title"><Lock size={15} aria-hidden="true" /> Secure incident access</h3>
      </div>
      <p className="em-note-line">
        A read-only page with the location, photos and what has been done, for the emergency contact or a responder. Links expire after 48 hours and can be turned off.
      </p>
      <div className="row-wrap">
        <button type="button" className="btn btn-secondary btn-sm" onClick={create} disabled={busy || disabled || cancelled}>
          <Link2 size={14} aria-hidden="true" /> {info ? 'Create a new link' : 'Create share link'}
        </button>
        {url && (
          <button type="button" className="btn btn-primary btn-sm" onClick={copy}>
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? 'Copied' : 'Copy link'}
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={revoke} disabled={busy || disabled}>
          <Ban size={14} aria-hidden="true" /> Turn off links
        </button>
      </div>
      {cancelled && <p className="hint">Links are not available for a cancelled alert.</p>}
      {url && <input className="input id em-link-input" readOnly value={url} aria-label="Share link" onFocus={(e) => e.target.select()} />}
      {note && <div className={`banner ${note.tone}`} role={note.tone === 'bad' ? 'alert' : 'status'}><span>{note.text}</span></div>}
    </section>
  );
}
