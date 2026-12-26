// Staff logins gate (docs/superpowers/specs/2026-12-26-staff-roles-design.md):
// after the app lock (AppLock.jsx) and only when Settings -> Staff logins is
// on, the person picks their name and types their PIN. The server keeps the
// session (12 h idle, lost on restart); a 401 staff-login anywhere asks again.
import { useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { StartingNote } from './AppLock';
import { getStaffSession, loginStaff } from '../store';
import { getStaffAccount, setStaffAccount, STAFF_CHANGED_EVENT } from '../utils/staffClient';

const digits = (v, n) => String(v || '').replace(/\D/g, '').slice(0, n);

function StaffLoginScreen({ accounts, onDone }) {
  const [picked, setPicked] = useState(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef(null);

  useEffect(() => {
    if (picked) input.current?.focus();
  }, [picked]);

  const submit = async (value) => {
    if (busy || !picked) return;
    if (value.length !== 6 && value.length !== 8) {
      setError('The PIN is 6 or 8 digits.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await loginStaff(picked.id, value);
      const account = res?.account || { id: picked.id, name: picked.name };
      setStaffAccount(account);
      onDone(account);
    } catch (err) {
      setPin('');
      if (err.status === 429) setError(`Too many wrong tries. Wait ${err.body?.wait || 30} seconds and try again.`);
      else if (err.status === 401) setError('Wrong PIN. Try again.');
      else setError('Could not sign in. Is the app still running?');
      setTimeout(() => input.current?.focus(), 0);
    } finally {
      setBusy(false);
    }
  };

  const onChange = (e) => {
    const v = digits(e.target.value, 8);
    setPin(v);
    setError('');
    if (v.length === 6 || v.length === 8) submit(v);
  };

  return (
    <div className="app-lock-screen">
      <form className="glass-panel app-lock-card" onSubmit={(e) => { e.preventDefault(); submit(pin); }}>
        <Lock size={32} aria-hidden="true" />
        <h1>{picked ? 'Enter your PIN' : 'Who is working?'}</h1>
        {!picked ? (
          <>
            <p className="text-muted">Pick your name to sign in.</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', width: '100%' }}>
              {accounts.map((a) => (
                <button key={a.id} type="button" className="btn btn-secondary" onClick={() => { setPicked(a); setPin(''); setError(''); }} title={`Sign in as ${a.name}`}>
                  {a.name}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <p className="text-muted">
              Signing in as <strong>{picked.name}</strong>.{' '}
              <button type="button" className="app-lock-link" onClick={() => { setPicked(null); setPin(''); setError(''); }} title="Pick someone else">Not you?</button>
            </p>
            <input ref={input} className="form-input app-lock-input" type="password" inputMode="numeric" autoComplete="off" autoFocus
              aria-label="Staff PIN" placeholder="6 or 8 digits" value={pin} onChange={onChange} disabled={busy} maxLength={8} />
            <p className="app-lock-error" role="alert">{error}</p>
            <button type="button" className="btn btn-primary" onClick={() => submit(pin)} disabled={busy || pin.length < 6} title="Sign in with this PIN">Sign in</button>
          </>
        )}
      </form>
    </div>
  );
}

export default function StaffGate({ children }) {
  const [state, setState] = useState(() => {
    const a = getStaffAccount();
    return { checked: false, enabled: !!a, accounts: [], account: a };
  });
  const [shown, setShown] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const s = await getStaffSession();
        if (cancelled) return;
        setStaffAccount(s.account || null);
        setState({ checked: true, enabled: !!s.enabled, accounts: s.accounts || [], account: s.account || null });
        if (!s.enabled || s.account) setShown(true);
      } catch {
        if (cancelled) return;
        setState((st) => ({ ...st, checked: true }));
        setShown(true);
      }
    };
    refresh();
    const onRequired = () => { refresh(); };
    window.addEventListener('vbill:staff-required', onRequired);
    window.addEventListener(STAFF_CHANGED_EVENT, onRequired);
    return () => {
      cancelled = true;
      window.removeEventListener('vbill:staff-required', onRequired);
      window.removeEventListener(STAFF_CHANGED_EVENT, onRequired);
    };
  }, []);

  if (!state.checked) return <StartingNote />;
  const locked = state.enabled && !state.account;
  const onDone = (account) => {
    setState((st) => ({ ...st, account }));
    setShown(true);
  };
  if (locked && !shown) return <StaffLoginScreen accounts={state.accounts} onDone={onDone} />;
  return (
    <>
      <div style={{ display: locked ? 'none' : 'contents' }} aria-hidden={locked || undefined}>{children}</div>
      {locked && <StaffLoginScreen accounts={state.accounts} onDone={onDone} />}
    </>
  );
}
