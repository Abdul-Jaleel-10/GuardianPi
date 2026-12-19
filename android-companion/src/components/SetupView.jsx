import React from 'react';
import { LogoMark } from './Brand';
import MotorcycleArt from './MotorcycleArt';
import ConnectionForm from './ConnectionForm';

export default function SetupView({
  urlInput,
  onUrlChange,
  tokenInput,
  onTokenChange,
  onSubmit,
  isHttpsGateway,
  baseUrl,
  pairMessage
}) {
  return (
    <div className="app app-setup">
      <header className="splash">
        <LogoMark size={64} tone="light" />
        <p className="splash-name">
          Guardian<b>Pi</b>
        </p>
        <p className="splash-sub">Intelligent Motorcycle Safety &amp; Emergency Response</p>
        <p className="splash-tag">Every Ride. Protected.</p>
        <MotorcycleArt tone="dark" className="splash-art" />
      </header>

      <main className="page" aria-labelledby="setup-title">
        <div>
          <h1 id="setup-title" className="page-title">
            Pair this phone
          </h1>
          <p className="lead">Connect once. After that, safety monitoring runs on its own.</p>
        </div>

        <ol className="steps">
          <li>
            <span className="step-num" aria-hidden="true">1</span>
            <span>On the GuardianPi dashboard, open Device monitoring and copy the web address and pairing code.</span>
          </li>
          <li>
            <span className="step-num" aria-hidden="true">2</span>
            <span>Paste them below, then tap Save and connect.</span>
          </li>
        </ol>

        {baseUrl && (
          <p className="notice warn" role="status">
            <span>Add the pairing code to finish setting up.</span>
          </p>
        )}

        <section className="card" aria-label="Connection">
          <ConnectionForm
            idPrefix="setup"
            urlInput={urlInput}
            onUrlChange={onUrlChange}
            tokenInput={tokenInput}
            onTokenChange={onTokenChange}
            onSubmit={onSubmit}
            isHttpsGateway={isHttpsGateway}
            baseUrl={baseUrl}
            pairMessage={pairMessage}
          />
        </section>

        <p className="quiet">
          <span className="quiet-rule" aria-hidden="true" />
          Please don&apos;t use this app while riding.
        </p>
      </main>
    </div>
  );
}
