import React from 'react';
import { LogIn, LockKeyhole, TriangleAlert } from 'lucide-react';
import AuthShell from './AuthShell';

export default function UnauthorizedPage({ message, onGoToLogin }) {
  return (
    <AuthShell>
      <header className="au-head">
        <span className="au-lock" aria-hidden="true"><LockKeyhole size={22} /></span>
        <h1>Sign in to continue</h1>
        <p>This dashboard is private to the rider and operator.</p>
      </header>

      <div className="au-notice warn" role="status">
        <TriangleAlert size={18} aria-hidden="true" />
        <span>{message || 'Only the rider or operator can open this dashboard and its crash photos.'}</span>
      </div>

      <button type="button" className="btn btn-primary btn-lg btn-block au-submit" onClick={onGoToLogin} autoFocus>
        <LogIn size={18} aria-hidden="true" /> Go to sign in
      </button>

      <p className="au-security">
        <LockKeyhole size={16} aria-hidden="true" />
        <span>Incident links shared with emergency contacts open on their own secure page and do not need this account.</span>
      </p>
    </AuthShell>
  );
}
