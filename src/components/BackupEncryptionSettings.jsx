// v2.1.1 - Settings -> Data & Backups -> Protect backup copies: a passphrase
// for the copies sent to the second backup folder (.vbenc files, see
// server.js and src/utils/backupEncryption.js). Every sentence matches the
// docs (security.mjs, setup.mjs) and SECURITY.md; change them together.
import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import HelpButton from './HelpButton';
import { toast } from './Toast';
import { confirmAction } from './ConfirmModal';
import { getBackupEncryption, setBackupEncryption, removeBackupEncryption } from '../store';

const muted = { fontSize: '0.82rem', color: 'var(--text-muted)' };
const MIN_PASSPHRASE = 8;

export default function BackupEncryptionSettings() {
  const [on, setOn] = useState(null);
  const [editing, setEditing] = useState(false);
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = () => getBackupEncryption().then((s) => setOn(!!s.on)).catch(() => setOn(false));
  useEffect(() => { load(); }, []);

  const close = () => { setEditing(false); setPass(''); setAgain(''); setShow(false); };

  const save = async (e) => {
    e.preventDefault();
    if (pass.length < MIN_PASSPHRASE) { toast(`Use at least ${MIN_PASSPHRASE} characters for the passphrase.`, 'error'); return; }
    if (pass !== again) { toast('The two passphrases do not match.', 'error'); return; }
    setBusy(true);
    try {
      const res = await setBackupEncryption(pass);
      close();
      setOn(true);
      if (res?.error) toast(`Passphrase saved, but today's copy failed: ${res.error}`, 'warning', 9000);
      else toast('Backup copies are now encrypted. Keep the passphrase safe: a copy made with it cannot be opened without it.', 'success', 10000);
    } catch (err) {
      toast(err.body?.error || err.message || 'Could not save the passphrase', 'error', 8000);
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    if (!await confirmAction({
      title: 'Turn off backup encryption?',
      message: 'New copies sent to your backup folder will be plain files again. Copies already made stay encrypted and still need their passphrase to restore.',
      confirmLabel: 'Turn off',
      tone: 'warning',
    })) return;
    setBusy(true);
    try {
      await removeBackupEncryption();
      setOn(false);
      close();
      toast('Backup copies are not encrypted now.', 'info');
    } catch (err) {
      toast(err.message || 'Could not turn it off', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (on === null) return null;
  const field = (id, label, value, set) => (
    <div className="form-group" style={{ margin: 0 }}>
      <label className="form-label" htmlFor={id}>{label}</label>
      <input id={id} className="form-input" type={show ? 'text' : 'password'} autoComplete="new-password"
        placeholder={`${MIN_PASSPHRASE} or more characters`} value={value} onChange={(e) => set(e.target.value)} />
    </div>
  );

  return (
    <div className="settings-row">
      <h4 className="settings-row-title">Protect backup copies <HelpButton title="Protect backup copies" doc="backup#backup-copy" size={16} style={{ marginLeft: 6 }} /></h4>
      <p style={{ ...muted, margin: 0 }} role="status">
        {on
          ? <><b>On.</b> Copies of each daily backup sent to the other folder are encrypted (a .vbenc file) and are restored with your passphrase.</>
          : <><b>Off.</b> Copies of each daily backup sent to the other folder are plain files.</>}
      </p>
      <p style={{ ...muted, margin: '0.35rem 0 0' }}>
        Do not reuse the app PIN. If you forget the passphrase, a copy made with it cannot be opened. Changing the passphrase affects new copies only; older copies still need the passphrase they were made with.
      </p>
      {!editing ? (
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
          <button title={on ? 'Set a new passphrase for future backup copies' : 'Set a passphrase for copies sent to the other folder'} type="button"
            className="btn btn-primary" disabled={busy} onClick={() => setEditing(true)}>
            <Lock size={14} /> {on ? 'Change passphrase' : 'Set a passphrase'}
          </button>
          {on && <button title="Stop encrypting new backup copies" type="button" className="btn btn-secondary" disabled={busy} onClick={turnOff}>Turn off</button>}
        </div>
      ) : (
        <form onSubmit={save} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end', marginTop: '0.6rem' }}>
          {field('backup-passphrase', 'Passphrase', pass, setPass)}
          {field('backup-passphrase-again', 'Passphrase again', again, setAgain)}
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.82rem' }}>
            <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Show
          </label>
          <button title="Save this passphrase" type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save passphrase'}</button>
          <button title="Close without saving" type="button" className="btn btn-secondary" onClick={close} disabled={busy}>Cancel</button>
        </form>
      )}
    </div>
  );
}
