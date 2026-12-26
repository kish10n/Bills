// Server-side stock channels tests:
//   - Telegram Bot API client with stubbed fetch;
//   - WhatsApp worker with a fake module through VBILL_WHATSAPP_MODULE;
//   - spawned server routes, posting cycle, and scheduler on a temp VBILL_HOME.
// Run: node --test scripts/stock-channels-server-test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { telegramApi, checkTelegramChannel, sendTelegramProduct } from '../src/utils/telegramClient.js';
import { createWhatsAppWorker } from '../src/utils/whatsappWorker.js';
import { installChannelPosting, startChannelScheduler } from '../src/utils/channelServer.js';

const withFetch = async (stub, fn) => {
  const real = globalThis.fetch;
  globalThis.fetch = stub;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
};

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('telegram check calls getMe then getChat and returns channel title/username', async () => {
  const calls = [];
  await withFetch(async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/getMe')) return jsonResponse({ ok: true, result: { id: 1, is_bot: true, username: 'bot' } });
    return jsonResponse({ ok: true, result: { id: -1001, type: 'channel', title: 'My Channel', username: 'mychannel' } });
  }, async () => {
    const out = await checkTelegramChannel({ token: 'TOKEN', chatId: '@mychannel' });
    assert.deepEqual(out, { title: 'My Channel', username: 'mychannel' });
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://api.telegram.org/botTOKEN/getMe');
  assert.equal(calls[1].url, 'https://api.telegram.org/botTOKEN/getChat');
  assert.deepEqual(JSON.parse(calls[1].init.body), { chat_id: '@mychannel' });
});

test('telegram check rejects a chat that is not a channel', async () => {
  await withFetch(async (url) => {
    if (url.endsWith('/getMe')) return jsonResponse({ ok: true, result: { id: 1 } });
    return jsonResponse({ ok: true, result: { id: 1, type: 'group', title: 'Group' } });
  }, async () => {
    await assert.rejects(
      checkTelegramChannel({ token: 'TOKEN', chatId: '@group' }),
      /That chat is not a Telegram channel\. Use the channel's @username or numeric id\./,
    );
  });
});

test('telegram sendMessage sends JSON body', async () => {
  let seen = null;
  await withFetch(async (url, init) => {
    seen = { url, init };
    return jsonResponse({ ok: true, result: { message_id: 5 } });
  }, async () => {
    await sendTelegramProduct({ token: 'TOKEN', chatId: '-1001', post: { mode: 'text', text: 'hello' } });
  });
  assert.equal(seen.url, 'https://api.telegram.org/botTOKEN/sendMessage');
  assert.equal(seen.init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(seen.init.body), { chat_id: '-1001', text: 'hello' });
});

test('telegram sendPhoto sends FormData with photo and caption', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-tg-photo-'));
  const imagePath = path.join(dir, 'p.jpg');
  fs.writeFileSync(imagePath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  let seen = null;
  await withFetch(async (url, init) => {
    seen = { url, init };
    return jsonResponse({ ok: true, result: { message_id: 6 } });
  }, async () => {
    await sendTelegramProduct({
      token: 'TOKEN',
      chatId: '-1001',
      post: { mode: 'photo', text: 'caption text' },
      imagePath,
    });
  });
  assert.equal(seen.url, 'https://api.telegram.org/botTOKEN/sendPhoto');
  assert.equal(seen.init.headers, undefined);
  assert.ok(seen.init.body instanceof FormData);
  assert.equal(seen.init.body.get('chat_id'), '-1001');
  assert.equal(seen.init.body.get('caption'), 'caption text');
  const photo = seen.init.body.get('photo');
  assert.equal(photo.name, 'product.jpg');
  assert.equal(photo.type, 'image/jpeg');
  assert.equal(photo.size, 4);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('telegram ok:false uses Telegram description and never leaks the token', async () => {
  const token = 'SECRET_TOKEN_123';
  await withFetch(async () => jsonResponse({ ok: false, description: 'Bad Request: chat not found' }), async () => {
    await assert.rejects(telegramApi(token, 'getChat', { chat_id: 'x' }), (err) => {
      assert.equal(err.message, 'Bad Request: chat not found');
      assert.ok(!err.message.includes(token));
      assert.ok(!err.message.includes('api.telegram.org'));
      return true;
    });
  });
  await withFetch(async () => new Response('Unauthorized', { status: 401 }), async () => {
    await assert.rejects(telegramApi(token, 'getMe', {}), (err) => {
      assert.equal(err.message, 'Telegram error 401');
      assert.ok(!err.message.includes(token));
      return true;
    });
  });
  await withFetch(async (url) => {
    throw new Error(`connect failed ${url}`);
  }, async () => {
    await assert.rejects(telegramApi(token, 'getMe', {}), (err) => {
      assert.ok(!err.message.includes(token));
      assert.ok(!err.message.includes('api.telegram.org'));
      return true;
    });
  });
});

// ---- WhatsApp worker with a fake module ------------------------------------
const CHATS = [
  { id: { _serialized: 'g1@g.us' }, name: 'Community Announcements', isGroup: true, groupMetadata: { announce: true, participants: [{ id: { _serialized: '919999@c.us', user: '919999' }, isAdmin: true }] } },
  { id: { _serialized: 'g2@g.us' }, name: 'Chatty Group', isGroup: true, groupMetadata: { announce: false, participants: [{ id: { _serialized: '919999@c.us', user: '919999' }, isAdmin: true }] } },
  { id: { _serialized: 'g3@g.us' }, name: 'Not Admin', isGroup: true, groupMetadata: { announce: true, participants: [{ id: { _serialized: '919999@c.us', user: '919999' }, isAdmin: false }] } },
  { id: { _serialized: 'g4@g.us' }, name: 'Someone Else Admin', isGroup: true, groupMetadata: { announce: true, participants: [{ id: { _serialized: '918888@c.us', user: '918888' }, isAdmin: true }] } },
  { id: { _serialized: 'c1@c.us' }, name: 'Direct Chat', isGroup: false },
  { id: { _serialized: 'g5@g.us' }, name: 'Owner Announcements', isGroup: true, groupMetadata: { announce: true, participants: [{ id: { user: '919999' }, isSuperAdmin: true }] } },
];
const FAKE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-wa-fake-'));
const FAKE_MODULE = path.join(FAKE_DIR, 'fake-whatsapp.mjs');
fs.writeFileSync(FAKE_MODULE, `
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
if (!globalThis.__wa) {
  globalThis.__wa = {
    localAuth: [], options: [], clients: [], media: [], sends: [], destroyed: 0,
    config: { readyDelayMs: 20, chats: ${JSON.stringify(CHATS)} },
  };
}
export class LocalAuth {
  constructor(options) {
    this.options = options;
    if (options?.dataPath) fs.mkdirSync(options.dataPath, { recursive: true });
    globalThis.__wa.localAuth.push(options);
  }
}
export class MessageMedia {
  constructor(mimetype, data, filename) { this.mimetype = mimetype; this.data = data; this.filename = filename; }
  static fromFilePath(filePath) { globalThis.__wa.media.push(filePath); return { media: filePath }; }
}
export class Client extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.info = { wid: { _serialized: '919999@c.us', user: '919999' } };
    globalThis.__wa.options.push(options);
    globalThis.__wa.clients.push(this);
  }
  async initialize() {
    if (globalThis.__wa.config.initError) throw new Error(globalThis.__wa.config.initError);
    await new Promise((r) => setTimeout(r, 5));
    this.emit('qr', 'RAW_QR_STRING');
    await new Promise((r) => setTimeout(r, globalThis.__wa.config.readyDelayMs ?? 20));
    if (globalThis.__wa.config.authFail) { this.emit('auth_failure', 'Logged out'); return; }
    this.emit('ready');
  }
  async getChats() {
    if (globalThis.__wa.config.chatsError) throw new Error(globalThis.__wa.config.chatsError);
    return globalThis.__wa.config.chats || [];
  }
  async sendMessage(...args) {
    if (globalThis.__wa.config.sendError) throw new Error(globalThis.__wa.config.sendError);
    globalThis.__wa.sends.push(args);
    if (process.env.FAKE_WA_LOG) fs.appendFileSync(process.env.FAKE_WA_LOG, JSON.stringify(args) + '\\n');
    return { id: 'msg' };
  }
  async destroy() { globalThis.__wa.destroyed += 1; }
}
export default { Client, LocalAuth, MessageMedia };
`);
process.env.VBILL_WHATSAPP_MODULE = FAKE_MODULE;
after(() => fs.rmSync(FAKE_DIR, { recursive: true, force: true }));

const resetFake = (config = {}) => {
  globalThis.__wa = {
    localAuth: [],
    options: [],
    clients: [],
    media: [],
    sends: [],
    destroyed: 0,
    config: { readyDelayMs: 20, chats: [], ...config },
  };
};

const waitFor = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 10));
  }
  return false;
};

test('whatsapp link starts once, shows QR, lists admin announcement groups, and destroys browser', async () => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-wa-home-'));
  resetFake({ chats: CHATS, readyDelayMs: 150 });
  const worker = createWhatsAppWorker({ appHome });
  const first = worker.startLink();
  const second = worker.startLink();
  assert.equal(first.linkState, 'starting');
  assert.equal(second.linkState, 'starting');
  assert.ok(await waitFor(() => worker.getState().linkState === 'qr'));
  assert.equal(worker.getState().qr, 'RAW_QR_STRING');
  const third = worker.startLink();
  assert.equal(third.linkState, 'qr');
  assert.ok(await waitFor(() => worker.getState().linkState === 'done'));
  const state = worker.getState();
  assert.deepEqual(state.targets, [
    { id: 'g1@g.us', name: 'Community Announcements' },
    { id: 'g5@g.us', name: 'Owner Announcements' },
  ]);
  assert.equal(state.qr, '');
  assert.equal(globalThis.__wa.clients.length, 1, 'second startLink does not start another client');
  assert.equal(globalThis.__wa.localAuth[0].dataPath, path.join(appHome, 'whatsapp-profile'));
  assert.equal(globalThis.__wa.localAuth[0].clientId, 'v-bill');
  assert.equal(process.env.PUPPETEER_CACHE_DIR, path.join(appHome, 'whatsapp-browser'));
  const opts = globalThis.__wa.options[0];
  assert.equal(opts.puppeteer.headless, true);
  assert.ok(opts.puppeteer.args.includes('--no-sandbox'));
  assert.equal(globalThis.__wa.destroyed, 1, 'browser destroyed after link');
  await worker.destroy();
  fs.rmSync(appHome, { recursive: true, force: true });
});

test('whatsapp sendProduct sends photo caption and text, destroying browser after each', async () => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-wa-home-'));
  fs.mkdirSync(path.join(appHome, 'whatsapp-profile'), { recursive: true });
  resetFake({});
  const worker = createWhatsAppWorker({ appHome });
  await worker.sendProduct({ targetId: 'g1@g.us', post: { mode: 'photo', text: 'cap' }, imagePath: '/tmp/p.jpg' });
  assert.deepEqual(globalThis.__wa.media, ['/tmp/p.jpg']);
  assert.deepEqual(globalThis.__wa.sends[0], ['g1@g.us', { media: '/tmp/p.jpg' }, { caption: 'cap' }]);
  assert.equal(globalThis.__wa.destroyed, 1);
  await worker.sendProduct({ targetId: 'g1@g.us', post: { mode: 'text', text: 'hello' } });
  assert.deepEqual(globalThis.__wa.sends[1], ['g1@g.us', 'hello']);
  assert.equal(globalThis.__wa.destroyed, 2);
  await worker.destroy();
  fs.rmSync(appHome, { recursive: true, force: true });
});

test('whatsapp unlink removes profile directory and clears targets', async () => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-wa-home-'));
  const profile = path.join(appHome, 'whatsapp-profile');
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, 'session.txt'), 'x');
  resetFake({ chats: CHATS });
  const worker = createWhatsAppWorker({ appHome });
  worker.startLink();
  assert.ok(await waitFor(() => worker.getState().linkState === 'done'));
  assert.equal(worker.getState().targets.length, 2);
  await worker.unlink();
  assert.equal(fs.existsSync(profile), false);
  const state = worker.getState();
  assert.equal(state.linkState, 'idle');
  assert.deepEqual(state.targets, []);
  fs.rmSync(appHome, { recursive: true, force: true });
});

test('whatsapp sendProduct rejects a missing session or auth failure', async () => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-wa-home-'));
  resetFake({});
  const worker = createWhatsAppWorker({ appHome });
  const want = 'WhatsApp session is not linked. Link WhatsApp again in Settings.';
  await assert.rejects(
    worker.sendProduct({ targetId: 'g1@g.us', post: { mode: 'text', text: 'hi' } }),
    (err) => err.message === want,
  );
  fs.mkdirSync(path.join(appHome, 'whatsapp-profile'), { recursive: true });
  resetFake({ authFail: true });
  await assert.rejects(
    worker.sendProduct({ targetId: 'g1@g.us', post: { mode: 'text', text: 'hi' } }),
    (err) => err.message === want,
  );
  assert.equal(globalThis.__wa.destroyed, 1, 'browser destroyed after auth failure');
  await worker.destroy();
  fs.rmSync(appHome, { recursive: true, force: true });
});

test('whatsapp sendDirect sends text and PDF via the linked session and rejects unlinked', async () => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-wa-home-'));
  resetFake({});
  const worker = createWhatsAppWorker({ appHome });
  const want = 'WhatsApp session is not linked. Link WhatsApp again in Settings.';
  await assert.rejects(
    async () => worker.sendDirect({ chatId: '919876543210@c.us', text: 'Hi' }),
    (err) => err.message === want,
  );
  fs.mkdirSync(path.join(appHome, 'whatsapp-profile'), { recursive: true });
  resetFake({});
  await worker.sendDirect({ chatId: '919876543210@c.us', text: 'Hi' });
  assert.deepEqual(globalThis.__wa.sends[0], ['919876543210@c.us', 'Hi']);
  assert.equal(globalThis.__wa.destroyed, 1);
  const pdf = path.join(appHome, 'send.pdf');
  fs.writeFileSync(pdf, '%PDF-1.4 test');
  await worker.sendDirect({ chatId: '919876543210@c.us', text: 'Hi', pdfPath: pdf });
  assert.deepEqual(globalThis.__wa.media, [pdf]);
  assert.deepEqual(globalThis.__wa.sends[1], ['919876543210@c.us', { media: pdf }, { caption: 'Hi' }]);
  assert.equal(globalThis.__wa.destroyed, 2);
  await worker.destroy();
  fs.rmSync(appHome, { recursive: true, force: true });
});

test('stock channel routes, test post, WhatsApp link and unlink on a temp VBILL_HOME server', async (t) => {
  const ROOT = path.resolve(fileURLToPath(import.meta.url), '..', '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-stock-channels-'));
  const app = path.join(temp, 'app');
  const books = path.join(temp, 'books');
  fs.mkdirSync(app);
  fs.mkdirSync(path.join(books, 'data/products'), { recursive: true });
  fs.mkdirSync(path.join(books, 'data/product-images'), { recursive: true });
  for (const file of ['server.js', 'package.json', 'src/utils.js',
    ...fs.readdirSync(path.join(ROOT, 'src/utils')).filter((n) => n.endsWith('.js')).map((n) => `src/utils/${n}`)]) {
    fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), path.join(app, file));
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(app, 'node_modules'), 'junction');
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  fs.writeFileSync(path.join(books, 'data/port.txt'), String(port));
  fs.writeFileSync(path.join(books, 'data/profile.json'), JSON.stringify({ businessName: 'Acme Traders' }));
  const writeProduct = (id, product) =>
    fs.writeFileSync(path.join(books, `data/products/${id}.json`), JSON.stringify({ id, ...product }));
  writeProduct('apple', { name: 'Apple', stock: 5, unit: 'box' });
  writeProduct('mango', { name: 'Mango', stock: 3, unit: 'kg', image: 'mango-abc.jpg' });
  writeProduct('service', { name: 'Service', kind: 'service', stock: 5, unit: 'hr' });
  writeProduct('empty', { name: 'Empty', stock: 0, unit: 'pc' });
  writeProduct('zinc', { name: 'Zinc', stock: 2, unit: 'kg' });
  writeProduct('zlong', { name: 'Zlong', stock: 1, unit: 'u'.repeat(4100) });
  fs.writeFileSync(path.join(books, 'data/product-images/mango-abc.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

  const tgLog = path.join(temp, 'telegram-calls.log');
  const tgMode = path.join(temp, 'telegram-mode.txt');
  const waLog = path.join(temp, 'wa-sends.log');
  fs.writeFileSync(tgMode, 'ok');
  const preload = path.join(temp, 'mock-telegram.mjs');
  fs.writeFileSync(preload, `
import fs from 'node:fs';
const realFetch = globalThis.fetch;
const LOG = process.env.MOCK_TG_LOG;
const MODE = process.env.MOCK_TG_MODE;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input?.url || String(input);
  const m = /^https:\\/\\/api\\.telegram\\.org\\/bot([^/]+)\\/([^/?]+)/.exec(url);
  if (!m) return realFetch(input, init);
  const method = m[2];
  let body = {};
  if (init?.body instanceof FormData) {
    for (const [k, v] of init.body.entries()) body[k] = typeof v === 'string' ? v : { name: v.name, type: v.type, size: v.size };
  } else if (typeof init?.body === 'string') {
    try { body = JSON.parse(init.body); } catch { /* ignore */ }
  }
  fs.appendFileSync(LOG, JSON.stringify({ method, token: m[1], body }) + '\\n');
  const mode = fs.existsSync(MODE) ? fs.readFileSync(MODE, 'utf8').trim() : 'ok';
  if (method === 'getMe') return json({ ok: true, result: { id: 1, is_bot: true, username: 'testbot' } });
  if (method === 'getChat') {
    if (body.chat_id === '@group') return json({ ok: true, result: { id: -2, type: 'group', title: 'Not a channel' } });
    return json({ ok: true, result: { id: -1001, type: 'channel', title: 'Test Channel', username: 'testchannel' } });
  }
  if (method === 'sendMessage' || method === 'sendPhoto') {
    const text = String(body.text || body.caption || '');
    if (mode.startsWith('fail:') && text.includes(mode.slice(5))) return json({ ok: false, description: 'Forced failure' });
    return json({ ok: true, result: { message_id: 1 } });
  }
  return json({ ok: true, result: {} });
};
`);
  const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, path.join(app, 'server.js')], {
    cwd: app,
    env: {
      ...process.env,
      VBILL_HOME: books,
      VBILL_DEVICE_ACCESS: '', VBILL_PHONE_ACCESS: '',
      VBILL_PIN: '',
      VBILL_CHANNEL_GAP_MS: '1',
      VBILL_WHATSAPP_MODULE: FAKE_MODULE,
      FAKE_WA_LOG: waLog,
      MOCK_TG_LOG: tgLog,
      MOCK_TG_MODE: tgMode,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  t.after(async () => {
    if (child.exitCode === null) {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await exited;
    }
    fs.rmSync(temp, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  const api = async (method, url, body) => {
    const r = await fetch(base + url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  let ready = false;
  for (let i = 0; i < 200; i += 1) {
    try {
      if ((await api('GET', '/api/products')).status === 200) {
        ready = true;
        break;
      }
    } catch {
      /* starting */
    }
    if (child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, output);

  const readLines = (file) => (fs.existsSync(file)
    ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : []);
  const tgCalls = () => readLines(tgLog);
  const waSends = () => readLines(waLog);
  const clearFile = (file) => { if (fs.existsSync(file)) fs.writeFileSync(file, ''); };
  const readConfig = () => JSON.parse(fs.readFileSync(path.join(books, 'channels.json'), 'utf8'));
  const waitStatus = async (fn, ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const r = await api('GET', '/api/channels/status');
      if (r.status === 200 && fn(r.json)) return r.json;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    return null;
  };

  let r = await api('GET', '/api/channels');
  assert.equal(r.status, 200);
  assert.equal(r.json.config.telegramTokenSet, false);
  assert.equal('telegramToken' in r.json.config, false);
  assert.equal(r.json.config.schedule.mode, 'off');
  assert.equal(fs.existsSync(path.join(books, 'data/channels.json')), false);

  r = await api('POST', '/api/channels', {
    schedule: { mode: 'interval', intervalHours: 0, startTime: '09:00', endTime: '18:00', dailyTimes: ['09:00'] },
  });
  assert.equal(r.status, 400);
  assert.ok(r.json.error);

  r = await api('POST', '/api/channels', {
    title: 'Weekend Stock', template: '', telegramToken: 'TOKEN_ABC',
    telegramChannelId: '@testchannel', telegramEnabled: true,
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.telegramTokenSet, true);
  assert.equal('telegramToken' in r.json, false);
  assert.equal(fs.existsSync(path.join(books, 'channels.json')), true);
  assert.equal(fs.existsSync(path.join(books, 'data/channels.json')), false);
  assert.equal(readConfig().telegramToken, 'TOKEN_ABC');
  assert.equal(readConfig().template, '{title}\n{date}\n\n{name} — {stock} {unit}');

  r = await api('POST', '/api/channels', { telegramToken: '', title: 'Weekend Stock' });
  assert.equal(r.status, 200);
  assert.equal(readConfig().telegramToken, 'TOKEN_ABC');

  const { isPcOnly } = await import('../src/utils/deviceAccess.js');
  assert.equal(isPcOnly({ path: '/api/channels', method: 'POST' }), true);
  assert.equal(isPcOnly({ path: '/api/channels/status', method: 'GET' }), true);

  clearFile(tgLog);
  r = await api('POST', '/api/channels/telegram/check', {});
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, title: 'Test Channel', username: 'testchannel' });
  assert.equal(tgCalls().find((c) => c.method === 'getChat').token, 'TOKEN_ABC');
  r = await api('POST', '/api/channels/telegram/check', { chatId: '@group' });
  assert.equal(r.status, 400);
  assert.equal(r.json.ok, false);
  assert.ok(!JSON.stringify(r.json).includes('TOKEN_ABC'));

  clearFile(tgLog);
  r = await api('POST', '/api/channels/test');
  assert.equal(r.status, 202);
  assert.deepEqual(r.json, { started: true });
  let st = await waitStatus((j) => j.status && j.status.running === false && j.status.finishedAt && j.status.trigger === 'test');
  assert.ok(st, 'test cycle finished');
  const testSends = tgCalls().filter((c) => c.method === 'sendMessage');
  assert.equal(testSends.length, 1);
  assert.equal(testSends[0].body.chat_id, '@testchannel');
  assert.match(testSends[0].body.text, /^Weekend Stock\n/);
  assert.match(testSends[0].body.text, /Apple — 5 box/);
  assert.equal(readConfig().lastSlotAt, '');

  r = await api('POST', '/api/channels/whatsapp/link', {});
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'Tick the acknowledgement first');

  r = await api('POST', '/api/channels/whatsapp/link', { riskAccepted: true });
  assert.equal(r.status, 202);
  assert.ok(['starting', 'qr', 'listing', 'done'].includes(r.json.state.linkState));
  st = await waitStatus((j) => j.whatsapp && j.whatsapp.linkState === 'done');
  assert.ok(st, 'WhatsApp link finished');
  assert.equal(readConfig().whatsappRiskAccepted, true);
  r = await api('GET', '/api/channels');
  assert.equal(r.json.config.whatsappLinked, true);
  assert.deepEqual(r.json.config.whatsappTargets.map((x) => x.id), ['g1@g.us', 'g5@g.us']);

  r = await api('POST', '/api/channels', {
    whatsappEnabled: true,
    whatsappTarget: { id: 'g1@g.us', name: 'Community Announcements' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.whatsappTarget.id, 'g1@g.us');

  clearFile(tgLog);
  clearFile(waLog);
  r = await api('POST', '/api/channels/test');
  assert.equal(r.status, 202);
  st = await waitStatus((j) => j.status && j.status.running === false && j.status.trigger === 'test' && j.status.finishedAt && j.status.sent?.whatsapp === 1);
  assert.ok(st, 'test post reached WhatsApp');
  assert.equal(tgCalls().filter((c) => c.method === 'sendMessage').length, 1);
  const wa = waSends();
  assert.equal(wa.length, 1);
  assert.equal(wa[0][0], 'g1@g.us');
  assert.match(wa[0][1], /Apple — 5 box/);

  // PC WhatsApp shares use the linked session: text, then PDF upload and send.
  clearFile(waLog);
  r = await api('POST', '/api/channels/whatsapp/send', { phone: '919876543210', caption: 'Hi' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true });
  assert.ok(await waitFor(() => waSends().some((s) => s[0] === '919876543210@c.us')), 'send route reached the client chat');
  assert.deepEqual(waSends().find((s) => s[0] === '919876543210@c.us'), ['919876543210@c.us', 'Hi']);

  const upload = await fetch(`${base}/api/channels/whatsapp/pdf?name=${encodeURIComponent('..\\..\\Invoice INV-1.pdf')}`, {
    method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: Buffer.from('%PDF-1.4 share'),
  });
  assert.equal(upload.status, 200);
  const uploaded = await upload.json();
  assert.equal(uploaded.ok, true);
  assert.equal(uploaded.fileName, 'Invoice INV-1.pdf');
  assert.match(uploaded.fileName, /^[A-Za-z0-9 _.-]+\.pdf$/);
  const notPdf = await fetch(`${base}/api/channels/whatsapp/pdf?name=x.pdf`, {
    method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body: Buffer.from('MZ not a pdf'),
  });
  assert.equal(notPdf.status, 400);
  assert.equal((await notPdf.json()).error, 'not-a-pdf');

  clearFile(waLog);
  r = await api('POST', '/api/channels/whatsapp/send', { phone: '919876543210', caption: 'Hi PDF', fileName: uploaded.fileName });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true });
  assert.ok(await waitFor(() => waSends().length > 0 && typeof waSends()[0][1] === 'object'), 'PDF send reached the client chat');
  const pdfSend = waSends()[0];
  assert.equal(pdfSend[0], '919876543210@c.us');
  assert.ok(String(pdfSend[1].media).endsWith(uploaded.fileName));
  assert.deepEqual(pdfSend[2], { caption: 'Hi PDF' });

  r = await api('POST', '/api/channels/whatsapp/unlink', {});
  assert.equal(r.status, 200);
  assert.equal(r.json.whatsappTarget, null);
  assert.equal(r.json.whatsappTargets.length, 0);
  assert.equal(r.json.whatsappLinked, false);
  assert.equal(fs.existsSync(path.join(books, 'whatsapp-profile')), false);

  r = await api('POST', '/api/channels/whatsapp/send', { phone: '919876543210', caption: 'Hi' });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /not linked/i);

  // Empty stock: set every product's stock to 0 through the API, then Send test post.
  const products = (await api('GET', '/api/products')).json;
  for (const p of products) {
    const saved = await api('POST', '/api/products', { ...p, stock: 0 });
    assert.equal(saved.status, 200);
  }
  r = await api('POST', '/api/channels/test');
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'Nothing in stock to post');

  // The Telegram token never leaves channels.json: not in exports or routes.
  const exported = await api('GET', '/api/export');
  assert.equal(exported.status, 200);
  assert.ok(!JSON.stringify(exported.json).includes('TOKEN_ABC'));
  const statusRes = await api('GET', '/api/channels/status');
  assert.equal(statusRes.status, 200);
  assert.ok(!('telegramToken' in statusRes.json));
  const cleared = await api('POST', '/api/channels', { clearTelegramToken: true });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.json.telegramTokenSet, false);
  assert.ok(!('telegramToken' in cleared.json));
  assert.equal(readConfig().telegramToken, '');
  r = await api('POST', '/api/channels/test');
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'No destination configured');
});

test('shared scheduler posts a schedule cycle, continues past failures, skips long products, offline and missed slots', async () => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-chan-sched-'));
  const dataDir = path.join(appHome, 'data');
  const prodDir = path.join(dataDir, 'products');
  const imgDir = path.join(dataDir, 'product-images');
  fs.mkdirSync(prodDir, { recursive: true });
  fs.mkdirSync(imgDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'profile.json'), JSON.stringify({ businessName: 'Acme Traders' }));
  const writeProduct = (id, product) =>
    fs.writeFileSync(path.join(prodDir, `${id}.json`), JSON.stringify({ id, ...product }));
  writeProduct('apple', { name: 'Apple', stock: 5, unit: 'box' });
  writeProduct('mango', { name: 'Mango', stock: 3, unit: 'kg', image: 'mango-abc.jpg' });
  writeProduct('zinc', { name: 'Zinc', stock: 2, unit: 'kg' });
  writeProduct('zlong', { name: 'Zlong', stock: 1, unit: 'u'.repeat(4100) });
  fs.writeFileSync(path.join(imgDir, 'mango-abc.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const channelsFile = path.join(appHome, 'channels.json');
  const errorsLog = path.join(dataDir, 'errors.log');
  const writeChannels = (cfg) => fs.writeFileSync(channelsFile, JSON.stringify(cfg));
  const baseChannels = () => ({
    version: 1,
    title: '',
    template: '{title}\n{date}\n\n{name} — {stock} {unit}',
    telegramToken: 'TOKEN_SCHED',
    telegramChannelId: '@testchannel',
    telegramEnabled: true,
    whatsappEnabled: false,
    whatsappRiskAccepted: false,
    whatsappTarget: null,
    whatsappTargets: [],
    whatsappLinked: false,
    schedule: { mode: 'daily', intervalHours: 4, startTime: '09:00', endTime: '18:00', dailyTimes: ['09:00'] },
    lastSlotAt: '',
    status: {
      running: false, trigger: null, startedAt: '', finishedAt: '', total: 0, processed: 0,
      sent: { telegram: 0, whatsapp: 0 }, failed: { telegram: 0, whatsapp: 0 }, skipped: [], lastError: '',
    },
  });
  let offline = false;
  const ctx = {
    APP_HOME: appHome,
    DATA_DIR: dataDir,
    PROFILE_PATH: path.join(dataDir, 'profile.json'),
    PRODUCT_IMAGES_DIR: imgDir,
    readAllFromDir: (dir) => {
      const full = path.join(dataDir, dir);
      if (!fs.existsSync(full)) return [];
      return fs.readdirSync(full).filter((f) => f.endsWith('.json'))
        .map((f) => JSON.parse(fs.readFileSync(path.join(full, f), 'utf8')));
    },
    readJSON: (file, fallback = null) => {
      try {
        return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
      } catch {
        return fallback;
      }
    },
    writeJSON: (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2)),
    logFatal: (err, source) => fs.appendFileSync(errorsLog, `[${source}] ${err.message || err}\n`),
    offlineMode: () => offline,
    imagePathFor: (p) => (p?.image && fs.existsSync(path.join(imgDir, p.image)) ? path.join(imgDir, p.image) : null),
  };
  const calls = [];
  let failZinc = false;
  const realFetch = globalThis.fetch;
  const previousGap = process.env.VBILL_CHANNEL_GAP_MS;
  process.env.VBILL_CHANNEL_GAP_MS = '1';
  globalThis.fetch = async (url, init) => {
    const m = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/([^/?]+)/.exec(String(url));
    if (!m) return realFetch(url, init);
    const method = m[2];
    let body = {};
    if (init?.body instanceof FormData) {
      for (const [k, v] of init.body.entries()) {
        body[k] = typeof v === 'string' ? v : { name: v.name, type: v.type, size: v.size };
      }
    } else if (typeof init?.body === 'string') {
      body = JSON.parse(init.body);
    }
    calls.push({ method, body });
    if (method === 'sendMessage' || method === 'sendPhoto') {
      const text = String(body.text || body.caption || '');
      if (failZinc && text.includes('Zinc')) {
        return jsonResponse({ ok: false, description: 'Forced failure' });
      }
      return jsonResponse({ ok: true, result: { message_id: 1 } });
    }
    return jsonResponse({ ok: true, result: {} });
  };
  try {
    // First due slot: all in-stock products, A-Z, photo for Mango, skip Zlong.
    writeChannels(baseChannels());
    let current = new Date(2026, 11, 19, 8, 59, 50).getTime();
    const sched = startChannelScheduler(ctx, { intervalMs: 0, now: () => current });
    current = new Date(2026, 11, 19, 9, 0, 5).getTime();
    await sched.tick();
    const afterFirst = JSON.parse(fs.readFileSync(channelsFile, 'utf8'));
    assert.equal(afterFirst.lastSlotAt, new Date(2026, 11, 19, 9, 0).toISOString());
    assert.equal(afterFirst.status.trigger, 'schedule');
    assert.equal(afterFirst.status.running, false);
    assert.equal(afterFirst.status.total, 4);
    assert.equal(afterFirst.status.processed, 4);
    assert.equal(afterFirst.status.sent.telegram, 3);
    assert.equal(afterFirst.status.failed.telegram, 0);
    assert.deepEqual(afterFirst.status.skipped, ['Zlong']);
    const sends = calls.filter((c) => c.method === 'sendMessage' || c.method === 'sendPhoto');
    assert.equal(sends.length, 3);
    assert.equal(sends[0].method, 'sendMessage');
    assert.match(sends[0].body.text, /^Acme Traders\n/);
    assert.match(sends[0].body.text, /Apple — 5 box/);
    assert.equal(sends[1].method, 'sendPhoto');
    assert.match(sends[1].body.caption, /Mango — 3 kg/);
    assert.equal(sends[1].body.photo.name, 'product.jpg');
    assert.equal(sends[2].method, 'sendMessage');
    assert.match(sends[2].body.text, /Zinc — 2 kg/);
    assert.ok(fs.readFileSync(errorsLog, 'utf8').includes('Skipped product "Zlong"'));

    current = new Date(2026, 11, 19, 9, 0, 35).getTime();
    const beforeSecondTick = calls.length;
    await sched.tick();
    assert.equal(calls.length, beforeSecondTick, 'second tick does not repeat the slot');
    assert.equal(JSON.parse(fs.readFileSync(channelsFile, 'utf8')).lastSlotAt, afterFirst.lastSlotAt);
    sched.stop();

    // Forced failure on one product still posts the others.
    failZinc = true;
    writeChannels(baseChannels());
    calls.length = 0;
    current = new Date(2026, 11, 20, 8, 59, 50).getTime();
    const schedFail = startChannelScheduler(ctx, { intervalMs: 0, now: () => current });
    current = new Date(2026, 11, 20, 9, 0, 5).getTime();
    await schedFail.tick();
    const afterFail = JSON.parse(fs.readFileSync(channelsFile, 'utf8'));
    assert.equal(afterFail.status.sent.telegram, 2);
    assert.equal(afterFail.status.failed.telegram, 1);
    assert.equal(afterFail.status.lastError, 'Forced failure');
    assert.equal(afterFail.status.processed, 4);
    schedFail.stop();

    // Offline mode advances the slot and records the skip without sending.
    failZinc = false;
    offline = true;
    writeChannels(baseChannels());
    calls.length = 0;
    current = new Date(2026, 11, 21, 8, 59, 50).getTime();
    const schedOffline = startChannelScheduler(ctx, { intervalMs: 0, now: () => current });
    current = new Date(2026, 11, 21, 9, 0, 5).getTime();
    await schedOffline.tick();
    const afterOffline = JSON.parse(fs.readFileSync(channelsFile, 'utf8'));
    assert.equal(calls.length, 0);
    assert.equal(afterOffline.lastSlotAt, new Date(2026, 11, 21, 9, 0).toISOString());
    assert.equal(afterOffline.status.lastError, 'Skipped scheduled post: Offline mode is on');
    assert.equal(afterOffline.status.skippedOfflineAt, afterOffline.lastSlotAt);
    schedOffline.stop();

    // A slot missed before server start is skipped.
    offline = false;
    writeChannels(baseChannels());
    calls.length = 0;
    current = new Date(2026, 11, 22, 12, 0, 0).getTime();
    const schedMissed = startChannelScheduler(ctx, { intervalMs: 0, now: () => current });
    current = new Date(2026, 11, 22, 12, 0, 5).getTime();
    await schedMissed.tick();
    assert.equal(calls.length, 0);
    const afterMissed = JSON.parse(fs.readFileSync(channelsFile, 'utf8'));
    assert.equal(afterMissed.lastSlotAt, '');
    assert.equal(afterMissed.status.trigger, null);
    schedMissed.stop();

    // Empty stock skips a scheduled cycle with a skipped status.
    writeChannels(baseChannels());
    const stash = `${prodDir}-stash`;
    fs.renameSync(prodDir, stash);
    fs.mkdirSync(prodDir);
    calls.length = 0;
    current = new Date(2026, 11, 23, 8, 59, 50).getTime();
    const schedEmpty = startChannelScheduler(ctx, { intervalMs: 0, now: () => current });
    current = new Date(2026, 11, 23, 9, 0, 5).getTime();
    await schedEmpty.tick();
    assert.equal(calls.length, 0);
    const afterEmpty = JSON.parse(fs.readFileSync(channelsFile, 'utf8'));
    assert.equal(afterEmpty.status.skippedEmpty, true);
    assert.equal(afterEmpty.status.total, 0);
    assert.equal(afterEmpty.status.processed, 0);
    assert.equal(afterEmpty.status.lastError, '');
    schedEmpty.stop();
    fs.rmSync(prodDir, { recursive: true, force: true });
    fs.renameSync(stash, prodDir);
  } finally {
    globalThis.fetch = realFetch;
    if (previousGap === undefined) delete process.env.VBILL_CHANNEL_GAP_MS;
    else process.env.VBILL_CHANNEL_GAP_MS = previousGap;
    fs.rmSync(appHome, { recursive: true, force: true });
  }
});

// ---- extra Telegram client edge cases --------------------------------------
test('telegram errors map timeout, network and non-JSON, and scrub token in descriptions', async () => {
  const token = 'SECRET_EDGE_TOKEN';
  await withFetch(async () => {
    const err = new Error('timed out');
    err.name = 'TimeoutError';
    throw err;
  }, async () => {
    await assert.rejects(telegramApi(token, 'getMe', {}), /Telegram request failed: timed out/);
  });
  await withFetch(async () => { throw new Error('socket closed'); }, async () => {
    await assert.rejects(telegramApi(token, 'getMe', {}), /Telegram request failed: network error/);
  });
  await withFetch(async () => new Response('bad gateway', { status: 502 }), async () => {
    await assert.rejects(telegramApi(token, 'getMe', {}), (err) => err.message === 'Telegram error 502');
  });
  await withFetch(async () => jsonResponse({ ok: false, description: `Unauthorized ${token} again ${token}` }), async () => {
    await assert.rejects(telegramApi(token, 'getMe', {}), (err) => {
      assert.equal(err.message, 'Unauthorized [token] again [token]');
      assert.ok(!err.message.includes(token));
      return true;
    });
  });
});

test('telegram check stops when getMe fails and tolerates missing channel fields', async () => {
  let calls = 0;
  await withFetch(async () => {
    calls += 1;
    return jsonResponse({ ok: false, description: 'Unauthorized' });
  }, async () => {
    await assert.rejects(checkTelegramChannel({ token: 'T', chatId: '@c' }), /Unauthorized/);
  });
  assert.equal(calls, 1, 'getChat is not called after getMe fails');

  await withFetch(async (url) => {
    if (url.endsWith('/getMe')) return jsonResponse({ ok: true, result: {} });
    return jsonResponse({ ok: true, result: { type: 'channel' } });
  }, async () => {
    assert.deepEqual(await checkTelegramChannel({ token: 'T', chatId: '@c' }), { title: '', username: '' });
  });
});

test('telegram photo mode without an image falls back to sendMessage', async () => {
  let seen = null;
  await withFetch(async (url, init) => {
    seen = { url, init };
    return jsonResponse({ ok: true, result: { message_id: 1 } });
  }, async () => {
    await sendTelegramProduct({
      token: 'TOKEN', chatId: '-1001', post: { mode: 'photo', text: 'caption only' }, imagePath: '',
    });
  });
  assert.equal(seen.url, 'https://api.telegram.org/botTOKEN/sendMessage');
  assert.deepEqual(JSON.parse(seen.init.body), { chat_id: '-1001', text: 'caption only' });
});

// ---- extra WhatsApp worker edge cases --------------------------------------
test('whatsapp link failures set error state and destroy the browser', async () => {
  const wantDestroyed = async (config, pattern) => {
    const appHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-wa-edge-'));
    resetFake(config);
    const worker = createWhatsAppWorker({ appHome });
    worker.startLink();
    assert.ok(await waitFor(() => worker.getState().linkState === 'error'));
    assert.match(worker.getState().error, pattern);
    assert.equal(worker.getState().qr, '');
    assert.equal(globalThis.__wa.destroyed, 1);
    await worker.destroy();
    fs.rmSync(appHome, { recursive: true, force: true });
  };
  await wantDestroyed({ authFail: true }, /Logged out/);
  await wantDestroyed({ initError: 'initialize exploded' }, /initialize exploded/);
  await wantDestroyed({ chatsError: 'chats unavailable' }, /chats unavailable/);
});

test('whatsapp sendProduct cleans up on send or initialize errors and maps missing session errors', async () => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-wa-edge-'));
  fs.mkdirSync(path.join(appHome, 'whatsapp-profile'), { recursive: true });
  const worker = createWhatsAppWorker({ appHome });
  try {
    resetFake({ sendError: 'send failed' });
    await assert.rejects(worker.sendProduct({ targetId: 'g', post: { mode: 'text', text: 'hi' } }), /send failed/);
    assert.equal(globalThis.__wa.destroyed, 1, 'browser destroyed after send failure');

    resetFake({ initError: 'session logged out' });
    await assert.rejects(
      worker.sendProduct({ targetId: 'g', post: { mode: 'text', text: 'hi' } }),
      (err) => err.message === 'WhatsApp session is not linked. Link WhatsApp again in Settings.',
    );
    assert.equal(globalThis.__wa.destroyed, 1, 'browser destroyed after initialize rejection');

    resetFake({ initError: 'unexpected boom' });
    await assert.rejects(worker.sendProduct({ targetId: 'g', post: { mode: 'text', text: 'hi' } }), /unexpected boom/);

    resetFake({});
    await worker.sendProduct({ targetId: 'g', post: { mode: 'photo', text: 'no image' } });
    assert.deepEqual(globalThis.__wa.sends[0], ['g', 'no image']);
  } finally {
    await worker.destroy();
    fs.rmSync(appHome, { recursive: true, force: true });
  }
});

test('whatsapp link handles null/empty chat lists, unlink without profile and copies state', async () => {
  const appHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-wa-edge-'));
  resetFake({ chats: [null, {}, { isGroup: true, groupMetadata: { announce: true } }] });
  const worker = createWhatsAppWorker({ appHome });
  try {
    worker.startLink();
    assert.ok(await waitFor(() => worker.getState().linkState === 'done'));
    assert.deepEqual(worker.getState().targets, []);

    resetFake({ chats: CHATS });
    worker.startLink();
    assert.ok(await waitFor(() => worker.getState().targets.length === 2));
    const copy = worker.getState();
    copy.targets[0].name = 'MUTATED';
    copy.targets.push({ id: 'extra', name: 'Extra' });
    assert.equal(worker.getState().targets[0].name, 'Community Announcements');
    assert.equal(worker.getState().targets.length, 2);

    await worker.unlink();
    assert.equal(worker.getState().linkState, 'idle');
    await worker.unlink();
  } finally {
    await worker.destroy();
    fs.rmSync(appHome, { recursive: true, force: true });
  }
});

// ---- route and scheduler unit tests with an in-memory handler app ----------
const makeChannelRouteApp = () => {
  const routes = new Map();
  return {
    routes,
    get: (url, fn) => routes.set(`GET ${url}`, fn),
    post: (url, fn) => routes.set(`POST ${url}`, fn),
  };
};

const callChannelRoute = async (app, method, url, { body, params, query } = {}) => {
  let status = 200;
  let payload;
  const res = {
    status(code) { status = code; return res; },
    json(data) { payload = data; return res; },
  };
  const handler = app.routes.get(`${method} ${url}`);
  assert.ok(handler, `route ${method} ${url} exists`);
  await handler({ body, params: params || {}, query: query || {}, socket: { encrypted: false }, headers: {} }, res);
  return { status, body: payload };
};

const makeChannelRouteCtx = (home, { products = [], profile = { businessName: 'Acme Traders' }, offline = false, errors = [] } = {}) => {
  const dataDir = path.join(home, 'data');
  const prodDir = path.join(dataDir, 'products');
  const imgDir = path.join(dataDir, 'product-images');
  fs.mkdirSync(prodDir, { recursive: true });
  fs.mkdirSync(imgDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'profile.json'), JSON.stringify(profile));
  for (const product of products) {
    fs.writeFileSync(path.join(prodDir, `${product.id}.json`), JSON.stringify(product));
  }
  const ctx = {
    APP_HOME: home,
    PROFILE_PATH: path.join(dataDir, 'profile.json'),
    PRODUCT_IMAGES_DIR: imgDir,
    readAllFromDir: (dir) => {
      const full = path.join(dataDir, dir);
      if (!fs.existsSync(full)) return [];
      return fs.readdirSync(full).filter((n) => n.endsWith('.json'))
        .map((n) => JSON.parse(fs.readFileSync(path.join(full, n), 'utf8')));
    },
    readJSON: (file, fallback = null) => {
      try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback; }
      catch { return fallback; }
    },
    writeJSON: (file, data) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data, null, 2));
    },
    logFatal: (err) => { errors.push(err?.message || String(err)); },
    offlineMode: () => offline,
    imagePathFor: (p) => (p?.image && fs.existsSync(path.join(imgDir, p.image)) ? path.join(imgDir, p.image) : null),
  };
  return { ctx, errors, dataDir, prodDir };
};

const waitChannelFile = async (file, pred, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (pred(parsed)) return parsed;
    } catch { /* not written yet */ }
    await new Promise((r) => setTimeout(r, 15));
  }
  return null;
};

test('channel config routes hide tokens, clear/keep correctly and reject invalid saves atomically', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-chan-route-'));
  try {
    const file = path.join(home, 'channels.json');
    fs.writeFileSync(file, '{not valid json');
    const { ctx } = makeChannelRouteCtx(home);
    const app = makeChannelRouteApp();
    installChannelPosting(app, ctx);

    let r = await callChannelRoute(app, 'GET', '/api/channels');
    assert.equal(r.status, 200);
    assert.equal(r.body.config.telegramTokenSet, false);
    assert.equal('telegramToken' in r.body.config, false);
    assert.equal(r.body.config.schedule.mode, 'off');
    assert.deepEqual(r.body.config.whatsappTargets, []);

    fs.rmSync(file);
    r = await callChannelRoute(app, 'POST', '/api/channels', {
      body: {
        title: 'Must Not Save',
        schedule: { mode: 'interval', intervalHours: 0, startTime: '09:00', endTime: '18:00' },
      },
    });
    assert.equal(r.status, 400);
    assert.ok(r.body.error);
    assert.equal(fs.existsSync(file), false, 'invalid save writes nothing');

    r = await callChannelRoute(app, 'POST', '/api/channels', { body: { telegramToken: '  TOKEN_ONE  ', title: 'First' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.telegramTokenSet, true);
    assert.ok(!('telegramToken' in r.body));
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).telegramToken, 'TOKEN_ONE');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).title, 'First');

    r = await callChannelRoute(app, 'POST', '/api/channels', { body: { telegramToken: '   ', title: 'Second' } });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).telegramToken, 'TOKEN_ONE');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).title, 'Second');

    r = await callChannelRoute(app, 'POST', '/api/channels', { body: { telegramToken: 123, title: 'Third' } });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).telegramToken, 'TOKEN_ONE');

    r = await callChannelRoute(app, 'POST', '/api/channels', { body: { template: '   ' } });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).template, '{title}\n{date}\n\n{name} — {stock} {unit}');

    r = await callChannelRoute(app, 'POST', '/api/channels', { body: { clearTelegramToken: true } });
    assert.equal(r.status, 200);
    assert.equal(r.body.telegramTokenSet, false);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).telegramToken, '');
    assert.ok(!('telegramToken' in r.body));

    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    saved.whatsappLinked = true;
    saved.whatsappTargets = [{ id: 'g1', name: 'Group One' }];
    fs.writeFileSync(file, JSON.stringify(saved));
    r = await callChannelRoute(app, 'POST', '/api/channels', { body: { whatsappTarget: 'g1' } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.whatsappTarget, { id: 'g1', name: 'Group One' });
    r = await callChannelRoute(app, 'POST', '/api/channels', { body: { whatsappTarget: 'missing' } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.whatsappTarget, { id: 'missing', name: '' });
    r = await callChannelRoute(app, 'POST', '/api/channels', { body: { whatsappTarget: null } });
    assert.equal(r.status, 200);
    assert.equal(r.body.whatsappTarget, null);

    const status = await callChannelRoute(app, 'GET', '/api/channels/status');
    assert.equal(status.status, 200);
    assert.ok(!('telegramToken' in status.body));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('stale running status resets on startup and wrong-shape channels files use defaults', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-chan-stale-'));
  try {
    const { ctx } = makeChannelRouteCtx(home);
    fs.writeFileSync(path.join(home, 'channels.json'), JSON.stringify({ status: { running: true }, schedule: { mode: 'off' } }));
    const app = makeChannelRouteApp();
    installChannelPosting(app, ctx);
    const r = await callChannelRoute(app, 'GET', '/api/channels');
    assert.equal(r.status, 200);
    assert.equal(r.body.status.running, false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'channels.json'), 'utf8')).status.running, false);

    const home2 = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-chan-shape-'));
    try {
      const { ctx: ctx2 } = makeChannelRouteCtx(home2);
      fs.writeFileSync(path.join(home2, 'channels.json'), '["wrong"]');
      const app2 = makeChannelRouteApp();
      installChannelPosting(app2, ctx2);
      const r2 = await callChannelRoute(app2, 'GET', '/api/channels');
      assert.equal(r2.status, 200);
      assert.equal(r2.body.config.version, 1);
      assert.equal(r2.body.config.template, '{title}\n{date}\n\n{name} — {stock} {unit}');
    } finally {
      fs.rmSync(home2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('telegram check route validates fields, does not persist body tokens and classifies errors without leaking', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-chan-tgcheck-'));
  try {
    const file = path.join(home, 'channels.json');
    const { ctx } = makeChannelRouteCtx(home);
    const app = makeChannelRouteApp();
    installChannelPosting(app, ctx);

    let r = await callChannelRoute(app, 'POST', '/api/channels/telegram/check', { body: {} });
    assert.equal(r.status, 400);
    assert.deepEqual(r.body, { ok: false, error: 'Telegram bot token is missing' });

    fs.writeFileSync(file, JSON.stringify({ telegramToken: 'SAVED_TOKEN' }));
    r = await callChannelRoute(app, 'POST', '/api/channels/telegram/check', { body: {} });
    assert.equal(r.status, 400);
    assert.deepEqual(r.body, { ok: false, error: 'Telegram channel is missing' });

    const seen = [];
    await withFetch(async (url, init) => {
      seen.push({ url, body: JSON.parse(init.body || '{}') });
      if (url.endsWith('/getMe')) return jsonResponse({ ok: true, result: { id: 1 } });
      return jsonResponse({ ok: true, result: { type: 'channel', title: 'Other', username: 'other' } });
    }, async () => {
      r = await callChannelRoute(app, 'POST', '/api/channels/telegram/check', { body: { token: ' BODY_TOKEN ', chatId: '@other' } });
    });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, title: 'Other', username: 'other' });
    assert.ok(seen.some((x) => x.url.includes('/botBODY_TOKEN/getChat')));
    assert.equal(seen.find((x) => x.url.endsWith('/getChat')).body.chat_id, '@other');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).telegramToken, 'SAVED_TOKEN');

    await withFetch(async () => {
      const err = new Error('timeout');
      err.name = 'TimeoutError';
      throw err;
    }, async () => {
      r = await callChannelRoute(app, 'POST', '/api/channels/telegram/check', { body: { chatId: '@c' } });
    });
    assert.equal(r.status, 502);
    assert.equal(r.body.ok, false);
    assert.match(r.body.error, /timed out/);
    assert.ok(!r.body.error.includes('SAVED_TOKEN'));
    assert.ok(!r.body.error.includes('api.telegram.org'));

    await withFetch(async () => jsonResponse({ ok: false, description: 'Unauthorized SAVED_TOKEN' }, 401), async () => {
      r = await callChannelRoute(app, 'POST', '/api/channels/telegram/check', { body: { chatId: '@c' } });
    });
    assert.equal(r.status, 400);
    assert.equal(r.body.ok, false);
    assert.equal(r.body.error, 'Unauthorized [token]');
    assert.ok(!r.body.error.includes('SAVED_TOKEN'));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('whatsapp link accepts saved acknowledgement, syncs targets and unlink keeps public config', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-chan-linkack-'));
  try {
    const file = path.join(home, 'channels.json');
    fs.writeFileSync(file, JSON.stringify({ whatsappRiskAccepted: true }));
    const { ctx } = makeChannelRouteCtx(home);
    const app = makeChannelRouteApp();
    installChannelPosting(app, ctx);
    resetFake({ chats: [] });
    let r = await callChannelRoute(app, 'POST', '/api/channels/whatsapp/link', { body: {} });
    assert.equal(r.status, 202);
    let done = null;
    for (let i = 0; i < 100 && !done; i += 1) {
      const st = await callChannelRoute(app, 'GET', '/api/channels/status');
      if (st.body.whatsapp?.linkState === 'done') done = st.body;
      else await new Promise((res) => setTimeout(res, 10));
    }
    assert.ok(done, 'link finished');
    assert.deepEqual(done.whatsapp.targets, []);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).whatsappRiskAccepted, true);

    r = await callChannelRoute(app, 'POST', '/api/channels/whatsapp/unlink', { body: {} });
    assert.equal(r.status, 200);
    assert.equal(r.body.whatsappLinked, false);
    assert.equal(r.body.whatsappTarget, null);
    assert.ok(!('telegramToken' in r.body));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('send test validates destinations and concurrency and works offline without moving lastSlotAt', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-chan-testpost-'));
  try {
    const file = path.join(home, 'channels.json');
    fs.writeFileSync(file, JSON.stringify({
      telegramToken: 'TOKEN', telegramChannelId: '@chan', telegramEnabled: true, lastSlotAt: 'keep-me',
    }));
    const { ctx } = makeChannelRouteCtx(home, {
      products: [{ id: 'apple', name: 'Apple', stock: 5, unit: 'box' }], offline: true,
    });
    const app = makeChannelRouteApp();
    installChannelPosting(app, ctx);
    resetFake({});

    let startedResolve;
    const started = new Promise((resolve) => { startedResolve = resolve; });
    let releaseFetch;
    let sendCalls = 0;
    await withFetch((url) => {
      if (url.includes('/sendMessage')) { sendCalls += 1; startedResolve(); }
      return new Promise((resolve) => {
        releaseFetch = () => resolve(jsonResponse({ ok: true, result: { message_id: 1 } }));
      });
    }, async () => {
      let r = await callChannelRoute(app, 'POST', '/api/channels/test', { body: {} });
      assert.equal(r.status, 202);
      assert.deepEqual(r.body, { started: true });
      await started;
      r = await callChannelRoute(app, 'POST', '/api/channels/test', { body: {} });
      assert.equal(r.status, 409);
      assert.equal(r.body.error, 'A post cycle is already running');
      releaseFetch();
      const done = await waitChannelFile(file, (cfg) => cfg.status && cfg.status.running === false && cfg.status.finishedAt);
      assert.ok(done, 'cycle finished');
    });
    assert.equal(sendCalls, 1);
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(cfg.status.trigger, 'test');
    assert.equal(cfg.status.sent.telegram, 1);
    assert.equal(cfg.status.failed.telegram, 0);
    assert.equal(cfg.status.lastError, '');
    assert.equal(cfg.lastSlotAt, 'keep-me');

    const home2 = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-chan-testpost2-'));
    try {
      const { ctx: emptyCtx } = makeChannelRouteCtx(home2, { products: [] });
      const emptyApp = makeChannelRouteApp();
      installChannelPosting(emptyApp, emptyCtx);
      let r = await callChannelRoute(emptyApp, 'POST', '/api/channels/test', { body: {} });
      assert.equal(r.status, 400);
      assert.equal(r.body.error, 'No destination configured');

      fs.writeFileSync(path.join(home2, 'channels.json'), JSON.stringify({
        telegramToken: 'TG_TOKEN', telegramChannelId: '@c', telegramEnabled: true,
      }));
      r = await callChannelRoute(emptyApp, 'POST', '/api/channels/test', { body: {} });
      assert.equal(r.status, 400);
      assert.equal(r.body.error, 'Nothing in stock to post');
    } finally {
      fs.rmSync(home2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a failing destination is counted independently and the other still sends once', async () => {
  const makeHome = () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-chan-indep-'));
    fs.mkdirSync(path.join(home, 'whatsapp-profile'), { recursive: true });
    fs.writeFileSync(path.join(home, 'channels.json'), JSON.stringify({
      telegramToken: 'TG_TOKEN', telegramChannelId: '@c', telegramEnabled: true,
      whatsappEnabled: true, whatsappLinked: true, whatsappTarget: { id: 'g1', name: 'Group One' },
      whatsappRiskAccepted: true,
    }));
    const { ctx } = makeChannelRouteCtx(home, {
      products: [{ id: 'apple', name: 'Apple', stock: 5, unit: 'box' }],
    });
    return { home, ctx };
  };

  const first = makeHome();
  try {
    const app = makeChannelRouteApp();
    installChannelPosting(app, first.ctx);
    resetFake({ sendError: 'WhatsApp down' });
    let tgCalls = 0;
    await withFetch(async () => { tgCalls += 1; return jsonResponse({ ok: true, result: { message_id: 1 } }); }, async () => {
      const r = await callChannelRoute(app, 'POST', '/api/channels/test', { body: {} });
      assert.equal(r.status, 202);
      const done = await waitChannelFile(path.join(first.home, 'channels.json'), (cfg) => cfg.status?.running === false && cfg.status?.finishedAt);
      assert.ok(done);
    });
    const cfg = JSON.parse(fs.readFileSync(path.join(first.home, 'channels.json'), 'utf8'));
    assert.equal(cfg.status.sent.telegram, 1);
    assert.equal(cfg.status.failed.whatsapp, 1);
    assert.equal(cfg.status.lastError, 'WhatsApp down');
    assert.equal(tgCalls, 1);
    assert.equal(globalThis.__wa.destroyed, 1);
  } finally {
    fs.rmSync(first.home, { recursive: true, force: true });
  }

  const second = makeHome();
  try {
    const app = makeChannelRouteApp();
    installChannelPosting(app, second.ctx);
    resetFake({});
    let tgCalls = 0;
    await withFetch(async () => {
      tgCalls += 1;
      return jsonResponse({ ok: false, description: 'Telegram down' });
    }, async () => {
      const r = await callChannelRoute(app, 'POST', '/api/channels/test', { body: {} });
      assert.equal(r.status, 202);
      const done = await waitChannelFile(path.join(second.home, 'channels.json'), (cfg) => cfg.status?.running === false && cfg.status?.finishedAt);
      assert.ok(done);
    });
    const cfg = JSON.parse(fs.readFileSync(path.join(second.home, 'channels.json'), 'utf8'));
    assert.equal(cfg.status.sent.whatsapp, 1);
    assert.equal(cfg.status.failed.telegram, 1);
    assert.equal(cfg.status.lastError, 'Telegram down');
    assert.equal(tgCalls, 1, 'no automatic retry');
    assert.equal(globalThis.__wa.sends.length, 1, 'WhatsApp attempted once');
  } finally {
    fs.rmSync(second.home, { recursive: true, force: true });
  }
});

test('an over-long product is skipped without attempting either destination', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-chan-skipall-'));
  try {
    fs.mkdirSync(path.join(home, 'whatsapp-profile'), { recursive: true });
    fs.writeFileSync(path.join(home, 'channels.json'), JSON.stringify({
      telegramToken: 'TG_TOKEN', telegramChannelId: '@c', telegramEnabled: true,
      whatsappEnabled: true, whatsappLinked: true, whatsappTarget: { id: 'g1', name: 'Group One' },
      whatsappRiskAccepted: true,
    }));
    const { ctx, errors } = makeChannelRouteCtx(home, {
      products: [{ id: 'long', name: 'Long', stock: 1, unit: 'u'.repeat(4100) }],
    });
    const app = makeChannelRouteApp();
    installChannelPosting(app, ctx);
    resetFake({});
    let tgCalls = 0;
    await withFetch(async () => { tgCalls += 1; return jsonResponse({ ok: true, result: {} }); }, async () => {
      const r = await callChannelRoute(app, 'POST', '/api/channels/test', { body: {} });
      assert.equal(r.status, 202);
      const done = await waitChannelFile(path.join(home, 'channels.json'), (cfg) => cfg.status?.running === false && cfg.status?.finishedAt);
      assert.ok(done);
    });
    const cfg = JSON.parse(fs.readFileSync(path.join(home, 'channels.json'), 'utf8'));
    assert.deepEqual(cfg.status.skipped, ['Long']);
    assert.equal(cfg.status.sent.telegram, 0);
    assert.equal(cfg.status.sent.whatsapp, 0);
    assert.equal(tgCalls, 0);
    assert.equal(globalThis.__wa.sends.length, 0);
    assert.equal(globalThis.__wa.destroyed, 0);
    assert.ok(errors.some((e) => /Skipped product "Long"/.test(e)));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
