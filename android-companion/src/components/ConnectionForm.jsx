import React from 'react';
import { TriangleAlert } from 'lucide-react';
import { friendlyError } from '../utils/plainLanguage';

export default function ConnectionForm({
  idPrefix,
  urlInput,
  onUrlChange,
  tokenInput,
  onTokenChange,
  onSubmit,
  isHttpsGateway,
  baseUrl,
  pairMessage
}) {
  const urlId = `${idPrefix}-url`;
  const tokenId = `${idPrefix}-token`;
  return (
    <form className="form" onSubmit={onSubmit} noValidate>
      <div className="field">
        <label htmlFor={urlId}>Gateway web address</label>
        <input
          id={urlId}
          type="url"
          className="mono"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={urlInput}
          onChange={(e) => onUrlChange(e.target.value)}
          placeholder="https://your-address.example.com"
          aria-describedby={`${urlId}-hint`}
        />
        <p className="hint" id={`${urlId}-hint`}>
          Shown on the GuardianPi dashboard. You can also paste the full link.
        </p>
      </div>

      <div className="field">
        <label htmlFor={tokenId}>Pairing code</label>
        <input
          id={tokenId}
          type="text"
          className="mono"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={tokenInput}
          onChange={(e) => onTokenChange(e.target.value)}
          placeholder="Paste the code from the dashboard"
          aria-describedby={`${tokenId}-hint`}
        />
        <p className="hint" id={`${tokenId}-hint`}>
          Not needed if the link you pasted already includes it.
        </p>
      </div>

      {!isHttpsGateway && baseUrl && (
        <div className="notice warn" role="alert">
          <TriangleAlert size={20} aria-hidden="true" />
          <span>
            This address isn&apos;t secure. Use an address that starts with https:// so the phone can connect on mobile data.
          </span>
        </div>
      )}

      {pairMessage && (
        <div className="notice danger" role="alert">
          <TriangleAlert size={20} aria-hidden="true" />
          <span>{friendlyError(pairMessage)}</span>
        </div>
      )}

      <button type="submit" className="btn btn-primary btn-block">
        Save and connect
      </button>
    </form>
  );
}
