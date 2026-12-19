import React from 'react';
import { ShieldAlert, Lock, LogIn } from 'lucide-react';

export default function UnauthorizedPage({ message, onGoToLogin }) {
  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'var(--bg-main)',
        color: 'var(--text-primary)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1.25rem'
      }}
    >
      <div className="card" style={{ maxWidth: '460px', width: '100%', padding: '1.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.9rem' }}>
          <div className="brand-mark">
            <ShieldAlert size={20} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: '1.05rem' }}>Unauthorized Access</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>GuardianPi 2.0 • Scope B Protection</div>
          </div>
        </div>

        <div className="notice-banner danger" style={{ marginBottom: '1rem', fontSize: '0.82rem' }}>
          <Lock size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>
            {message || 'You must sign in as the authorized rider or operator to access the GuardianPi monitoring dashboard and accident evidence.'}
          </span>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={onGoToLogin}
          style={{ width: '100%', justifyContent: 'center' }}
        >
          <LogIn size={15} />
          Go to Operator Login
        </button>
      </div>
    </div>
  );
}
