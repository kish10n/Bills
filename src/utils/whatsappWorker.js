// Self-hosted WhatsApp Web browser worker for stock channels (Node-only).
// A headless browser starts only for linking or posting and is destroyed after.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const NOT_LINKED = 'WhatsApp session is not linked. Link WhatsApp again in Settings.';

export function findBrowserExecutable() {
  const platform = process.platform;
  let candidates = [];
  if (platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    candidates = [
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ];
  } else if (platform === 'darwin') {
    candidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
  } else {
    candidates = [
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
    ];
  }
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* ignore */
    }
  }
  return null;
}

export function createWhatsAppWorker({ appHome }) {
  const profileDir = path.join(appHome, 'whatsapp-profile');
  const browserCacheDir = path.join(appHome, 'whatsapp-browser');
  let state = { linkState: 'idle', qr: '', error: '', targets: [] };
  let client = null;
  let loaded = null;

  const getState = () => ({ ...state, targets: state.targets.map((t) => ({ ...t })) });

  const loadModule = async () => {
    if (loaded) return loaded;
    process.env.PUPPETEER_CACHE_DIR = browserCacheDir;
    const override = String(process.env.VBILL_WHATSAPP_MODULE || '').trim();
    // A literal import specifier keeps the release packager's import scan
    // including whatsapp-web.js in the shipped server packages.
    const mod = override
      ? await import(pathToFileURL(path.resolve(override)).href)
      : await import('whatsapp-web.js');
    const api = mod?.default?.Client ? mod.default : mod;
    loaded = {
      Client: api.Client || mod.Client,
      LocalAuth: api.LocalAuth || mod.LocalAuth,
      MessageMedia: api.MessageMedia || mod.MessageMedia,
    };
    return loaded;
  };

  const resolveExecutablePath = async () => {
    const system = findBrowserExecutable();
    if (system) return system;
    // Tests use a fake module and must never download a browser.
    if (String(process.env.VBILL_WHATSAPP_MODULE || '').trim()) return undefined;
    const browsers = await import('@puppeteer/browsers');
    const platform = browsers.detectBrowserPlatform();
    const buildId = await browsers.resolveBuildId(browsers.Browser.CHROME, platform, browsers.BrowserTag.STABLE);
    const installed = await browsers.install({
      browser: browsers.Browser.CHROME,
      buildId,
      cacheDir: browserCacheDir,
      platform,
    });
    return installed.executablePath;
  };

  const createClient = async () => {
    const { Client, LocalAuth } = await loadModule();
    const executablePath = await resolveExecutablePath();
    const next = new Client({
      authStrategy: new LocalAuth({ dataPath: profileDir, clientId: 'v-bill' }),
      puppeteer: {
        headless: true,
        executablePath: executablePath || undefined,
        args: ['--no-sandbox', '--disable-setuid-sandbox'],
      },
    });
    client = next;
    return next;
  };

  const destroyClient = async (target = client) => {
    if (!target) return;
    if (client === target) client = null;
    try {
      await target.destroy();
    } catch {
      /* already closed */
    }
  };

  const runLink = async () => {
    let active = null;
    try {
      active = await createClient();
      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = (fn, value) => {
          if (settled) return;
          settled = true;
          fn(value);
        };
        active.on('qr', (qr) => {
          state = { ...state, linkState: 'qr', qr: String(qr || '') };
        });
        active.on('ready', () => finish(resolve));
        active.on('auth_failure', (msg) => finish(reject, new Error(String(msg || 'WhatsApp authentication failed'))));
        Promise.resolve(active.initialize()).catch((err) => finish(reject, err));
      });
      state = { ...state, linkState: 'listing', qr: '' };
      const me = active.info?.wid || {};
      const meSerialized = String(me._serialized || '');
      const meUser = String(me.user || '');
      const chats = await active.getChats();
      const targets = [];
      for (const chat of chats || []) {
        if (!chat?.isGroup) continue;
        const meta = chat.groupMetadata;
        if (meta?.announce !== true) continue;
        const participants = Array.isArray(meta.participants) ? meta.participants : [];
        const isAdmin = participants.some((p) => {
          if (!(p?.isAdmin || p?.isSuperAdmin)) return false;
          const id = p.id || {};
          const serialized = String(id._serialized || '');
          const user = String(id.user || '');
          return (!!meSerialized && serialized === meSerialized) || (!!meUser && user === meUser);
        });
        if (!isAdmin) continue;
        targets.push({
          id: String(chat.id?._serialized || chat.id || ''),
          name: String(chat.name || ''),
        });
      }
      await destroyClient(active);
      state = { linkState: 'done', qr: '', error: '', targets };
    } catch (err) {
      await destroyClient(active);
      state = { ...state, linkState: 'error', qr: '', error: err?.message || String(err) };
    }
  };

  const startLink = () => {
    if (['starting', 'qr', 'listing'].includes(state.linkState)) return getState();
    state = { linkState: 'starting', qr: '', error: '', targets: [] };
    void runLink();
    return getState();
  };

  const unlink = async () => {
    await destroyClient();
    fs.rmSync(profileDir, { recursive: true, force: true });
    state = { linkState: 'idle', qr: '', error: '', targets: [] };
    return getState();
  };

  const sendProduct = async ({ targetId, post, imagePath }) => {
    if (!fs.existsSync(profileDir)) throw new Error(NOT_LINKED);
    let active = null;
    try {
      active = await createClient();
      await new Promise((resolve, reject) => {
        let settled = false;
        let timer = null;
        const finish = (fn, value) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          fn(value);
        };
        timer = setTimeout(() => finish(reject, new Error('WhatsApp did not connect within 60 seconds')), 60000);
        active.on('ready', () => finish(resolve));
        active.on('auth_failure', () => finish(reject, new Error(NOT_LINKED)));
        Promise.resolve(active.initialize()).catch((err) => {
          const msg = err?.message || String(err);
          finish(reject, /auth|session|logged|link/i.test(msg) ? new Error(NOT_LINKED) : new Error(msg));
        });
      });
      const { MessageMedia } = await loadModule();
      if (post?.mode === 'photo' && imagePath) {
        const media = MessageMedia.fromFilePath(imagePath);
        await active.sendMessage(targetId, media, { caption: post.text });
      } else {
        await active.sendMessage(targetId, post?.text ?? '');
      }
    } finally {
      await destroyClient(active);
    }
  };

  const sendDirect = async ({ chatId, text, pdfPath }) => {
    if (!fs.existsSync(profileDir)) throw new Error(NOT_LINKED);
    let active = null;
    try {
      active = await createClient();
      await new Promise((resolve, reject) => {
        let settled = false;
        let timer = null;
        const finish = (fn, value) => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          fn(value);
        };
        timer = setTimeout(() => finish(reject, new Error('WhatsApp did not connect within 60 seconds')), 60000);
        active.on('ready', () => finish(resolve));
        active.on('auth_failure', () => finish(reject, new Error(NOT_LINKED)));
        Promise.resolve(active.initialize()).catch((err) => {
          const msg = err?.message || String(err);
          finish(reject, /auth|session|logged|link/i.test(msg) ? new Error(NOT_LINKED) : new Error(msg));
        });
      });
      if (pdfPath) {
        const { MessageMedia } = await loadModule();
        const media = MessageMedia.fromFilePath(pdfPath);
        await active.sendMessage(chatId, media, { caption: text ?? '' });
      } else {
        await active.sendMessage(chatId, text ?? '');
      }
    } finally {
      await destroyClient(active);
    }
  };

  const destroy = async () => {
    await destroyClient();
  };

  return { getState, startLink, unlink, sendProduct, sendDirect, destroy };
}
