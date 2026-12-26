// Settings -> Features -> Stock channels: global Telegram + WhatsApp Community
// stock posting. Server routes and storage live in utils/channelServer.js.
import { useCallback, useEffect, useRef, useState } from 'react';
import { QrCode, Save, Send, Unlink } from 'lucide-react';
import HelpButton from './HelpButton';
import { toast } from './Toast';
import {
  getChannelSettings,
  saveChannelSettings,
  checkTelegramChannel,
  startWhatsAppLink,
  unlinkWhatsApp,
  sendChannelTestPost,
  getChannelStatus,
} from '../store';
import {
  DEFAULT_SCHEDULE,
  DEFAULT_TEMPLATE,
  channelTitle,
  formatChannelDate,
  renderChannelTemplate,
} from '../utils/channelPosting';

const muted = { fontSize: '0.85rem', color: 'var(--text-muted)' };
const hint = { fontSize: '0.75rem', color: 'var(--text-muted)', margin: '0.25rem 0 0' };
const PLACEHOLDER_LIST = [
  ['{title}', 'Your custom title above; if blank, the open business name, then "Stock update".'],
  ['{date}', "Today's date, like 26 Dec 2026."],
  ['{name}', "The product's name."],
  ['{stock}', 'Stock on hand now, trailing zeros removed.'],
  ['{unit}', "The product's unit, like kg or pcs."],
];
const SAMPLE_PRODUCT = { name: 'Sugar', stock: '12', unit: 'kg' };
const LINKING_STATES = ['starting', 'qr', 'listing'];

const formFromConfig = (cfg) => ({
  title: cfg.title || '',
  template: cfg.template || '',
  telegramToken: '',
  telegramChannelId: cfg.telegramChannelId || '',
  telegramEnabled: !!cfg.telegramEnabled,
  whatsappEnabled: !!cfg.whatsappEnabled,
  whatsappRiskAccepted: !!cfg.whatsappRiskAccepted,
  whatsappTarget: cfg.whatsappTarget || null,
  schedule: {
    mode: cfg.schedule?.mode || DEFAULT_SCHEDULE.mode,
    intervalHours: cfg.schedule?.intervalHours ?? DEFAULT_SCHEDULE.intervalHours,
    startTime: cfg.schedule?.startTime || DEFAULT_SCHEDULE.startTime,
    endTime: cfg.schedule?.endTime || DEFAULT_SCHEDULE.endTime,
    dailyTimes:
      Array.isArray(cfg.schedule?.dailyTimes) && cfg.schedule.dailyTimes.length
        ? cfg.schedule.dailyTimes
        : [...DEFAULT_SCHEDULE.dailyTimes],
  },
});

const formatWhen = (iso) =>
  iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '-';

const linkLabel = (whatsapp, linked) => {
  switch (whatsapp?.linkState) {
    case 'starting':
      return 'Starting WhatsApp…';
    case 'qr':
      return 'Scan the QR code with WhatsApp on your phone';
    case 'listing':
      return 'Reading your WhatsApp announcement groups…';
    case 'done':
      return 'Linked';
    case 'error':
      return `Link failed: ${whatsapp.error || 'Unknown error'}`;
    default:
      return linked ? 'Linked' : 'Not linked';
  }
};

export default function StockChannelsSettings({ businessName = '' }) {
  const [config, setConfig] = useState(null);
  const [form, setForm] = useState(null);
  const [status, setStatus] = useState(null);
  const [whatsapp, setWhatsapp] = useState(null);
  const [clearToken, setClearToken] = useState(false);
  const [qrData, setQrData] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [checkingTg, setCheckingTg] = useState(false);
  const [tgResult, setTgResult] = useState(null);
  const [formError, setFormError] = useState('');
  const linkedRef = useRef(false);

  const load = useCallback(async () => {
    const data = await getChannelSettings();
    setConfig(data.config);
    setForm(formFromConfig(data.config));
    setStatus(data.status);
    setWhatsapp(data.whatsapp);
    setClearToken(false);
  }, []);

  useEffect(() => {
    load().catch((err) => toast(err.message || 'Could not load stock channels', 'error'));
  }, [load]);

  const refresh = useCallback(async () => {
    const data = await getChannelStatus();
    setStatus(data.status);
    setWhatsapp(data.whatsapp);
    if (data.whatsapp?.linkState === 'done' && !linkedRef.current) {
      linkedRef.current = true;
      const all = await getChannelSettings();
      setConfig(all.config);
      setForm(formFromConfig(all.config));
      setStatus(all.status);
      setWhatsapp(all.whatsapp);
      setClearToken(false);
    }
  }, []);

  const linkInProgress = LINKING_STATES.includes(whatsapp?.linkState);
  const shouldPoll = !!config && (!!status?.running || linkInProgress);

  useEffect(() => {
    if (!shouldPoll) return undefined;
    const id = setInterval(() => {
      refresh().catch(() => {});
    }, 2000);
    return () => clearInterval(id);
  }, [shouldPoll, refresh]);

  useEffect(() => {
    let live = true;
    const raw = whatsapp?.linkState === 'qr' ? whatsapp.qr : '';
    if (!raw) {
      setQrData('');
      return undefined;
    }
    import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(raw, { errorCorrectionLevel: 'M', margin: 1, width: 220 }))
      .then((url) => { if (live) setQrData(url); })
      .catch(() => { if (live) setQrData(''); });
    return () => { live = false; };
  }, [whatsapp?.linkState, whatsapp?.qr]);

  if (!config || !form) {
    return (
      <>
        <h3 className="section-title" style={{ marginTop: 0, marginBottom: '0.25rem' }}>
          Stock channels <HelpButton title="Stock channels" doc="settings#stock-channels" size={16} style={{ marginLeft: 6 }} />
        </h3>
        <p style={muted}>Loading…</p>
      </>
    );
  }

  const setField = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const setSchedule = (patch) => setForm((f) => ({ ...f, schedule: { ...f.schedule, ...patch } }));

  const save = async () => {
    setSaving(true);
    setFormError('');
    try {
      const saved = await saveChannelSettings({
        title: form.title,
        template: form.template,
        telegramToken: form.telegramToken,
        clearTelegramToken: clearToken,
        telegramChannelId: form.telegramChannelId,
        telegramEnabled: form.telegramEnabled,
        whatsappEnabled: form.whatsappEnabled,
        whatsappRiskAccepted: form.whatsappRiskAccepted,
        whatsappTarget: form.whatsappTarget?.id ? form.whatsappTarget : null,
        schedule: {
          mode: form.schedule.mode,
          intervalHours: Number(form.schedule.intervalHours),
          startTime: form.schedule.startTime,
          endTime: form.schedule.endTime,
          dailyTimes: form.schedule.dailyTimes.filter(Boolean),
        },
      });
      setConfig(saved);
      setForm(formFromConfig(saved));
      setClearToken(false);
      toast('Stock channel settings saved', 'success');
    } catch (err) {
      setFormError(err.message || 'Could not save stock channels');
      toast(err.message || 'Could not save stock channels', 'error');
    } finally {
      setSaving(false);
    }
  };

  const checkTelegram = async () => {
    setCheckingTg(true);
    setTgResult(null);
    try {
      const res = await checkTelegramChannel({
        token: form.telegramToken.trim() || undefined,
        chatId: form.telegramChannelId.trim() || undefined,
      });
      setTgResult({
        ok: true,
        text: `Connected: ${res.title || 'channel'}${res.username ? ` (@${res.username})` : ''}`,
      });
    } catch (err) {
      setTgResult({ ok: false, text: err.message || 'Could not check Telegram' });
    } finally {
      setCheckingTg(false);
    }
  };

  const linkWhatsApp = async () => {
    setFormError('');
    try {
      linkedRef.current = false;
      const res = await startWhatsAppLink({ riskAccepted: true });
      setWhatsapp(res.state);
    } catch (err) {
      setFormError(err.message || 'Could not start WhatsApp link');
      toast(err.message || 'Could not start WhatsApp link', 'error');
    }
  };

  const unlink = async () => {
    if (!window.confirm('Unlink WhatsApp and remove the saved session from this PC?')) return;
    try {
      const saved = await unlinkWhatsApp();
      linkedRef.current = false;
      setConfig(saved);
      setForm((f) => ({ ...f, whatsappTarget: null }));
      setWhatsapp({ linkState: 'idle', qr: '', error: '', targets: [] });
      toast('WhatsApp unlinked', 'success');
    } catch (err) {
      toast(err.message || 'Could not unlink WhatsApp', 'error');
    }
  };

  const sendTest = async () => {
    setTesting(true);
    setFormError('');
    try {
      await sendChannelTestPost();
      toast('Sending test post…', 'success');
      await refresh();
    } catch (err) {
      setFormError(err.message || 'Could not send the test post');
      toast(err.message || 'Could not send the test post', 'error');
    } finally {
      setTesting(false);
    }
  };

  const updateDaily = (index, value) =>
    setSchedule({
      dailyTimes: form.schedule.dailyTimes.map((t, i) => (i === index ? value : t)),
    });
  const addDaily = () => setSchedule({ dailyTimes: [...form.schedule.dailyTimes, ''] });
  const removeDaily = (index) =>
    setSchedule({ dailyTimes: form.schedule.dailyTimes.filter((_, i) => i !== index) });

  const lastRun = status?.trigger
    ? `${status.trigger === 'test' ? 'Send test post' : 'Scheduled'} — ${formatWhen(status.finishedAt || status.startedAt)}`
    : 'Not run yet';

  const previewText = renderChannelTemplate(form.template, {
    title: channelTitle(form.title, businessName),
    date: formatChannelDate(new Date()),
    ...SAMPLE_PRODUCT,
  });

  return (
    <>
      <h3 className="section-title" style={{ marginTop: 0, marginBottom: '0.25rem' }}>
        Stock channels <HelpButton title="Stock channels" doc="settings#stock-channels" size={16} style={{ marginLeft: 6 }} />
      </h3>
      <p className="save-note">Saves when you click Save. One setting for the whole app.</p>
      <p className="page-subtitle" style={{ margin: '0 0 0.75rem', maxWidth: '72ch' }}>
        Posts your current stock to one Telegram channel and one WhatsApp Community announcement group, one
        message per product in stock, sorted by product name, with no prices. It runs only while V-Bill is running.
        The linked WhatsApp also sends invoice and reminder shares from this PC, each after a confirm.
      </p>

      <div className="form-group">
        <label className="form-label" htmlFor="channel-title">Custom title (optional)</label>
        <input
          id="channel-title"
          className="form-input"
          value={form.title}
          onChange={(e) => setField('title', e.target.value)}
          placeholder="Stock update"
        />
        <p style={hint}>Used as {'{title}'}. If blank, your open business name is used, then &quot;Stock update&quot;.</p>
      </div>

      <div className="form-group">
        <label className="form-label" htmlFor="channel-template">Message template</label>
        <textarea
          id="channel-template"
          rows={4}
          className="form-input"
          value={form.template}
          onChange={(e) => setField('template', e.target.value)}
        />
        <p style={hint}>Placeholders:</p>
        <ul style={{ ...hint, margin: '0.2rem 0 0', paddingLeft: '1.1rem', display: 'grid', gap: 2 }}>
          {PLACEHOLDER_LIST.map(([placeholder, meaning]) => (
            <li key={placeholder}><code>{placeholder}</code>: {meaning}</li>
          ))}
        </ul>
        <p style={hint}>
          Unknown {'{braces}'} stay as typed. Leave blank to use the default:
          <br />
          <code style={{ whiteSpace: 'pre-wrap' }}>{DEFAULT_TEMPLATE}</code>
        </p>
        <p style={{ ...hint, margin: '0.5rem 0 0.25rem' }}>Example post for one product (sample values):</p>
        <pre
          style={{
            whiteSpace: 'pre-wrap',
            margin: 0,
            padding: '0.5rem 0.6rem',
            borderRadius: 6,
            border: '1px solid var(--border)',
            fontSize: '0.82rem',
            maxWidth: '60ch',
          }}
        >
          {previewText}
        </pre>
      </div>

      <div className="settings-row">
        <h4 className="settings-row-title">Telegram</h4>
        <div className="form-group">
          <label className="form-label" htmlFor="channel-tg-token">Bot token</label>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              id="channel-tg-token"
              type="password"
              autoComplete="off"
              className="form-input"
              style={{ flex: '1 1 260px' }}
              value={form.telegramToken}
              onChange={(e) => { setField('telegramToken', e.target.value); if (e.target.value) setClearToken(false); }}
              placeholder={config.telegramTokenSet ? 'Saved token (leave blank to keep it)' : 'Token from @BotFather'}
            />
            {config.telegramTokenSet && !clearToken && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => { setClearToken(true); setField('telegramToken', ''); }}
                title="Clear the saved bot token when you click Save"
              >
                Clear token
              </button>
            )}
          </div>
          {clearToken && <p style={hint}>The saved token will be cleared when you click Save.</p>}
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="channel-tg-chat">Channel @username or numeric id</label>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              id="channel-tg-chat"
              className="form-input"
              style={{ flex: '1 1 260px' }}
              value={form.telegramChannelId}
              onChange={(e) => setField('telegramChannelId', e.target.value)}
              placeholder="@yourchannel or -100..."
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={checkTelegram}
              disabled={checkingTg}
              title="Check the bot token and channel without posting"
            >
              {checkingTg ? 'Checking…' : 'Check Telegram'}
            </button>
          </div>
          {tgResult && (
            <p style={{ ...hint, color: tgResult.ok ? 'var(--success, #16a34a)' : 'var(--danger)' }} role="status">
              {tgResult.text}
            </p>
          )}
        </div>
        <label style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', cursor: 'pointer', fontSize: '0.88rem' }}>
          <input
            type="checkbox"
            checked={form.telegramEnabled}
            onChange={(e) => setField('telegramEnabled', e.target.checked)}
            style={{ marginTop: 3, width: 18, height: 18, flexShrink: 0 }}
          />
          <span>Post to Telegram</span>
        </label>
      </div>

      <div className="settings-row">
        <h4 className="settings-row-title">WhatsApp Community</h4>
        <p className="notice notice-warn" style={{ fontSize: '0.85rem' }}>
          <span>
            WhatsApp does not offer an official API for Communities or Channels. This uses WhatsApp Web in a browser
            on this PC, which is unofficial: WhatsApp may log the number out or ban it. Use a business or dedicated
            number.
          </span>
        </p>
        <label style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', cursor: 'pointer', fontSize: '0.88rem', marginTop: '0.75rem' }}>
          <input
            type="checkbox"
            checked={form.whatsappRiskAccepted}
            onChange={(e) => setField('whatsappRiskAccepted', e.target.checked)}
            style={{ marginTop: 3, width: 18, height: 18, flexShrink: 0 }}
          />
          <span>I understand WhatsApp may log out or ban the linked number, and I will use a business or dedicated number.</span>
        </label>
        <label style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start', cursor: 'pointer', fontSize: '0.88rem', marginTop: '0.6rem' }}>
          <input
            type="checkbox"
            checked={form.whatsappEnabled}
            onChange={(e) => setField('whatsappEnabled', e.target.checked)}
            style={{ marginTop: 3, width: 18, height: 18, flexShrink: 0 }}
          />
          <span>Post to WhatsApp Community</span>
        </label>

        <p style={{ ...muted, margin: '0.75rem 0 0.25rem' }} role="status">
          <b>WhatsApp:</b> {linkLabel(whatsapp, config.whatsappLinked)}
        </p>

        {whatsapp?.linkState === 'qr' && qrData && (
          <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start', flexWrap: 'wrap', margin: '0.5rem 0' }}>
            <img
              src={qrData}
              width={200}
              height={200}
              alt="WhatsApp QR code"
              style={{ background: '#fff', padding: 8, borderRadius: 8 }}
            />
            <p style={{ ...muted, margin: 0, maxWidth: '36ch' }}>
              On your phone, open WhatsApp, tap Menu → Linked devices → Link a device, and scan this code.
            </p>
          </div>
        )}

        {config.whatsappLinked ? (
          <>
            <div className="form-group" style={{ marginTop: '0.75rem' }}>
              <label className="form-label" htmlFor="channel-wa-target">Community announcement group</label>
              <select
                id="channel-wa-target"
                className="form-input"
                value={form.whatsappTarget?.id || ''}
                onChange={(e) => {
                  const picked = (config.whatsappTargets || []).find((t) => t.id === e.target.value) || null;
                  setField('whatsappTarget', picked);
                }}
              >
                <option value="">Pick the announcement group</option>
                {(config.whatsappTargets || []).map((t) => (
                  <option key={t.id} value={t.id}>{t.name || t.id}</option>
                ))}
              </select>
              {(config.whatsappTargets || []).length === 0 && (
                <p style={hint}>No announcement groups where this account is an admin were found. Unlink and scan the QR again with the account that is an admin.</p>
              )}
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={unlink}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              title="Remove the saved WhatsApp session from this PC"
            >
              <Unlink size={14} /> Unlink WhatsApp
            </button>
          </>
        ) : (
          <div style={{ marginTop: '0.75rem' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={linkWhatsApp}
              disabled={!form.whatsappRiskAccepted || linkInProgress}
              title={form.whatsappRiskAccepted ? 'Show a QR code to link WhatsApp once' : 'Tick the acknowledgement first'}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              <QrCode size={14} /> {linkInProgress ? 'Linking…' : 'Link WhatsApp'}
            </button>
          </div>
        )}
      </div>

      <div className="settings-row">
        <h4 className="settings-row-title">Schedule</h4>
        <div className="form-group">
          <label className="form-label" htmlFor="channel-schedule-mode">When to post</label>
          <select
            id="channel-schedule-mode"
            className="form-input"
            style={{ maxWidth: 320 }}
            value={form.schedule.mode}
            onChange={(e) => setSchedule({ mode: e.target.value })}
          >
            <option value="off">Off</option>
            <option value="interval">Every N hours in a time window</option>
            <option value="daily">Daily at fixed times</option>
          </select>
        </div>
        {form.schedule.mode === 'interval' && (
          <>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div className="form-group" style={{ marginBottom: '0.5rem' }}>
                <label className="form-label" htmlFor="channel-interval-hours">Every (whole hours)</label>
                <input
                  id="channel-interval-hours"
                  type="number"
                  min="1"
                  max="24"
                  step="1"
                  className="form-input"
                  style={{ width: 130 }}
                  value={form.schedule.intervalHours}
                  onChange={(e) => setSchedule({ intervalHours: e.target.value })}
                />
              </div>
              <div className="form-group" style={{ marginBottom: '0.5rem' }}>
                <label className="form-label" htmlFor="channel-start">Start time</label>
                <input
                  id="channel-start"
                  type="time"
                  className="form-input"
                  style={{ width: 150 }}
                  value={form.schedule.startTime}
                  onChange={(e) => setSchedule({ startTime: e.target.value })}
                />
              </div>
              <div className="form-group" style={{ marginBottom: '0.5rem' }}>
                <label className="form-label" htmlFor="channel-end">End time</label>
                <input
                  id="channel-end"
                  type="time"
                  className="form-input"
                  style={{ width: 150 }}
                  value={form.schedule.endTime}
                  onChange={(e) => setSchedule({ endTime: e.target.value })}
                />
              </div>
            </div>
            <p style={hint}>Times use this PC&apos;s clock. Each slot is counted from the start time and includes the end time when it falls on one.</p>
          </>
        )}
        {form.schedule.mode === 'daily' && (
          <>
            <div style={{ display: 'grid', gap: '0.5rem', maxWidth: 360 }}>
              {form.schedule.dailyTimes.map((time, i) => (
                <div key={i} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <input
                    type="time"
                    aria-label={`Daily time ${i + 1}`}
                    className="form-input"
                    style={{ width: 150 }}
                    value={time}
                    onChange={(e) => updateDaily(i, e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => removeDaily(i)}
                    disabled={form.schedule.dailyTimes.length <= 1}
                    title="Remove this time"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={addDaily}
              style={{ marginTop: '0.5rem' }}
              title="Add another daily time"
            >
              Add time
            </button>
            <p style={hint}>Times use this PC&apos;s clock. Times missed while the app or PC was off are skipped.</p>
          </>
        )}
        {form.schedule.mode === 'off' && (
          <p style={hint}>Scheduled posting is off. You can still use Send test post.</p>
        )}
      </div>

      <div className="settings-row">
        <h4 className="settings-row-title">Last run</h4>
        <p style={{ ...muted, margin: '0 0 0.25rem' }}>
          <b>{lastRun}</b>{status?.running ? ' — running now…' : ''}
        </p>
        {status?.trigger && (
          <p style={{ ...muted, margin: '0 0 0.25rem' }}>
            Products: {status.processed ?? 0} of {status.total ?? 0} · Sent: Telegram {status.sent?.telegram ?? 0},
            WhatsApp {status.sent?.whatsapp ?? 0} · Failed: Telegram {status.failed?.telegram ?? 0},
            WhatsApp {status.failed?.whatsapp ?? 0}
          </p>
        )}
        {status?.skippedEmpty && (
          <p style={{ ...muted, margin: '0 0 0.25rem' }}>Skipped: nothing in stock.</p>
        )}
        {status?.skipped?.length > 0 && (
          <p style={{ ...muted, margin: '0 0 0.25rem' }}>
            Skipped (message longer than 4096 characters): {status.skipped.join(', ')}
          </p>
        )}
        {status?.lastError && (
          <p className="notice notice-danger" style={{ fontSize: '0.85rem', marginTop: '0.5rem' }}>
            <span>{status.lastError}</span>
          </p>
        )}
      </div>

      {formError && (
        <p className="notice notice-danger" style={{ fontSize: '0.85rem' }} role="alert">
          <span>{formError}</span>
        </p>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginTop: '1rem' }}>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={sendTest}
          disabled={testing}
          title="Send the first in-stock product once to each configured destination"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <Send size={16} /> {testing ? 'Sending…' : 'Send test post'}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={save}
          disabled={saving}
          title="Save the stock channel settings"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <Save size={16} /> {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    </>
  );
}
