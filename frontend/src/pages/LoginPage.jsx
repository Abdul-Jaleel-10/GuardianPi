import React, { useState } from 'react';
import { Eye, EyeOff, LogIn } from 'lucide-react';
import { loginOperator, setupInitialOperator } from '../services/api';
import { Banner, Brand } from '../components/ui';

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
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const notice =
    noticeReason === 'SESSION_EXPIRED'
      ? { tone: 'warn', text: 'Your session ended. Sign in again to continue.' }
      : noticeReason === 'LOGGED_OUT'
        ? { tone: 'info', text: 'You have signed out.' }
        : noticeReason === 'UNAUTHORIZED' && noticeText
          ? { tone: 'warn', text: noticeText }
          : null;

  const login = async (e) => {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Enter your username and password.');
      return;
    }
    setBusy(true);
    try {
      const data = await loginOperator(username.trim(), password);
      setPassword('');
      onLoginSuccess?.(data);
    } catch (err) {
      setError(err?.message || 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  const createAccount = async (e) => {
    e.preventDefault();
    setError('');
    if (!username.trim()) return setError('Choose a username of 3 to 32 letters, digits, dots, dashes or underscores.');
    if (password.length < 10) return setError('Use a password of at least 10 characters.');
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      await setupInitialOperator(username.trim(), password);
      const data = await loginOperator(username.trim(), password);
      setPassword('');
      setConfirm('');
      (onSetupCompleted || onLoginSuccess)?.(data);
    } catch (err) {
      setError(err?.message || 'Could not create the account.');
    } finally {
      setBusy(false);
    }
  };

  const creating = setupRequired && !remoteMode;

  return (
    <main className="center-page">
      <div className="center-card stack">
        <div style={{ textAlign: 'center' }}><Brand /></div>
        <section className="card card-pad stack">
          <div>
            <h1 style={{ fontSize: '1.4rem' }}>{creating ? 'Create your account' : 'Sign in'}</h1>
            <p className="muted">{creating ? 'This account manages GuardianPi on this computer.' : 'Use the account you set up for GuardianPi.'}</p>
          </div>

          {notice && <Banner tone={notice.tone}>{notice.text}</Banner>}
          {error && <Banner tone="bad">{error}</Banner>}

          {setupRequired && remoteMode ? (
            <div className="stack-sm">
              <p>The first account has to be created on the computer that runs GuardianPi, not over the internet. Run this there, then refresh this page:</p>
              <code style={{ padding: '10px 12px', display: 'block' }}>python server.py --setup-user</code>
            </div>
          ) : (
            <form className="stack" onSubmit={creating ? createAccount : login} noValidate>
              <div className="field">
                <label className="label" htmlFor="username">Username</label>
                <input id="username" className="input" autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
              </div>
              <div className="field">
                <label className="label" htmlFor="password">Password</label>
                <div style={{ position: 'relative' }}>
                  <input
                    id="password" className="input" style={{ paddingRight: 44 }}
                    type={show ? 'text' : 'password'} autoComplete={creating ? 'new-password' : 'current-password'}
                    value={password} onChange={(e) => setPassword(e.target.value)}
                  />
                  <button type="button" className="btn btn-icon" style={{ position: 'absolute', right: 3, top: 3 }} onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}>
                    {show ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {creating && <span className="hint">At least 10 characters.</span>}
              </div>
              {creating && (
                <div className="field">
                  <label className="label" htmlFor="confirm">Confirm password</label>
                  <input id="confirm" className="input" type={show ? 'text' : 'password'} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                </div>
              )}
              <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
                <LogIn size={18} aria-hidden="true" /> {busy ? 'Please wait…' : creating ? 'Create account' : 'Sign in'}
              </button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
