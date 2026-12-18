// The real server's update endpoints, with GitHub mocked in a preload:
//   - /api/check-update reads the latest kish10n/Bills release, skips it in
//     offline mode, still checks when the user clicks Check for Updates, and
//     fails closed when GitHub cannot be read;
//   - an installed Windows Setup copy runs the Setup updater (not the old
//     "install by hand" stub), reports a release without the Setup, and
//     refuses a download that is not a Windows program before running it.
//
// Run: node scripts/app-update-server-test.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '..', '..');
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const PORT = 47473;
let passed = 0;
let failed = 0;
const ok = (cond, label, extra = '') => {
  if (cond) { passed += 1; console.log(`  ok ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label} ${extra}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-app-update-test-'));
const APP = path.join(T, 'app');
const BOOKS = path.join(T, 'books');
const CALLS = path.join(T, 'github-calls.log');
const MODE = path.join(T, 'github-mode.txt');
const setMode = (mode) => fs.writeFileSync(MODE, mode);
const RELEASE_URL = 'https://api.github.com/repos/kish10n/Bills/releases/latest';
const SETUP_URL = 'https://github.com/kish10n/Bills/releases/download/v9.9.9/V-Bill-Windows-Setup.exe';

for (const f of ['server.js', 'package.json', 'src/utils.js', ...fs.readdirSync(path.join(ROOT, 'src', 'utils')).filter((n) => n.endsWith('.js')).map((n) => `src/utils/${n}`)]) {
  fs.mkdirSync(path.dirname(path.join(APP, f)), { recursive: true });
  fs.copyFileSync(path.join(ROOT, f), path.join(APP, f));
}
fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(APP, 'node_modules'), 'junction');
fs.mkdirSync(path.join(BOOKS, 'data'), { recursive: true });
fs.writeFileSync(path.join(BOOKS, 'data', 'port.txt'), String(PORT));
setMode('ok');

const preload = path.join(T, 'mock-fetch.mjs');
fs.writeFileSync(preload, `
import { appendFileSync, readFileSync } from 'node:fs';
const realFetch = globalThis.fetch;
const RELEASE_URL = ${JSON.stringify(RELEASE_URL)};
const SETUP_URL = ${JSON.stringify(SETUP_URL)};
const LOG = process.env.MOCK_FETCH_LOG;
const mode = () => readFileSync(process.env.MOCK_FETCH_MODE_FILE, 'utf8').trim();
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input?.url || String(input);
  if (url === RELEASE_URL || url === SETUP_URL) {
    if (LOG) appendFileSync(LOG, url + '\\n');
    if (url === SETUP_URL) return new Response('<html>not a Windows program</html>', { status: 200, headers: { 'content-length': '30' } });
    const currentMode = mode();
    if (currentMode === 'down') return new Response('down', { status: 503 });
    if (currentMode === 'no-asset') return json({ tag_name: 'v9.9.9', body: '- Something new', html_url: 'https://github.com/kish10n/Bills/releases/tag/v9.9.9', published_at: '2026-12-18T00:00:00Z', assets: [] });
    return json({
      tag_name: 'v9.9.9',
      body: '- Something new',
      html_url: 'https://github.com/kish10n/Bills/releases/tag/v9.9.9',
      published_at: '2026-12-18T00:00:00Z',
      assets: [{ name: 'V-Bill-Windows-Setup.exe', size: 30, digest: 'sha256:' + 'a'.repeat(64), browser_download_url: SETUP_URL }],
    });
  }
  return realFetch(input, init);
};
`);

const children = [];
function start() {
  const child = spawn(process.execPath, ['--import', pathToFileURL(preload).href, path.join(APP, 'server.js')], {
    cwd: APP,
    env: { ...process.env, VBILL_HOME: BOOKS, MOCK_FETCH_LOG: CALLS, MOCK_FETCH_MODE_FILE: MODE },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.out = '';
  child.stdout.on('data', (d) => { child.out += d; });
  child.stderr.on('data', (d) => { child.out += d; });
  child.exited = new Promise((r) => child.on('exit', r));
  children.push(child);
  return child;
}
async function stop(child) {
  child.kill();
  await child.exited;
}
async function until(fn, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await fn()) return true;
  return false;
}
async function api(method, url, body) {
  const r = await fetch(`http://127.0.0.1:${PORT}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const calls = () => (fs.existsSync(CALLS) ? fs.readFileSync(CALLS, 'utf8').trim().split('\n').filter(Boolean) : []);

try {
  const server = start();
  ok(await until(async () => (await api('GET', '/api/version').catch(() => ({}))).status === 200, 30000), 'server starts on the test books', server.out);

  // Offline mode: an automatic check makes no request.
  fs.writeFileSync(path.join(BOOKS, 'data', 'local-prefs.json'), JSON.stringify({ gst_offlineMode: '1' }));
  const offline = (await api('GET', '/api/check-update')).json;
  ok(offline?.current === APP_VERSION && offline?.updateAvailable === false && offline?.offlineMode === true,
    'offline mode: automatic check says offline and offers nothing', JSON.stringify(offline));
  ok(calls().length === 0, 'offline mode: no GitHub request was made');

  // The button the user clicks still checks while offline mode is on.
  const clicked = (await api('GET', '/api/check-update?now=1')).json;
  ok(clicked?.latest === '9.9.9' && clicked?.updateAvailable === true,
    'Check for Updates button: reads the latest release even in offline mode', JSON.stringify(clicked));
  ok(clicked?.releaseTag === 'v9.9.9' && clicked?.releaseUrl === 'https://github.com/kish10n/Bills/releases/tag/v9.9.9'
    && clicked?.releaseNotes === '- Something new' && clicked?.updateHint === null && clicked?.downloadUrl === null,
  'the update answer carries the tag, notes, release page and install hint', JSON.stringify(clicked));
  ok(calls().length === 1 && calls()[0] === RELEASE_URL, 'the check asks the kish10n/Bills latest release', JSON.stringify(calls()));

  // With offline mode off, the automatic check works too.
  fs.writeFileSync(path.join(BOOKS, 'data', 'local-prefs.json'), '{}');
  const auto = (await api('GET', '/api/check-update')).json;
  ok(auto?.updateAvailable === true && calls().length === 2, 'normal mode: the automatic check offers the newer release');

  // GitHub unreadable: no update is offered, and no version from main is guessed.
  setMode('down');
  const failedCheck = (await api('GET', '/api/check-update')).json;
  ok(failedCheck?.current === APP_VERSION && failedCheck?.latest === null && failedCheck?.updateAvailable === false
    && failedCheck?.error === 'Could not check for updates', 'GitHub unreadable: the check fails closed', JSON.stringify(failedCheck));
  await stop(server);

  // An installed Setup copy runs updateWithSetup (installed.txt present).
  fs.writeFileSync(path.join(APP, 'installed.txt'), 'Installed by V-Bill Setup\n');
  setMode('no-asset');
  const installed = start();
  ok(await until(async () => (await api('GET', '/api/version').catch(() => ({}))).status === 200, 30000), 'installed-copy server starts', installed.out);
  const noAsset = await api('POST', '/api/control-panel/launch-script', { action: 'update' });
  ok(noAsset.json?.ok === false && /Setup is not on GitHub yet/i.test(noAsset.json?.error || ''),
    'installed copy: a release without the Setup says so', JSON.stringify(noAsset.json));
  ok(!calls().includes(SETUP_URL), 'installed copy: no download is tried when the Setup asset is missing');

  setMode('ok');
  const update = await api('POST', '/api/control-panel/launch-script', { action: 'update' });
  ok(update.json?.ok === false && /not a Windows program/i.test(update.json?.error || ''),
    'installed copy: downloads the release Setup and refuses a non-Windows download before running it', JSON.stringify(update.json));
  ok(!/installed by hand/i.test(update.json?.error || ''), 'installed copy: the old manual-only stub is gone');
  ok(calls().includes(SETUP_URL), 'installed copy: the Setup asset comes from the latest release');
  await stop(installed);
} finally {
  for (const child of children) {
    if (child.exitCode === null) { try { child.kill(); } catch { /* already gone */ } }
  }
  await sleep(300);
  fs.rmSync(T, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} failed, ${passed} passed\n` : `\nall ${passed} passed\n`);
process.exit(failed ? 1 : 0);
