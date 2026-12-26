// A daily backup that overlaps a bill save is discarded and retried, so the
// dated folder in data/backups is never half pre-save and half post-save.
// Run: `node --test scripts/backup-consistency-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '..', '..');
const today = new Date().toLocaleDateString('sv-SE');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('a daily backup overlapping a bill save is never half-consistent', async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-backup-race-'));
  const app = path.join(temp, 'app');
  const books = path.join(temp, 'books');
  fs.mkdirSync(app);
  fs.mkdirSync(path.join(books, 'data/products'), { recursive: true });
  fs.mkdirSync(path.join(books, 'data/bills'), { recursive: true });
  for (const file of ['server.js', 'package.json', 'src/utils.js',
    ...fs.readdirSync(path.join(ROOT, 'src/utils')).filter((n) => n.endsWith('.js')).map((n) => 'src/utils/' + n)]) {
    fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), path.join(app, file));
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(app, 'node_modules'), 'junction');
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  fs.writeFileSync(path.join(books, 'data/port.txt'), String(port));

  // Enough bill files that the delayed copy spans many event-loop turns.
  fs.writeFileSync(path.join(books, 'data/products/pen.json'), JSON.stringify({ id: 'pen', name: 'Blue Pen', unit: 'Pcs', stock: 10 }));
  for (let i = 0; i < 12; i++) {
    fs.writeFileSync(path.join(books, 'data/bills', `SEED-${i}.json`), JSON.stringify({
      id: `SEED-${i}`, invoiceNumber: `SEED-${i}`, invoiceType: 'quotation', invoiceDate: '2026-12-01',
      clientName: 'Seed', status: 'unpaid', data: { items: [] },
    }));
  }

  const child = spawn(process.execPath, [path.join(app, 'server.js')], {
    cwd: app,
    env: { ...process.env, VBILL_HOME: books, VBILL_DEVICE_ACCESS: '', VBILL_PHONE_ACCESS: '', VBILL_PIN: '', VBILL_TEST_COPY_DELAY: '25' },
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

  const base = `http://127.0.0.1:${port}/api`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, {
      method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch { /* none */ }
    return { status: res.status, json };
  };
  let ready = false;
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(base + '/products')).ok) { ready = true; break; } } catch { /* starting */ }
    if (child.exitCode !== null) break;
    await sleep(100);
  }
  assert.ok(ready, output);

  // Start the daily backup, then save a bill while the copy is running: the
  // save moves pen stock 10 -> 9 and writes the bill.
  const backup = await call('POST', '/backups/now');
  assert.equal(backup.status, 200, JSON.stringify(backup.json));
  const saved = await call('POST', '/bills', {
    id: 'RACE-1', invoiceNumber: 'RACE-1', invoiceType: 'tax-invoice', invoiceDate: today,
    clientName: 'Test Client', status: 'unpaid', totalAmount: 100, payments: [],
    data: {
      items: [{ productId: 'pen', name: 'Blue Pen', unit: 'Pcs', quantity: 1, rate: 100, taxPercent: 0 }],
      totals: { total: 100 }, stockApplied: { pen: -1 },
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));

  // Poll for the dated folder; the partial may exist until it is renamed.
  const dated = path.join(books, 'data/backups', today);
  const partial = dated + '.partial';
  let arrived = false;
  for (let i = 0; i < 600; i++) {
    if (fs.existsSync(dated)) {
      assert.equal(fs.existsSync(partial), false, 'the dated folder appears only after its partial is renamed');
      arrived = true;
      break;
    }
    await sleep(50);
  }
  assert.ok(arrived, 'the daily backup finished');

  // The folder must be a whole snapshot: either before the save (no RACE-1,
  // pen stock 10) or after it (RACE-1 present, pen stock 9). A mix — the bill
  // without its stock move, or the stock move without its bill — is the bug.
  const hasBill = fs.existsSync(path.join(dated, 'bills', 'RACE-1.json'));
  const backupPen = JSON.parse(fs.readFileSync(path.join(dated, 'products', 'pen.json'), 'utf8'));
  assert.equal(backupPen.stock, hasBill ? 9 : 10, `snapshot is consistent (bill: ${hasBill}, stock: ${backupPen.stock})`);
  assert.equal(hasBill, true, 'the retried snapshot includes the save');
});
