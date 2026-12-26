// Encrypted backup copies, passphrase-protected restores and key-file
// exclusion. Runs temp books only (VBILL_HOME), never repository data/.
// Run: node scripts/backup-encryption-test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  deriveKey, makeContainer, openContainer,
  writeKeyFile, readKeyFile, keyPath,
} from '../src/utils/backupEncryption.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const today = () => new Date().toLocaleDateString('sv-SE');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return true;
    if (Date.now() > end) return false;
    await sleep(100);
  }
};

async function startServer(t, seed) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-backupenc-'));
  const app = path.join(temp, 'app');
  const books = path.join(temp, 'books');
  fs.mkdirSync(app);
  fs.mkdirSync(books);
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
  fs.mkdirSync(path.join(books, 'data'), { recursive: true });
  fs.writeFileSync(path.join(books, 'data/port.txt'), String(port));
  const writeData = (rel, value) => {
    const file = path.join(books, 'data', rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2));
  };
  writeData('profile.json', { businessName: 'Test Traders' });
  writeData('bills/b1.json', { id: 'b1', invoiceNumber: 'INV-1', clientName: 'Ravi', totalAmount: 100 });
  if (seed) seed({ temp, app, books, writeData });
  const child = spawn(process.execPath, [path.join(app, 'server.js')], {
    cwd: app,
    env: {
      ...process.env, VBILL_HOME: books, VBILL_PHONE_ACCESS: '', VBILL_PIN: '',
      VBILL_DEVICE_ACCESS: '', VBILL_DEVICE_PORT: '', VBILL_DEVICE_LISTEN: '', VBILL_DEVICE_HOSTS: '',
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
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, json, text };
  };
  const ready = await until(async () => {
    try { return (await api('GET', '/api/profile')).status === 200; } catch { return false; }
  }, 20000);
  assert.ok(ready, output);
  return { temp, app, books, api, port, output: () => output };
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('container roundtrips files; wrong passphrase and tampering throw', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-vbenc-'));
  try {
    const info = writeKeyFile(keyPath(dir), 'correct horse battery');
    const bin = Buffer.from([0, 1, 2, 255, 13, 10, 0]);
    const files = new Map([
      ['profile.json', Buffer.from('{"businessName":"Test"}')],
      ['bills/b1.json', Buffer.from('{"id":"b1"}')],
      ['logo.bin', bin],
    ]);
    const container = makeContainer(files, info.key, { salt: info.salt, params: info.params });
    assert.equal(container.subarray(0, 6).toString(), 'VBENC1');
    assert.equal(container.includes(Buffer.from('Test')), false, 'plaintext is not visible in the container');

    const opened = openContainer(container, 'correct horse battery');
    assert.deepEqual([...opened.keys()].sort(), ['bills/b1.json', 'logo.bin', 'profile.json']);
    assert.equal(opened.get('profile.json').toString(), '{"businessName":"Test"}');
    assert.deepEqual(opened.get('logo.bin'), bin);

    assert.throws(() => openContainer(container, 'wrong passphrase'), (e) => e.code === 'bad-passphrase');
    const tampered = Buffer.from(container);
    tampered[tampered.length - 1] ^= 0x01;
    assert.throws(() => openContainer(tampered, 'correct horse battery'), (e) => e.code === 'bad-passphrase');
    const badMagic = Buffer.from(container);
    badMagic[0] = 0x58;
    assert.throws(() => openContainer(badMagic, 'correct horse battery'), (e) => e.code === 'bad-container');

    const disk = readKeyFile(keyPath(dir));
    assert.deepEqual(disk.key, info.key);
    assert.equal(deriveKey('x', info.salt, info.params).length, 32);
    const raw = fs.readFileSync(keyPath(dir), 'utf8');
    assert.equal(raw.includes('correct horse battery'), false, 'key file never holds the passphrase');
    assert.equal(readKeyFile(path.join(dir, 'missing.json')), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a daily backup never carries backup-key.json', async (t) => {
  const s = await startServer(t, ({ writeData }) => {
    writeData('backup-key.json', { salt: '00'.repeat(16), params: { N: 1024, r: 8, p: 1 }, key: '11'.repeat(32) });
  });
  // Wait for any daily backup that started on its own, then ask for one.
  const r = await s.api('POST', '/api/backups/now', {});
  assert.ok([200, 429].includes(r.status), `backup now answered ${r.status}: ${s.output()}`);
  const dir = path.join(s.books, 'data', 'backups', today());
  assert.ok(await until(() => fs.existsSync(dir), 20000), `daily backup was not made\n${s.output()}`);
  assert.equal(fs.existsSync(path.join(dir, 'profile.json')), true, 'the backup has the books');
  assert.equal(fs.existsSync(path.join(dir, 'backup-key.json')), false, 'the key file is never in a backup');
});

test('encrypting replaces the plaintext extra copy; turning it off returns to plaintext', async (t) => {
  const s = await startServer(t);
  const extraRoot = path.join(s.temp, 'extra');
  fs.mkdirSync(extraRoot);
  const copiesIn = path.join(extraRoot, 'V-Bill Backups');
  const date = today();

  // With no passphrase set the extra folder gets the plaintext folder copy.
  let r = await s.api('POST', '/api/backup-folder', { path: extraRoot });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  assert.equal(fs.existsSync(path.join(copiesIn, date)), true, 'plaintext copy exists when off');
  assert.equal(fs.existsSync(path.join(copiesIn, `${date}.vbenc`)), false);

  r = await s.api('GET', '/api/backup-encryption');
  assert.deepEqual(r.json, { on: false });

  // A short passphrase is refused and nothing is saved.
  r = await s.api('POST', '/api/backup-encryption', { passphrase: 'short' });
  assert.equal(r.status, 400);
  assert.equal(r.json.code, 'bad-request');
  assert.equal(fs.existsSync(path.join(s.books, 'data', 'backup-key.json')), false);

  // Turning it on replaces today's plaintext copy with one .vbenc container.
  r = await s.api('POST', '/api/backup-encryption', { passphrase: 'Correct horse battery' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.on, true);
  assert.equal(fs.existsSync(path.join(copiesIn, date)), false, 'plaintext folder copy is gone');
  const containerFile = path.join(copiesIn, `${date}.vbenc`);
  assert.equal(fs.existsSync(containerFile), true, 'encrypted copy replaces it');
  const container = fs.readFileSync(containerFile);
  assert.equal(container.subarray(0, 6).toString(), 'VBENC1');
  assert.equal(container.includes(Buffer.from('Test Traders')), false, 'no plaintext in the container');
  const keyRaw = fs.readFileSync(path.join(s.books, 'data', 'backup-key.json'), 'utf8');
  assert.equal(keyRaw.includes('Correct horse battery'), false, 'key file never holds the passphrase');

  // A fresh daily backup with the key present never carries the key file,
  // and only the .vbenc copy goes to the extra folder.
  fs.rmSync(path.join(s.books, 'data', 'backups', date), { recursive: true, force: true });
  fs.rmSync(containerFile, { force: true });
  r = await s.api('POST', '/api/backup-folder', { path: extraRoot });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  assert.equal(fs.existsSync(path.join(s.books, 'data', 'backups', date, 'backup-key.json')), false);
  assert.equal(fs.existsSync(containerFile), true);
  assert.equal(fs.existsSync(path.join(copiesIn, date)), false);
  const opened = openContainer(fs.readFileSync(containerFile), 'Correct horse battery');
  assert.equal(opened.get('profile.json').toString().includes('Test Traders'), true);

  // Turning it off: the next copy is plaintext again and no key file remains.
  r = await s.api('DELETE', '/api/backup-encryption');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, on: false });
  assert.equal(fs.existsSync(path.join(s.books, 'data', 'backup-key.json')), false);
  fs.rmSync(path.join(s.books, 'data', 'backups', date), { recursive: true, force: true });
  fs.rmSync(containerFile, { force: true });
  r = await s.api('POST', '/api/backup-folder', { path: extraRoot });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  assert.equal(fs.existsSync(path.join(copiesIn, date)), true);
  assert.equal(fs.existsSync(containerFile), false);
});

test('a date kept only as .vbenc restores with its passphrase and is listed as encrypted', async (t) => {
  const s = await startServer(t);
  const extraRoot = path.join(s.temp, 'extra');
  fs.mkdirSync(extraRoot);
  const copiesIn = path.join(extraRoot, 'V-Bill Backups');
  const date = today();

  let r = await s.api('POST', '/api/backup-encryption', { passphrase: 'Correct horse battery' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await s.api('POST', '/api/backup-folder', { path: extraRoot });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  const containerFile = path.join(copiesIn, `${date}.vbenc`);
  assert.equal(fs.existsSync(containerFile), true);
  assert.equal(fs.existsSync(path.join(copiesIn, date)), false);

  // Leave the date only as the encrypted copy, and delete a bill to restore.
  fs.rmSync(path.join(s.books, 'data', 'backups', date), { recursive: true, force: true });
  fs.rmSync(path.join(s.books, 'data', 'bills', 'b1.json'));

  r = await s.api('GET', '/api/backups');
  assert.equal(r.status, 200, r.text);
  const entry = r.json.find((b) => b.date === date);
  assert.ok(entry, JSON.stringify(r.json));
  assert.equal(entry.encrypted, true);
  assert.equal(entry.onlyInBackupFolder, true);
  assert.equal(entry.inBackupFolder, true);

  // Missing or wrong passphrase: 400 bad-passphrase, books untouched.
  r = await s.api('POST', `/api/backups/${date}/restore`, {});
  assert.equal(r.status, 400);
  assert.equal(r.json.code, 'bad-passphrase');
  r = await s.api('POST', `/api/backups/${date}/restore`, { passphrase: 'wrong passphrase' });
  assert.equal(r.status, 400);
  assert.equal(r.json.code, 'bad-passphrase');
  assert.equal(fs.existsSync(path.join(s.books, 'data', 'bills', 'b1.json')), false);

  // Right passphrase: the bill comes back and the temp folder is cleaned up.
  r = await s.api('POST', `/api/backups/${date}/restore`, { passphrase: 'Correct horse battery' });
  assert.equal(r.status, 200, r.text);
  assert.equal(fs.existsSync(path.join(s.books, 'data', 'bills', 'b1.json')), true);
  const leftovers = fs.readdirSync(path.join(s.books, 'data', 'backups')).filter((n) => n.startsWith('decrypt-'));
  assert.deepEqual(leftovers, []);
  // The passphrase key file is not part of any backup, so restoring keeps it.
  assert.equal(fs.existsSync(path.join(s.books, 'data', 'backup-key.json')), true);
});

test('turning encryption on converts the plaintext extra copy even when no local backup is left', async (t) => {
  const s = await startServer(t);
  const extraRoot = path.join(s.temp, 'extra');
  fs.mkdirSync(extraRoot);
  const copiesIn = path.join(extraRoot, 'V-Bill Backups');
  const date = today();
  let r = await s.api('POST', '/api/backup-folder', { path: extraRoot });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  assert.equal(fs.existsSync(path.join(copiesIn, date, 'profile.json')), true);

  // Only the plaintext copy on the other drive is left.
  fs.rmSync(path.join(s.books, 'data', 'backups', date), { recursive: true, force: true });
  r = await s.api('POST', '/api/backup-encryption', { passphrase: 'Correct horse battery' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(fs.existsSync(path.join(copiesIn, date)), false, 'plaintext folder is gone');
  const containerFile = path.join(copiesIn, `${date}.vbenc`);
  assert.equal(fs.existsSync(containerFile), true, 'container written from the folder on the drive');
  const opened = openContainer(fs.readFileSync(containerFile), 'Correct horse battery');
  assert.equal(opened.get('profile.json').toString().includes('Test Traders'), true);
  assert.equal(opened.has('backup-key.json'), false, 'the key file is never inside a container');
});

let failed = 0;
for (const { name, fn } of tests) {
  const cleanups = [];
  const t = { after: (f) => cleanups.push(f) };
  try {
    await fn(t);
    console.log(`ok - ${name}`);
  } catch (e) {
    failed += 1;
    console.error(`not ok - ${name}\n  ${e.stack || e}`);
  } finally {
    for (const f of cleanups) await f();
  }
}
if (failed) {
  console.error(`${failed} test(s) failed`);
  process.exit(1);
}
