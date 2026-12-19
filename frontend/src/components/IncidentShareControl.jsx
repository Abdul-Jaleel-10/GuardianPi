import React, { useState } from 'react';
import { Link2, Copy, Check, Ban } from 'lucide-react';
import { createAccidentShareLink, revokeAccidentShareTokens } from '../services/api';
import { Banner } from './ui';

/** Create, copy or turn off the read-only page family and responders can open. */
export default function IncidentShareControl({ accident }) {
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(null);
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState(null);

  const id = accident?.id;
  if (!id) return null;
  const cancelled = accident?.status === 'CANCELLED';

  const url = info
    ? info.share_url || (typeof window !== 'undefined' ? `${window.location.origin}${info.share_path}` : info.share_path)
    : '';

  const create = async () => {
    setBusy(true);
    setCopied(false);
    setNote(null);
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
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  const revoke = async () => {
    setBusy(true);
    setNote(null);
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
    <div className="stack-sm">
      <p className="hint">A read-only page with the location, photos and what has been done. It expires after 48 hours.</p>
      <div className="row-wrap">
        <button type="button" className="btn btn-secondary btn-sm" onClick={create} disabled={busy || cancelled}>
          <Link2 size={14} aria-hidden="true" /> {info ? 'Create a new link' : 'Create share link'}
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
      {url && <input className="input id" readOnly value={url} aria-label="Share link" onFocus={(e) => e.target.select()} />}
      {note && <Banner tone={note.tone}>{note.text}</Banner>}
    </div>
  );
}
