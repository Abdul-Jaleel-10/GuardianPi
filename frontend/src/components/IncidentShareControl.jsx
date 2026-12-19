import React, { useState } from 'react';
import { Link2, Copy, Check, ExternalLink, Ban } from 'lucide-react';
import { createAccidentShareLink, revokeAccidentShareTokens } from '../services/api';

export default function IncidentShareControl({ accident }) {
  const [busy, setBusy] = useState(false);
  const [shareInfo, setShareInfo] = useState(null);
  const [copied, setCopied] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);

  const accidentId = accident?.id;
  const isCancelled = accident?.status === 'CANCELLED';

  if (!accidentId) return null;

  const resolvedUrl = shareInfo
    ? shareInfo.share_url ||
      (typeof window !== 'undefined' ? `${window.location.origin}${shareInfo.share_path}` : shareInfo.share_path)
    : '';

  const handleGenerate = async () => {
    setBusy(true);
    setCopied(false);
    setStatusMessage(null);
    try {
      const res = await createAccidentShareLink(accidentId);
      setShareInfo(res);
      if (!res.public_base_url_configured) {
        setStatusMessage({
          tone: 'warning',
          text: 'Local preview link created. Configure Trusted Public Base URL in Device Monitoring for remote mobile-data access.'
        });
      }
    } catch (err) {
      setStatusMessage({ tone: 'danger', text: err.message || 'Failed to generate secure link.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!resolvedUrl) return;
    try {
      await navigator.clipboard.writeText(resolvedUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await revokeAccidentShareTokens(accidentId);
      setShareInfo(null);
      setStatusMessage({
        tone: 'info',
        text: `Revoked ${res.revoked_count ?? 0} active shared link(s) for ${accident.incident_id}.`
      });
    } catch (err) {
      setStatusMessage({ tone: 'danger', text: err.message || 'Failed to revoke links.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.6rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy || isCancelled}
          onClick={handleGenerate}
          title={isCancelled ? 'Cancelled incidents cannot generate shared links' : 'Generate a read-only 48h incident link for this record'}
        >
          <Link2 size={13} />
          {busy ? 'Working...' : shareInfo ? 'Regenerate Secure Link' : 'Generate Secure Incident Link'}
        </button>

        {resolvedUrl && (
          <>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleCopy}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? 'Copied Link' : 'Copy Incident Link'}
            </button>
            <a
              href={resolvedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary btn-sm"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={13} />
              Open
            </a>
          </>
        )}

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={busy}
          onClick={handleRevoke}
          title="Invalidate all active shared links for this incident"
        >
          <Ban size={13} />
          Revoke Links
        </button>
      </div>

      {resolvedUrl && (
        <div
          className="mono"
          style={{
            fontSize: '0.75rem',
            color: '#38BDF8',
            background: 'var(--bg-input)',
            border: '1px solid var(--border-color)',
            borderRadius: 'var(--radius-sm)',
            padding: '0.45rem 0.65rem',
            wordBreak: 'break-all'
          }}
        >
          {resolvedUrl}
        </div>
      )}

      {statusMessage && (
        <div className={`notice-banner ${statusMessage.tone}`} style={{ fontSize: '0.75rem' }}>
          {statusMessage.text}
        </div>
      )}
    </div>
  );
}
