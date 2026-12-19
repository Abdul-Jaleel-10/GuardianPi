import React, { useRef, useState } from 'react';
import { Eye, EyeOff, LogIn, LoaderCircle, Info, TriangleAlert, CircleAlert, ShieldCheck } from 'lucide-react';
import { loginOperator, setupInitialOperator } from '../services/api';
import AuthShell from './AuthShell';

const NOTICE_ICON = { warn: TriangleAlert, info: Info };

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
  const [fieldErrors, setFieldErrors] = useState({});
  const [capsLock, setCapsLock] = useState(false);
  const usernameRef = useRef(null);
  const passwordRef = useRef(null);
  const confirmRef = useRef(null);

  const notice =
    noticeReason === 'SESSION_EXPIRED'
      ? { tone: 'warn', text: 'Your session ended. Sign in again to continue.' }
      : noticeReason === 'LOGGED_OUT'
        ? { tone: 'info', text: 'You have signed out.' }
        : noticeReason === 'UNAUTHORIZED' && noticeText
          ? { tone: 'warn', text: noticeText }
          : null;

  const creating = setupRequired && !remoteMode;

  const clearFeedback = (field) => {
    if (error) setError('');
    if (fieldErrors[field]) setFieldErrors((f) => ({ ...f, [field]: '' }));
  };

  /** Show one field-level message and move focus to that field. */
  const fail = (field, text) => {
    setError('');
    setFieldErrors({ [field]: text });
    ({ username: usernameRef, password: passwordRef, confirm: confirmRef })[field].current?.focus();
  };

  const login = async (e) => {
    e.preventDefault();
    setError('');
    setFieldErrors({});
    if (!username.trim()) return fail('username', 'Enter your username.');
    if (!password) return fail('password', 'Enter your password.');
    setBusy(true);
    try {
      const data = await loginOperator(username.trim(), password);
      setPassword('');
      onLoginSuccess?.(data);
    } catch (err) {
      setError(err?.message || 'Could not sign in.');
      passwordRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const createAccount = async (e) => {
    e.preventDefault();
    setError('');
    setFieldErrors({});
    if (!username.trim()) return fail('username', 'Choose a username of 3 to 32 letters, digits, dots, dashes or underscores.');
    if (password.length < 10) return fail('password', 'Use a password of at least 10 characters.');
    if (password !== confirm) return fail('confirm', 'The two passwords do not match.');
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

  const remoteSetup = setupRequired && remoteMode;
  const NoticeIcon = notice ? NOTICE_ICON[notice.tone] || Info : null;
  const checkCaps = (e) => setCapsLock(Boolean(e.getModifierState?.('CapsLock')));

  const title = remoteSetup ? 'Account setup required' : creating ? 'Create your account' : 'Sign in';
  const lede = remoteSetup
    ? 'Remote access opens once an operator account exists.'
    : creating
      ? 'This account manages GuardianPi on this computer.'
      : 'Use the account you set up for GuardianPi.';

  const describe = (field, hint) => [fieldErrors[field] ? `au-${field}-error` : '', hint].filter(Boolean).join(' ') || undefined;

  return (
    <AuthShell remote={remoteMode}>
      <header className="au-head">
        <div className="rule-brass" aria-hidden="true" />
        <h1>{title}</h1>
        <p>{lede}</p>
      </header>

      {notice && (
        <div className={`au-notice ${notice.tone}`} role="status">
          <NoticeIcon size={18} aria-hidden="true" />
          <span>{notice.text}</span>
        </div>
      )}
      {error && (
        <div className="au-notice bad" role="alert" id="au-form-error">
          <CircleAlert size={18} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {remoteSetup ? (
        <div className="au-setup">
          <p>The first account has to be created on the computer that runs GuardianPi, not over the internet. Run this there, then refresh this page:</p>
          <code className="au-cmd">python server.py --setup-user</code>
        </div>
      ) : (
        <form className="au-form" onSubmit={creating ? createAccount : login} noValidate aria-busy={busy}>
          <div className="field">
            <label className="label" htmlFor="username">Username</label>
            <input
              id="username" ref={usernameRef} className="input" autoComplete="username" autoCapitalize="none" spellCheck={false}
              autoFocus value={username} readOnly={busy}
              onChange={(e) => { setUsername(e.target.value); clearFeedback('username'); }}
              aria-invalid={fieldErrors.username ? 'true' : undefined}
              aria-describedby={describe('username')}
            />
            {fieldErrors.username && <p className="au-field-error" id="au-username-error">{fieldErrors.username}</p>}
          </div>

          <div className="field">
            <label className="label" htmlFor="password">Password</label>
            <div className="au-pw">
              <input
                id="password" ref={passwordRef} className="input"
                type={show ? 'text' : 'password'} autoComplete={creating ? 'new-password' : 'current-password'}
                value={password} readOnly={busy}
                onChange={(e) => { setPassword(e.target.value); clearFeedback('password'); }}
                onKeyUp={checkCaps} onKeyDown={checkCaps} onBlur={() => setCapsLock(false)}
                aria-invalid={fieldErrors.password || (error && !creating) ? 'true' : undefined}
                aria-describedby={describe('password', [creating ? 'au-password-hint' : '', error && !creating ? 'au-form-error' : ''].filter(Boolean).join(' '))}
              />
              <button
                type="button" className="au-pw-toggle" onClick={() => setShow((s) => !s)}
                aria-label="Show password" aria-pressed={show} title={show ? 'Hide password' : 'Show password'}
              >
                {show ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
            {fieldErrors.password && <p className="au-field-error" id="au-password-error">{fieldErrors.password}</p>}
            {creating && <p className="hint" id="au-password-hint">At least 10 characters.</p>}
            {capsLock && <p className="au-caps" role="status">Caps Lock is on.</p>}
          </div>

          {creating && (
            <div className="field">
              <label className="label" htmlFor="confirm">Confirm password</label>
              <input
                id="confirm" ref={confirmRef} className="input" type={show ? 'text' : 'password'} autoComplete="new-password"
                value={confirm} readOnly={busy}
                onChange={(e) => { setConfirm(e.target.value); clearFeedback('confirm'); }}
                aria-invalid={fieldErrors.confirm ? 'true' : undefined}
                aria-describedby={describe('confirm')}
              />
              {fieldErrors.confirm && <p className="au-field-error" id="au-confirm-error">{fieldErrors.confirm}</p>}
            </div>
          )}

          <button type="submit" className="btn btn-primary btn-lg btn-block au-submit" disabled={busy}>
            {busy
              ? <LoaderCircle size={18} className="spin" aria-hidden="true" />
              : <LogIn size={18} aria-hidden="true" />}
            {busy ? (creating ? 'Creating account…' : 'Signing in…') : creating ? 'Create account' : 'Sign in'}
          </button>
        </form>
      )}

      <p className="au-security">
        <ShieldCheck size={16} aria-hidden="true" />
        <span>
          {creating
            ? 'The account is stored on this computer. Sessions expire automatically.'
            : 'Sessions expire automatically, and repeated failed sign-in attempts are rate limited.'}
        </span>
      </p>
    </AuthShell>
  );
}
