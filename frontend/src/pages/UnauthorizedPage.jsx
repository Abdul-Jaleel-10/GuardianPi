import React from 'react';
import { LogIn } from 'lucide-react';
import { Banner, Brand } from '../components/ui';

export default function UnauthorizedPage({ message, onGoToLogin }) {
  return (
    <main className="center-page">
      <div className="center-card stack">
        <div style={{ textAlign: 'center' }}><Brand /></div>
        <section className="card card-pad stack">
          <h1 style={{ fontSize: '1.4rem' }}>Sign in to continue</h1>
          <Banner tone="warn">{message || 'Only the rider or operator can open this dashboard and its crash photos.'}</Banner>
          <button type="button" className="btn btn-primary btn-lg btn-block" onClick={onGoToLogin}>
            <LogIn size={18} aria-hidden="true" /> Go to sign in
          </button>
        </section>
      </div>
    </main>
  );
}
