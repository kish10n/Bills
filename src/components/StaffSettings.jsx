// Staff logins and roles: Settings card (docs/superpowers/specs/2026-12-26-staff-roles-design.md).
// Off by default. An Owner creates accounts (name + 6/8 digit PIN) and sets
// each person's role in the business open on screen: Owner, Cashier, Delivery.
import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import {
  getStaff,
  getStaffSession,
  createStaff,
  setStaffPin,
  deleteStaff,
  setStaffSettings,
  setStaffRole,
  loginStaff,
  logoutStaff,
} from '../store';
import { STAFF_ROLES, ROLE_LABELS, ROLE_HELP } from '../utils/staffRoles';
import { setStaffAccount, STAFF_CHANGED_EVENT } from '../utils/staffClient';
import { confirmAction, promptAction } from './ConfirmModal';
import { toast } from './Toast';

const digits = (v, n) => String(v || '').replace(/\D/g, '').slice(0, n);
const pinProblem = (pin) => (pin.length !== 6 && pin.length !== 8 ? 'The PIN must be 6 or 8 digits.' : '');
const errorText = (err, fallback) => {
  if (err?.status === 403) return err.body?.error || 'Only an owner of this business can do that.';
  if (err?.status === 429) return `Too many wrong tries. Wait ${err.body?.wait || 30} seconds.`;
  return err?.body?.error || err?.message || fallback;
};

export default function StaffSettings() {
  const [data, setData] = useState(null); // { enabled, accounts, roles }
  const [me, setMe] = useState(null); // { id, name, role, owner }
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [role, setRole] = useState('owner');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const sess = await getStaffSession();
      setMe(sess.account);
      if (sess.enabled && sess.account && !sess.account.owner) {
        // Not an owner: the account list and role map are owner-only.
        setData({ enabled: true, accounts: [], roles: {} });
        return;
      }
      const s = await getStaff();
      setData(s);
      if (!s.enabled) setRole(Object.values(s.roles || {}).includes('owner') ? 'cashier' : 'owner');
    } catch { /* server busy: the card stays as it was */ }
  };

  useEffect(() => {
    load();
    const onChanged = () => { load(); };
    window.addEventListener(STAFF_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(STAFF_CHANGED_EVENT, onChanged);
  }, []);

  if (!data) return null;
  const accounts = data.accounts || [];
  const roles = data.roles || {};
  const hasOwner = Object.values(roles).includes('owner');
  const isOwner = !!me?.owner;

  const resetForm = () => { setName(''); setPin(''); setPin2(''); };

  const turnOn = async (e) => {
    e.preventDefault();
    if (!hasOwner) {
      if (!name.trim()) { toast('Enter the owner’s name.', 'warning'); return; }
      if (pinProblem(pin)) { toast(pinProblem(pin), 'warning'); return; }
      if (pin !== pin2) { toast('The two PINs do not match.', 'warning'); return; }
    }
    setBusy(true);
    try {
      let created = null;
      if (!hasOwner) {
        created = await createStaff(name.trim(), pin, 'owner');
      }
      await setStaffSettings(true);
      if (created?.account?.id) {
        const res = await loginStaff(created.account.id, pin);
        setStaffAccount(res.account);
      }
      toast('Staff logins turned on. Everyone signs in with their own name and PIN from now on.', 'success');
      resetForm();
      await load();
    } catch (err) {
      toast(errorText(err, 'Could not turn on Staff logins.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    if (!await confirmAction({
      title: 'Turn off Staff logins?',
      message: 'The app will open without asking who is working, and every change is allowed again. The accounts and roles are kept for when you turn it back on.',
      confirmLabel: 'Turn off',
      tone: 'warning',
    })) return;
    setBusy(true);
    try {
      await setStaffSettings(false);
      setStaffAccount(null);
      toast('Staff logins turned off.', 'success');
      await load();
    } catch (err) {
      toast(errorText(err, 'Could not turn off Staff logins.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const addStaff = async (e) => {
    e.preventDefault();
    if (!name.trim()) { toast('Enter the person’s name.', 'warning'); return; }
    if (pinProblem(pin)) { toast(pinProblem(pin), 'warning'); return; }
    setBusy(true);
    try {
      await createStaff(name.trim(), pin, role);
      toast(`${name.trim()} can sign in now.`, 'success');
      resetForm();
      await load();
    } catch (err) {
      toast(errorText(err, 'Could not add the person.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (account, value) => {
    try {
      await setStaffRole(account.id, value);
      toast(value ? `${account.name} is now ${ROLE_LABELS[value]} in this business.` : `${account.name} has no role in this business.`, 'success');
      await load();
    } catch (err) {
      toast(errorText(err, 'Could not change the role.'), 'error');
    }
  };

  const changePin = async (account) => {
    const next = await promptAction({
      title: `New PIN for ${account.name}`,
      message: 'A 6 or 8 digit PIN. Their open sessions end when the PIN changes.',
      inputType: 'password',
      placeholder: '6 or 8 digits',
      confirmLabel: 'Save PIN',
    });
    if (next === null || next === undefined) return;
    const value = String(next).trim();
    if (pinProblem(value)) { toast(pinProblem(value), 'warning'); return; }
    try {
      await setStaffPin(account.id, value);
      toast(`${account.name}'s PIN changed.`, 'success');
    } catch (err) {
      toast(errorText(err, 'Could not change the PIN.'), 'error');
    }
  };

  const removeStaff = async (account) => {
    if (!await confirmAction({
      title: `Remove ${account.name}?`,
      message: 'They can no longer sign in. Their past changes stay recorded under their name.',
      confirmLabel: 'Remove',
      tone: 'warning',
    })) return;
    try {
      await deleteStaff(account.id);
      toast(`${account.name} removed.`, 'success');
      await load();
    } catch (err) {
      toast(errorText(err, 'Could not remove the person.'), 'error');
    }
  };

  const signOut = async () => {
    try {
      await logoutStaff();
    } catch { /* already out */ }
    setStaffAccount(null);
    toast('Signed out.', 'success');
    await load();
  };

  const pinFields = (
    <>
      <div className="form-group" style={{ margin: 0 }}>
        <label className="form-label" htmlFor="staff-pin">PIN</label>
        <input id="staff-pin" className="form-input" type="password" inputMode="numeric" autoComplete="new-password" style={{ width: 140 }}
          value={pin} maxLength={8} onChange={(e) => setPin(digits(e.target.value, 8))} placeholder="6 or 8 digits" />
      </div>
      {!data.enabled && (
        <div className="form-group" style={{ margin: 0 }}>
          <label className="form-label" htmlFor="staff-pin2">PIN again</label>
          <input id="staff-pin2" className="form-input" type="password" inputMode="numeric" autoComplete="new-password" style={{ width: 140 }}
            value={pin2} maxLength={8} onChange={(e) => setPin2(digits(e.target.value, 8))} placeholder="same PIN" />
        </div>
      )}
    </>
  );

  return (
    <div>
      <h3 className="section-title" style={{ marginTop: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
        <Users size={18} /> Staff logins
      </h3>
      <p className="save-note">Each button and form saves as you use it; there is no Save button.</p>
      <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginTop: 0 }}>
        {data.enabled
          ? `On. ${me ? `${me.name} is signed in${me.role ? ` as ${ROLE_LABELS[me.role]}` : ' (no role in this business)'}.` : ''} Each person signs in with their own name and PIN; the server allows only their role.`
          : 'Off. Turn it on so each person signs in with their own name and PIN and only does their work: an Owner does everything, a Cashier makes bills and takes payments (edits to an issued bill wait for the Owner), Delivery only marks dispatch status.'}
      </p>

      {data.enabled && me && (
        <p style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', fontSize: '0.85rem', marginTop: 0 }}>
          <span>Signed in as <strong>{me.name}</strong>{me.role ? ` — ${ROLE_LABELS[me.role]}` : ' — no role in this business'}.</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={signOut} title="Sign out of this staff session">Sign out</button>
        </p>
      )}

      {!data.enabled && !hasOwner && (
        <form onSubmit={turnOn} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label" htmlFor="staff-owner-name">Owner’s name</label>
            <input id="staff-owner-name" className="form-input" type="text" style={{ width: 180 }} value={name} maxLength={40}
              onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="off" />
          </div>
          {pinFields}
          <button type="submit" className="btn btn-primary" disabled={busy} title="Create your account and turn on Staff logins">Turn on Staff logins</button>
        </form>
      )}

      {!data.enabled && hasOwner && (
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={async () => {
            setBusy(true);
            try { await setStaffSettings(true); toast('Staff logins turned on.', 'success'); await load(); }
            catch (err) { toast(errorText(err, 'Could not turn on Staff logins.'), 'error'); }
            finally { setBusy(false); }
          }} title="Ask for a staff name and PIN when the app opens">Turn on Staff logins</button>
          <span className="text-muted" style={{ fontSize: '0.78rem' }}>{accounts.length} account{accounts.length === 1 ? '' : 's'} kept.</span>
        </div>
      )}

      {data.enabled && isOwner && (
        <>
          <form onSubmit={addStaff} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: '0.75rem' }}>
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" htmlFor="staff-name">Name</label>
              <input id="staff-name" className="form-input" type="text" style={{ width: 180 }} value={name} maxLength={40}
                onChange={(e) => setName(e.target.value)} placeholder="Person’s name" autoComplete="off" />
            </div>
            {pinFields}
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" htmlFor="staff-role">Role in this business</label>
              <select id="staff-role" className="form-input" value={role} onChange={(e) => setRole(e.target.value)}>
                {STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </select>
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy} title="Add this person and their role">Add person</button>
          </form>
        </>
      )}

      {data.enabled && !isOwner && (
        <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>Only an owner of this business can add people or change their roles.</p>
      )}

      {data.enabled && accounts.length > 0 && (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Name</th><th>Role in this business</th>{isOwner && <th style={{ textAlign: 'right' }}>Actions</th>}</tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id}>
                  <td>{a.name}{me?.id === a.id ? ' (you)' : ''}</td>
                  <td>
                    {isOwner ? (
                      <select className="form-input" style={{ width: 150 }} value={roles[a.id] || ''} onChange={(e) => changeRole(a, e.target.value)}
                        aria-label={`${a.name}'s role`} title={ROLE_HELP[roles[a.id] || ''] || 'No role in this business'}>
                        <option value="">No role</option>
                        {STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                      </select>
                    ) : (
                      roles[a.id] ? ROLE_LABELS[roles[a.id]] : 'No role'
                    )}
                  </td>
                  {isOwner && (
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => changePin(a)} title={`Give ${a.name} a new PIN`}>Change PIN</button>{' '}
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => removeStaff(a)} title={`Remove ${a.name}`}>Remove</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data.enabled && isOwner && (
        <div style={{ marginTop: '0.75rem' }}>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={turnOff} title="Open the app without a staff login again">Turn off Staff logins</button>
        </div>
      )}
    </div>
  );
}
