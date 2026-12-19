import React, { useState } from 'react';
import {
  ShieldAlert,
  Lock,
  LogIn,
  Eye,
  EyeOff,
  AlertTriangle,
  CheckCircle2,
  UserPlus,
  Terminal
} from 'lucide-react';
import { loginOperator, setupInitialOperator } from '../services/api';

export default function LoginPage({
  setupRequired = false,
  remoteMode = false,
  noticeReason = null,
  noticeText = '',
  onLoginSuccess,
  onSetupCompleted
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  const bannerMessage = (() => {
    if (noticeReason === 'SESSION_EXPIRED') {
      return {
        tone: 'warning',
        text: 'Your remote session has expired. Please sign in again to continue monitoring.'
      };
    }
    if (noticeReason === 'LOGGED_OUT') {
      return {
        tone: 'info',
        text: 'You have signed out cleanly. Session credentials were invalidated on the server.'
      };
    }
    if (noticeReason === 'UNAUTHORIZED' && noticeText) {
      return { tone: 'warning', text: noticeText };
    }
    return null;
  })();

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    if (!username.trim() || !password) {
      setError('Enter both username and password.');
      return;
    }
    setBusy(true);
    try {
      const data = await loginOperator(username.trim(), password);
      setPassword('');
      if (onLoginSuccess) onLoginSuccess(data);
    } catch (err) {
      setError(err?.message || 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  };

  const handleLocalSetup = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    if (!username.trim()) {
      setError('Choose a username (3-32 letters, digits, _, ., -).');
      return;
    }
    if (password.length < 10) {
      setError('Password must be at least 10 characters long with mixed character types.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await setupInitialOperator(username.trim(), password);
      const loginData = await loginOperator(username.trim(), password);
      setPassword('');
      setConfirmPassword('');
      setInfoMsg('Operator account created and signed in.');
      if (onSetupCompleted) {
        onSetupCompleted(loginData);
      } else if (onLoginSuccess) {
        onLoginSuccess(loginData);
      }
    } catch (err) {
      setError(err?.message || 'Failed to create initial account.');
    } finally {
      setBusy(false);
    }
  };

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
      <div style={{ width: '100%', maxWidth: '430px', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div className="card" style={{ padding: '1.5rem' }}>
          {/* Brand Header */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.1rem' }}>
            <div className="brand-mark">
              <ShieldAlert size={21} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '1.15rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                GuardianPi <span className="brand-version">2.0</span>
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                {remoteMode ? 'Remote Operator Access (Scope B)' : 'Operator Dashboard Authentication'}
              </div>
            </div>
          </div>

          {bannerMessage && (
            <div className={`notice-banner ${bannerMessage.tone}`} style={{ marginBottom: '0.9rem', fontSize: '0.8rem' }}>
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>{bannerMessage.text}</span>
            </div>
          )}

          {infoMsg && (
            <div className="notice-banner info" style={{ marginBottom: '0.9rem', fontSize: '0.8rem' }}>
              <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>{infoMsg}</span>
            </div>
          )}

          {error && (
            <div className="notice-banner danger" role="alert" style={{ marginBottom: '0.9rem', fontSize: '0.8rem' }}>
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>{error}</span>
            </div>
          )}

          {setupRequired && remoteMode ? (
            <div
              style={{
                padding: '1rem',
                borderRadius: '0.55rem',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-input)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.6rem'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontWeight: 700, fontSize: '0.9rem' }}>
                <Terminal size={16} color="#F59E0B" />
                Initial Operator Account Required
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                For security, initial account creation cannot be completed remotely over the public tunnel. Run the command below on the host laptop, then refresh this page to sign in:
              </div>
              <pre
                className="mono"
                style={{
                  margin: 0,
                  padding: '0.55rem 0.7rem',
                  borderRadius: '0.4rem',
                  background: '#0B1019',
                  border: '1px solid var(--border-color)',
                  color: '#38BDF8',
                  fontSize: '0.78rem',
                  overflowX: 'auto'
                }}
              >
                python server.py --setup-user
              </pre>
            </div>
          ) : setupRequired && !remoteMode ? (
            <form onSubmit={handleLocalSetup} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div className="notice-banner info" style={{ fontSize: '0.78rem' }}>
                <UserPlus size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span>
                  Create the primary rider/operator account (stored using salted <code>scrypt</code> hashing).
                </span>
              </div>

              <div>
                <label htmlFor="setup-username" style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                  Operator Username
                </label>
                <input
                  id="setup-username"
                  type="text"
                  className="input"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. rider_admin"
                  style={{ width: '100%' }}
                  disabled={busy}
                />
              </div>

              <div>
                <label htmlFor="setup-password" style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                  Password (min 10 chars, mixed characters)
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="setup-password"
                    type={showPassword ? 'text' : 'password'}
                    className="input"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter strong password"
                    style={{ width: '100%', paddingRight: '2.4rem' }}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    style={{
                      position: 'absolute',
                      right: '8px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--text-muted)',
                      cursor: 'pointer'
                    }}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="setup-confirm" style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                  Confirm Password
                </label>
                <input
                  id="setup-confirm"
                  type={showPassword ? 'text' : 'password'}
                  className="input"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Confirm password"
                  style={{ width: '100%' }}
                  disabled={busy}
                />
              </div>

              <button type="submit" className="btn btn-primary" disabled={busy} style={{ width: '100%', justifyContent: 'center' }}>
                <UserPlus size={15} />
                {busy ? 'Creating Account...' : 'Create Account & Sign In'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div>
                <label htmlFor="login-username" style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                  Username
                </label>
                <input
                  id="login-username"
                  type="text"
                  className="input"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter operator username"
                  style={{ width: '100%' }}
                  disabled={busy}
                />
              </div>

              <div>
                <label htmlFor="login-password" style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: '0.35rem' }}>
                  Password
                </label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    className="input"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    style={{ width: '100%', paddingRight: '2.4rem' }}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    style={{
                      position: 'absolute',
                      right: '8px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--text-muted)',
                      cursor: 'pointer'
                    }}
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <button type="submit" className="btn btn-primary" disabled={busy} style={{ width: '100%', justifyContent: 'center', marginTop: '0.25rem' }}>
                <LogIn size={15} />
                {busy ? 'Verifying Credentials...' : 'Sign In to Dashboard'}
              </button>
            </form>
          )}
        </div>

        <div style={{ textAlign: 'center', fontSize: '0.74rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
          <Lock size={12} style={{ verticalAlign: 'middle', marginRight: '4px' }} />
          Sessions use <code>HttpOnly</code> cookies, CSRF protection, and server-side expiration. Emergency contacts with an <code>/i/&lt;token&gt;</code> link can view their incident directly without signing in.
        </div>
      </div>
    </div>
  );
}
