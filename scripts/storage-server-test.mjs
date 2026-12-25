// Data storage routes against a throw-away server and books folder:
// local-prefs, export/import, backup listing/delete/restore and backup folder.
// Run: `node --test scripts/storage-server-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '..', '..');

const startStorageServer = async (t, seed) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-storage-'));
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
  const writeHome = (rel, value) => {
    const file = path.join(books, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  };
  const helpers = { temp, app, books, writeData, writeHome };
  seed(helpers);
  const child = spawn(process.execPath, [path.join(app, 'server.js')], {
    cwd: app,
    env: {
      ...process.env, VBILL_HOME: books, VBILL_PHONE_ACCESS: '', VBILL_PIN: '',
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
  let ready = false;
  for (let i = 0; i < 200; i += 1) {
    try {
      if ((await api('GET', '/api/profile')).status === 200) { ready = true; break; }
    } catch { /* starting */ }
    if (child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, output);
  return { ...helpers, api, base, port, output: () => output };
};

const bill = (id, invoiceNumber, extra = {}) => ({
  id, invoiceNumber, invoiceDate: '2026-11-01', invoiceType: 'tax-invoice', status: 'unpaid',
  clientName: 'Ravi Stores', totalAmount: 100, totalTaxAmount: 0, payments: [],
  data: { items: [{ name: 'Pen', quantity: 1, rate: 100, taxPercent: 0 }], totals: { total: 100 } },
  ...extra,
});

test('local-prefs merges/removes safely, export hides secrets and import respects overwrite', async (t) => {
  const s = await startStorageServer(t, ({ writeData, writeHome }) => {
    writeData('profile.json', { businessName: 'Acme Traders' });
    writeData('bills/old.json', bill('old', 'INV-7', { totalAmount: 100 }));
    writeData('local-prefs.json', '{bad json');
    writeData('meta.json', {
      appLock: { salt: 'live-salt', hash: 'LIVEHASHVALUE' },
      periodLock: { upTo: '2026-09-30' },
    });
    writeHome('channels.json', { telegramToken: 'SECRET_CHANNEL_TOKEN' });
  });

  let r = await s.api('GET', '/api/local-prefs');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { value: {} }, 'a damaged prefs file falls back safely');

  r = await s.api('POST', '/api/local-prefs', {
    set: { vbill_theme: 'dark', gst_customUnits: 'units', count: 5, off: false }, remove: [],
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { success: true });
  let prefs = JSON.parse(fs.readFileSync(path.join(s.books, 'data/local-prefs.json'), 'utf8'));
  assert.deepEqual(prefs, { vbill_theme: 'dark', gst_customUnits: 'units' }, 'non-string values are ignored, valid ones saved');

  r = await s.api('POST', '/api/local-prefs', {
    set: { gst_printSettings: '{"a":1}' }, remove: ['vbill_theme', 'never-there'],
  });
  assert.equal(r.status, 200);
  prefs = JSON.parse(fs.readFileSync(path.join(s.books, 'data/local-prefs.json'), 'utf8'));
  assert.deepEqual(prefs, { gst_customUnits: 'units', gst_printSettings: '{"a":1}' });

  for (const bad of [{ set: [] }, { set: 'x' }, { set: null }, { remove: 'x' }, { remove: null }]) {
    r = await s.api('POST', '/api/local-prefs', bad);
    assert.equal(r.status, 400, JSON.stringify(bad));
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.books, 'data/local-prefs.json'), 'utf8')), prefs, 'invalid saves write nothing');

  r = await s.api('POST', '/api/local-prefs', {});
  assert.equal(r.status, 200);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.books, 'data/local-prefs.json'), 'utf8')), prefs);

  r = await s.api('GET', '/api/export');
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.json.bills));
  assert.equal(r.json.bills[0].invoiceNumber, 'INV-7');
  assert.ok(!('appLock' in (r.json.meta || {})), 'PIN hash is never exported');
  assert.ok(!r.text.includes('LIVEHASHVALUE'));
  assert.ok(!r.text.includes('live-salt'));
  assert.ok(!r.text.includes('SECRET_CHANNEL_TOKEN'), 'channel token never leaves APP_HOME');
  assert.ok(!('channels' in r.json));
  assert.ok(!('telegramToken' in r.json));

  // Import without overwrite keeps existing records and docs, adds new ones and keeps PC locks.
  r = await s.api('POST', '/api/import', {
    profile: { businessName: 'Imported Profile' },
    bills: [
      bill('old', 'INV-CHANGED', { totalAmount: 1 }),
      bill('new', 'INV-12', { totalAmount: 120 }),
    ],
    clients: [{ id: 'c1', name: 'Imported Client' }],
    meta: {
      counter_INV: 4,
      'invoiceDisplayOptions@@Biz': '{"showGST":true}',
      appLock: { salt: 'evil', hash: 'EVILHASH' },
      periodLock: { upTo: '2020-01-01' },
      backupFolder: '/tmp/evil-backup-folder',
    },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.billCount, 1);
  assert.equal(r.json.billSkipped, 1);
  assert.equal(r.json.hasProfile, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.books, 'data/profile.json'), 'utf8')), { businessName: 'Acme Traders' }, 'existing profile is kept without overwrite');
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.books, 'data/bills/old.json'), 'utf8')).invoiceNumber, 'INV-7');
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.books, 'data/bills/new.json'), 'utf8')).invoiceNumber, 'INV-12');
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.books, 'data/clients/c1.json'), 'utf8')).name, 'Imported Client');
  let meta = JSON.parse(fs.readFileSync(path.join(s.books, 'data/meta.json'), 'utf8'));
  assert.equal(meta.appLock.hash, 'LIVEHASHVALUE', 'backup cannot replace the PC PIN');
  assert.equal(meta.periodLock.upTo, '2026-09-30', 'backup cannot reopen closed books');
  assert.equal(meta.backupFolder, undefined, 'backup cannot repoint this PC backup folder');
  assert.equal(meta['invoiceDisplayOptions@@Biz'], '{"showGST":true}');
  assert.ok(Number(meta.counter_INV) >= 12, 'counter is raised to the imported bill number');

  // Import with overwrite replaces records, profile and meta while still keeping this PC locks.
  r = await s.api('POST', '/api/import?overwrite=1', {
    profile: { businessName: 'Replaced Profile' },
    bills: [bill('old', 'INV-99', { totalAmount: 999 })],
    meta: {
      counter_INV: 2,
      appLock: { salt: 'evil2', hash: 'EVILHASH2' },
      periodLock: { upTo: '2019-01-01' },
    },
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.billCount, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.books, 'data/profile.json'), 'utf8')), { businessName: 'Replaced Profile' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.books, 'data/bills/old.json'), 'utf8')).invoiceNumber, 'INV-99');
  meta = JSON.parse(fs.readFileSync(path.join(s.books, 'data/meta.json'), 'utf8'));
  assert.equal(meta.appLock.hash, 'LIVEHASHVALUE');
  assert.equal(meta.periodLock.upTo, '2026-09-30');
  assert.ok(Number(meta.counter_INV) >= 99, 'counter still never drops below imported invoice numbers');
});

test('backups list, delete, transactional restore and backup folder behavior', async (t) => {
  const extraRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-extra-'));
  t.after(() => fs.rmSync(extraRoot, { recursive: true, force: true }));
  const s = await startStorageServer(t, ({ writeData, writeHome, temp }) => {
    writeData('profile.json', { businessName: 'Live Profile' });
    writeData('bills/old.json', bill('old', 'INV-7', { totalAmount: 100 }));
    writeData('bills/extra.json', bill('extra', 'INV-8', { totalAmount: 100 }));
    writeData('device-access/key.pem', 'LIVE KEY');
    writeData('edit-history/2026-11.jsonl', '{"live":true}\n');
    writeData('local-prefs.json', { vbill_theme: 'live' });
    writeData('meta.json', {
      appLock: { salt: 'live-salt', hash: 'LIVEHASH' },
      periodLock: { upTo: '2026-09-30' },
    });
    writeHome('channels.json', { telegramToken: 'SECRET_CHANNEL_TOKEN' });

    writeData('backups/2026-11-01/profile.json', { businessName: 'Old Backup' });
    writeData('backups/2026-11-01/bills/old.json', bill('old', 'INV-7', { totalAmount: 999 }));
    writeData('backups/2026-11-01/clients/c1.json', { id: 'c1', name: 'Backup Client' });
    writeData('backups/2026-11-01/device-access/key.pem', 'BACKUP KEY');
    writeData('backups/2026-11-01/edit-history/2026-11.jsonl', '{"old":true}\n');
    writeData('backups/2026-11-01/local-prefs.json', { vbill_theme: 'old' });
    writeData('backups/2026-11-01/meta.json', {
      appLock: { salt: 'backup-salt', hash: 'BACKUPHASH' },
      periodLock: { upTo: '2020-01-01' },
      backupFolder: '/tmp/backup-folder-should-not-stick',
      importedFlag: 'from-backup',
    });
    writeData('backups/2026-11-03/profile.json', { businessName: 'Delete Me' });
    writeData('backups/2026-02-31/profile.json', { businessName: 'Impossible Date' });
    for (let i = 1; i <= 6; i += 1) writeData(`backups/pre-restore-${i}/profile.json`, { businessName: `snap${i}` });
  });

  let r = await s.api('GET', '/api/backups');
  assert.equal(r.status, 200);
  const listed = r.json.find((x) => x.date === '2026-11-01');
  assert.ok(listed && typeof listed.createdAt === 'string');
  assert.equal(listed.inBackupFolder, false);
  assert.equal(listed.onlyInBackupFolder, false);

  for (const bad of ['not-a-date', '2026-13-01', '2026-00-10', '2026-11-99']) {
    r = await s.api('DELETE', `/api/backups/${bad}`);
    assert.equal(r.status, 400, bad);
  }
  r = await s.api('DELETE', '/api/backups/2026-11-03');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { success: true, date: '2026-11-03' });
  assert.equal(fs.existsSync(path.join(s.books, 'data/backups/2026-11-03')), false);
  r = await s.api('DELETE', '/api/backups/2026-11-03');
  assert.equal(r.status, 404);

  r = await s.api('POST', '/api/backups/not-a-date/restore');
  assert.equal(r.status, 400);
  r = await s.api('POST', '/api/backups/2026-11-99/restore');
  assert.equal(r.status, 404, 'missing impossible date changes nothing');
  r = await s.api('POST', '/api/backups/2026-12-01/restore');
  assert.equal(r.status, 404);

  r = await s.api('POST', '/api/backups/2026-11-01/restore');
  assert.equal(r.status, 200);
  assert.equal(r.json.success, true);
  assert.equal(r.json.restored, '2026-11-01');
  assert.match(r.json.snapshot, /^pre-restore-\d+$/);
  const read = (rel) => fs.readFileSync(path.join(s.books, 'data', rel), 'utf8');
  const readJson = (rel) => JSON.parse(read(rel));
  assert.equal(readJson('profile.json').businessName, 'Old Backup');
  assert.equal(readJson('bills/old.json').totalAmount, 999);
  assert.ok(!fs.existsSync(path.join(s.books, 'data/bills/extra.json')), 'backed up bills directory replaces the live one');
  assert.equal(readJson('clients/c1.json').name, 'Backup Client');
  assert.equal(read('device-access/key.pem'), 'LIVE KEY', 'device access key is never replaced by a backup');
  assert.equal(read('edit-history/2026-11.jsonl'), '{"live":true}\n', 'live edit history survives restore');
  assert.equal(readJson('local-prefs.json').vbill_theme, 'old');
  const meta = readJson('meta.json');
  assert.equal(meta.appLock.hash, 'LIVEHASH', 'live PIN survives restore');
  assert.equal(meta.periodLock.upTo, '2026-09-30', 'live closed books survive restore');
  assert.equal(meta.backupFolder, undefined, 'backup folder setting never comes from a backup');
  assert.equal(meta.importedFlag, 'from-backup');
  assert.equal(fs.readFileSync(path.join(s.books, 'channels.json'), 'utf8').includes('SECRET_CHANNEL_TOKEN'), true, 'channels stay outside data and restores');

  const snapshots = fs.readdirSync(path.join(s.books, 'data/backups')).filter((n) => /^pre-restore-\d+$/.test(n));
  assert.equal(snapshots.length, 5, 'at most five pre-restore snapshots are kept');
  assert.ok(!snapshots.includes('pre-restore-1') && !snapshots.includes('pre-restore-2'));
  const snapshotDir = path.join(s.books, 'data/backups', r.json.snapshot);
  assert.equal(JSON.parse(fs.readFileSync(path.join(snapshotDir, 'profile.json'), 'utf8')).businessName, 'Live Profile');
  assert.equal(JSON.parse(fs.readFileSync(path.join(snapshotDir, 'bills/old.json'), 'utf8')).totalAmount, 100);
  assert.equal(fs.existsSync(path.join(snapshotDir, 'device-access')), false, 'snapshot skips device access');

  r = await s.api('GET', '/api/backup-folder');
  assert.equal(r.status, 200);
  assert.equal(r.json.path, '');
  assert.equal(r.json.error, '');
  r = await s.api('POST', '/api/backup-folder', { path: 'relative/path' });
  assert.equal(r.status, 400);
  assert.equal(r.json.ok, false);
  assert.match(r.json.error, /full folder path/);
  r = await s.api('POST', '/api/backup-folder', { path: path.join(s.books, 'data', 'inside') });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /outside the app's data folder/);

  const blockedFile = path.join(s.temp, 'a-file');
  fs.writeFileSync(blockedFile, 'x');
  r = await s.api('POST', '/api/backup-folder', { path: blockedFile });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Cannot write to that folder/);

  const external = path.join(s.temp, 'safe-external');
  r = await s.api('POST', '/api/backup-folder', { path: external });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, true);
  assert.equal(r.json.path, external);
  assert.equal(r.json.copiesIn, path.join(external, 'V-Bill Backups'));
  assert.equal(r.json.error, '');
  const copied = fs.readdirSync(path.join(external, 'V-Bill Backups'));
  const dated = copied.filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n));
  assert.ok(dated.length >= 1, 'today backup copied to the chosen folder');
  assert.ok(copied.includes(`${dated[0]}.from`));
  r = await s.api('GET', '/api/backup-folder');
  assert.equal(r.json.path, external);
  assert.equal(r.json.copiesIn, path.join(external, 'V-Bill Backups'));

  r = await s.api('POST', '/api/backup-folder', { path: '' });
  assert.equal(r.status, 200);
  assert.deepEqual({ ok: r.json.ok, path: r.json.path }, { ok: true, path: '' });
  r = await s.api('GET', '/api/backup-folder');
  assert.equal(r.json.path, '');
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.books, 'data/meta.json'), 'utf8')).backupFolder, undefined);

});

test('backup routes reject impossible calendar dates like 2026-02-31', async (t) => {
  const s = await startStorageServer(t, ({ writeData }) => {
    writeData('profile.json', { businessName: 'Live Profile' });
    writeData('backups/2026-02-31/profile.json', { businessName: 'Impossible Date' });
    writeData('backups/1999-12-31/profile.json', { businessName: 'Out of Range' });
  });
  let r = await s.api('DELETE', '/api/backups/2026-02-31');
  assert.equal(r.status, 400);
  assert.equal(fs.existsSync(path.join(s.books, 'data/backups/2026-02-31')), true);
  r = await s.api('DELETE', '/api/backups/2026-04-31');
  assert.equal(r.status, 400, 'April has 30 days');
  r = await s.api('DELETE', '/api/backups/1999-12-31');
  assert.equal(r.status, 400, 'years outside 2000-2100 are refused');
  assert.equal(fs.existsSync(path.join(s.books, 'data/backups/1999-12-31')), true);
  r = await s.api('POST', '/api/backups/2026-02-31/restore');
  assert.equal(r.status, 400, 'a planted impossible date is never restored');
  r = await s.api('POST', '/api/backups/1999-12-31/restore');
  assert.equal(r.status, 400, 'a planted out-of-range year is never restored');
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.books, 'data/profile.json'), 'utf8')).businessName, 'Live Profile');
});

test('profile, product, client and recurring writes reject wrong-shape bodies', async (t) => {
  const s = await startStorageServer(t, () => {});
  const dataFile = (rel) => path.join(s.books, 'data', rel);

  for (const body of [[], 'text']) {
    const r = await s.api('POST', '/api/profile', body);
    assert.equal(r.status, 400, `profile ${JSON.stringify(body)}`);
  }
  assert.equal(fs.existsSync(dataFile('profile.json')), false);
  let r = await s.api('POST', '/api/profile', { businessName: 'Acme' });
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(fs.readFileSync(dataFile('profile.json'), 'utf8')).businessName, 'Acme');

  for (const [label, body] of [
    ['array', []],
    ['numeric name', { id: 'p-bad1', name: 9 }],
    ['object stock', { id: 'p-bad2', name: 'Pen', stock: {} }],
    ['text stock', { id: 'p-bad3', name: 'Pen', stock: 'many' }],
  ]) {
    r = await s.api('POST', '/api/products', body);
    assert.equal(r.status, 400, `${label}: ${JSON.stringify(r.json)}`);
  }
  assert.equal(fs.existsSync(dataFile('products/p-bad1.json')), false);
  assert.equal(fs.existsSync(dataFile('products/p-bad2.json')), false);
  assert.equal(fs.existsSync(dataFile('products/p-bad3.json')), false);
  r = await s.api('POST', '/api/products', { id: 'p-ok', name: 'Pen', stock: 4 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(JSON.parse(fs.readFileSync(dataFile('products/p-ok.json'), 'utf8')).stock, 4);
  r = await s.api('POST', '/api/products', { id: 'p-svc', kind: 'service', name: 'Repair', stock: '' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await s.api('POST', '/api/products', { id: 'p-null-stock', name: 'Untracked', stock: null });
  assert.equal(r.status, 200, JSON.stringify(r.json));

  for (const [label, body] of [['array', []], ['numeric name', { id: 'c-bad', name: 9 }]]) {
    r = await s.api('POST', '/api/clients', body);
    assert.equal(r.status, 400, label);
  }
  assert.equal(fs.existsSync(dataFile('clients/c-bad.json')), false);
  r = await s.api('POST', '/api/clients', { id: 'c-ok', name: 'Ravi' });
  assert.equal(r.status, 200, JSON.stringify(r.json));

  for (const [label, body] of [['array', []], ['numeric clientName', { id: 'r-bad', clientName: 9 }]]) {
    r = await s.api('POST', '/api/recurring', body);
    assert.equal(r.status, 400, label);
  }
  assert.equal(fs.existsSync(dataFile('recurring/r-bad.json')), false);
  r = await s.api('POST', '/api/recurring', { id: 'r-ok', clientName: 'Ravi' });
  assert.equal(r.status, 200, JSON.stringify(r.json));

  // Legacy records with non-string names still list without a 500.
  s.writeData('products/p-legacy.json', { id: 'p-legacy', name: 9, stock: 2 });
  s.writeData('clients/c-legacy.json', { id: 'c-legacy', name: 7 });
  s.writeData('recurring/r-legacy.json', { id: 'r-legacy', clientName: 3 });
  for (const url of ['/api/products', '/api/clients', '/api/recurring']) {
    r = await s.api('GET', url);
    assert.equal(r.status, 200, url);
    assert.ok(r.json.some((x) => /legacy/.test(x.id)), url);
  }
});

test('client opening balance and bank statement dates must be real calendar days', async (t) => {
  const s = await startStorageServer(t, () => {});
  let r = await s.api('POST', '/api/clients', { id: 'c-bad', name: 'Ravi', openingBalance: 100, openingBalanceDate: '2026-02-31' });
  assert.equal(r.status, 400);
  assert.equal(fs.existsSync(path.join(s.books, 'data/clients/c-bad.json')), false);
  r = await s.api('POST', '/api/clients', { id: 'c-ok', name: 'Ravi', openingBalance: 100, openingBalanceDate: '2026-02-28' });
  assert.equal(r.status, 200);
  r = await s.api('POST', '/api/clients', { id: 'c-leap', name: 'Ravi', openingBalance: 100, openingBalanceDate: '2024-02-29' });
  assert.equal(r.status, 200, 'a leap day is a real date');
  r = await s.api('POST', '/api/clients', { id: 'c-no-leap', name: 'Ravi', openingBalance: 100, openingBalanceDate: '2025-02-29' });
  assert.equal(r.status, 400, 'a non-leap year has no 29 February');
  const line = (date) => ({ date, description: 'x', credit: 100, debit: 0, status: 'open' });
  r = await s.api('POST', '/api/bank-statements', { id: 'st-bad', lines: [line('2026-02-31')] });
  assert.equal(r.status, 400);
  assert.equal(fs.existsSync(path.join(s.books, 'data/bank-statements/st-bad.json')), false);
  r = await s.api('POST', '/api/bank-statements', { id: 'st-ok', lines: [line('2026-02-28')] });
  assert.equal(r.status, 200);
});
