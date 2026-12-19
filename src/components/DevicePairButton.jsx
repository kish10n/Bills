// v1.10.86 - the pair button at the top right (asked for: "a Pair a phone or
// tablet button at the top"). It shows the same QR code as Settings -> Privacy
// & Security -> Use on another device; when device access is off or there is
// no PIN it says so, with a button to that card. On a paired device the PC's
// device settings are refused (403), so there is no button there.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Smartphone } from 'lucide-react';
import HelpButton from './HelpButton';
import { toast } from './Toast';
import { getDeviceAccess, newDevicePairingCode } from '../store';
import { PairPanel } from './DeviceAccessSettings';

const why = (s) => (!s.pinSet
  ? 'First set a PIN for the app (a device must type it to pair), then tick Use on another device.'
  : !s.enabled ? 'Device access is off. Tick Use on another device, then click this button again.'
    : s.error || 'Device access is starting. Try again in a moment.');

export default function DevicePairButton({ className, onOpenSettings }) {
  const [hidden, setHidden] = useState(false);
  const [shown, setShown] = useState(null); // { pair } | { status }
  useEffect(() => {
    getDeviceAccess().catch((err) => { if (err.status === 403) setHidden(true); });
  }, []);
  if (hidden) return null;

  const open = async () => {
    try {
      const status = await getDeviceAccess();
      setShown(status.listening && status.pinSet ? { pair: await newDevicePairingCode(), status } : { status });
    } catch (err) {
      if (err.status === 403) setHidden(true);
      else toast('Could not make a pairing code. Try again.', 'error');
    }
  };
  const close = () => setShown(null);
  const toSettings = () => { close(); onOpenSettings?.(); };

  return (
    <>
      <button type="button" className={className} onClick={open}
        title="Pair a device: show the QR code and pairing link" aria-label="Use on another device">
        <Smartphone size={18} aria-hidden="true" /><span className="pb-label">Pair a device</span>
      </button>
      {/* v1.10.88 - on <body>: the button sits in the gear menu, which hides when it closes. */}
      {shown && createPortal(
        <div className="modal-overlay" onClick={close}>
          <div className="modal-content" role="dialog" aria-labelledby="phone-pair-title" style={{ maxWidth: shown.pair ? '720px' : '460px' }} onClick={(e) => e.stopPropagation()}>
            <h3 id="phone-pair-title" className="section-title" style={{ margin: '0 0 0.75rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <Smartphone size={20} /> Pair a device
              <HelpButton title="Use on another device" doc="devices" size={16} />
            </h3>
            {shown.pair
              ? <PairPanel key={shown.pair.code} pair={shown.pair} onNew={open} devices={shown.status.devices} showDevices />
              : <p className="notice notice-note" style={{ fontSize: '0.9rem' }}><span>{why(shown.status)}</span></p>}
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '1rem' }}>
              {!shown.pair && !shown.status.headless && <button type="button" className="btn btn-primary" onClick={toSettings} title="Open the device settings">Open device settings</button>}
              <button type="button" className="btn btn-secondary" onClick={close} title="Close this window">Close</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
