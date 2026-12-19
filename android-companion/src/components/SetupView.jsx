import React from 'react';
import AppHeader from './AppHeader';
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
    <div className="app">
      <AppHeader chip={null} />
      <main className="page" aria-labelledby="setup-title">
        <h1 id="setup-title" className="page-title">
          Set up GuardianPi
        </h1>
        <p className="lead">Connect this phone once. After that, protection runs on its own.</p>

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

        <section className="section" aria-label="Connection">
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
      </main>
    </div>
  );
}
