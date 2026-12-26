// Monthly checkpoint backups: the first daily backup of each month is kept
// for 12 months, survives both 30-day purges, and evicts the 13th-oldest
// checkpoint (local folder + extra-folder copy) outright.
// Runs temp books only (VBILL_HOME). Run: node scripts/backup-checkpoint-test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (check, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) {
    if (await check()) return true;
    if (Date.now() > end) return false;
    await sleep(100);
  }
};
const daysAgo = (n) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return d.toLocaleDateString('sv-SE');
};
const today = daysAgo(0);

async function startServer(t, seed) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-checkpoint-'));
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
  fs.writeFileSync(path.join(books, 'data/profile.json'), JSON.stringify({ businessName: 'Test Traders' }));
  fs.mkdirSync(path.join(books, 'data/bills'), { recursive: true });
  fs.writeFileSync(path.join(books, 'data/bills/b1.json'), JSON.stringify({ id: 'b1', invoiceNumber: 'INV-1' }));
  seed({ temp, app, books });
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
  });
  assert.ok(ready, output);
  return { temp, books, api, output: () => output };
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('monthly checkpoints survive both purges and a 13th evicts the oldest outright', async (t) => {
  const stale = daysAgo(70);
  const s = await startServer(t, ({ temp, books }) => {
    const backups = path.join(books, 'data/backups');
    fs.mkdirSync(backups, { recursive: true });
    const extraRootPath = path.join(temp, 'extra');
    const extraCopies = path.join(extraRootPath, 'V-Bill Backups');
    fs.mkdirSync(extraCopies, { recursive: true });
    fs.writeFileSync(path.join(books, 'data/meta.json'), JSON.stringify({ backupFolder: extraRootPath }));
    for (let n = 1; n <= 45; n += 1) {
      const d = daysAgo(n);
      const dir = path.join(backups, d);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'profile.json'), JSON.stringify({ businessName: `Day ${n}` }));
    }
    // One older backup that is not a checkpoint, to show the 30-day window
    // still removes unmarked dates.
    const oldUnmarked = daysAgo(60);
    fs.mkdirSync(path.join(backups, oldUnmarked), { recursive: true });
    fs.writeFileSync(path.join(backups, oldUnmarked, 'profile.json'), '{"old":true}');
    // Plain extra-folder copies for two sets of unmarked dates: 30 recent
    // ones and 5 too old for the drive's own 30-day window.
    for (let n = 1; n <= 30; n += 1) {
      const dir = path.join(extraCopies, daysAgo(n));
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'profile.json'), '{"old":true}');
    }
    for (let n = 46; n <= 50; n += 1) {
      const dir = path.join(extraCopies, daysAgo(n));
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'profile.json'), '{"tooOld":true}');
    }
    // A leftover checkpoint on the drive whose local side was evicted while
    // the drive was offline (local folder and marker already gone).
    fs.writeFileSync(path.join(extraCopies, `${stale}.vbenc`), Buffer.from('VBENC1stale'));
    fs.writeFileSync(path.join(extraCopies, `${stale}.from`), 'seed');
    fs.writeFileSync(path.join(extraCopies, `${stale}.checkpoint`), stale);
    // 15 checkpoints: the oldest dates (days 31..45 ago).
    for (let n = 31; n <= 45; n += 1) {
      const d = daysAgo(n);
      fs.writeFileSync(path.join(backups, `${d}.checkpoint`), d);
      // Extra copy: even days as folders, odd days as .vbenc files.
      if (n % 2 === 0) {
        fs.mkdirSync(path.join(extraCopies, d), { recursive: true });
        fs.writeFileSync(path.join(extraCopies, d, 'profile.json'), '{"old":true}');
      } else {
        fs.writeFileSync(path.join(extraCopies, `${d}.vbenc`), Buffer.from('VBENC1old'));
      }
      fs.writeFileSync(path.join(extraCopies, `${d}.from`), 'seed');
      fs.writeFileSync(path.join(extraCopies, `${d}.checkpoint`), d);
    }
  });
  const backupsDir = path.join(s.books, 'data/backups');
  const extraCopies = path.join(s.temp, 'extra', 'V-Bill Backups');

  let r = await s.api('POST', '/api/backups/now', {});
  assert.ok([200, 429].includes(r.status), s.output());
  assert.ok(
    await until(() => fs.existsSync(path.join(backupsDir, today)) && fs.existsSync(path.join(backupsDir, `${today}.checkpoint`))),
    `today's backup and checkpoint were not made\n${s.output()}`,
  );
  // Let the async extra-folder copy finish (today's marker mirrored there).
  assert.ok(
    await until(() => fs.existsSync(path.join(extraCopies, `${today}.checkpoint`))),
    `today's extra copy and marker were not made\n${s.output()}`,
  );

  // 12 checkpoints remain: today and days 31..41 ago.
  const checkpoints = fs.readdirSync(backupsDir).filter((n) => /^\d{4}-\d{2}-\d{2}\.checkpoint$/.test(n)).sort();
  assert.equal(checkpoints.length, 12, checkpoints.join(','));
  for (let n = 31; n <= 41; n += 1) {
    const d = daysAgo(n);
    assert.equal(fs.existsSync(path.join(backupsDir, d)), true, `checkpoint day ${n} keeps its folder`);
    assert.equal(fs.existsSync(path.join(backupsDir, `${d}.checkpoint`)), true, `checkpoint day ${n} marker stays`);
  }

  // The 13th-oldest checkpoints (days 42..45 ago) were evicted outright:
  // local folder, sidecar, and extra-folder copy (folder or .vbenc + sidecars).
  for (let n = 42; n <= 45; n += 1) {
    const d = daysAgo(n);
    assert.equal(fs.existsSync(path.join(backupsDir, d)), false, `evicted day ${n} local folder is gone now`);
    assert.equal(fs.existsSync(path.join(backupsDir, `${d}.checkpoint`)), false, `evicted day ${n} marker is gone`);
    assert.equal(fs.existsSync(path.join(extraCopies, d)), false, `evicted day ${n} extra folder copy is gone`);
    assert.equal(fs.existsSync(path.join(extraCopies, `${d}.vbenc`)), false, `evicted day ${n} extra .vbenc is gone`);
    assert.equal(fs.existsSync(path.join(extraCopies, `${d}.from`)), false, `evicted day ${n} .from is gone`);
    assert.equal(fs.existsSync(path.join(extraCopies, `${d}.checkpoint`)), false, `evicted day ${n} extra marker is gone`);
  }

  // The 30-day window still holds for unmarked dates: the 60-day-old
  // unmarked backup aged out, days 1..30 stay, while checkpoints older than
  // 30 days are kept.
  assert.equal(fs.existsSync(path.join(backupsDir, daysAgo(60))), false, 'unmarked day 60 aged out');
  for (let n = 1; n <= 30; n += 1)
    assert.equal(fs.existsSync(path.join(backupsDir, daysAgo(n))), true, `unmarked day ${n} stays`);
  assert.equal(fs.existsSync(path.join(backupsDir, daysAgo(41))), true, 'a 41-day-old checkpoint stays');

  // The extra folder has its own 30-day window for unmarked dates: days
  // 46..50 ago aged out there, days 1..30 ago stay, and marked checkpoints
  // older than 30 days (days 31..41 ago) are exempt.
  for (let n = 46; n <= 50; n += 1)
    assert.equal(fs.existsSync(path.join(extraCopies, daysAgo(n))), false, `extra unmarked day ${n} aged out`);
  for (let n = 1; n <= 30; n += 1)
    assert.equal(fs.existsSync(path.join(extraCopies, daysAgo(n))), true, `extra unmarked day ${n} stays`);
  for (let n = 31; n <= 41; n += 1) {
    const d = daysAgo(n);
    const kind = n % 2 === 0 ? path.join(extraCopies, d) : path.join(extraCopies, `${d}.vbenc`);
    assert.equal(fs.existsSync(kind), true, `marked extra day ${n} stays`);
  }
  // The stale leftover checkpoint on the drive is removed (only 12 stay).
  for (const name of [`${stale}.vbenc`, `${stale}.from`, `${stale}.checkpoint`])
    assert.equal(fs.existsSync(path.join(extraCopies, name)), false, `stale extra ${name} is gone`);

  // The list flags marked dates, local or extra-folder only.
  r = await s.api('GET', '/api/backups');
  assert.equal(r.status, 200, r.text);
  const byDate = new Map(r.json.map((b) => [b.date, b]));
  assert.equal(byDate.get(today)?.checkpoint, true, 'today is a checkpoint');
  assert.equal(byDate.get(daysAgo(31))?.checkpoint, true, 'local checkpoint is flagged');
  assert.equal(byDate.get(daysAgo(31))?.inBackupFolder, true, 'local checkpoint also has its extra copy');
  assert.equal(byDate.get(daysAgo(42)), undefined, 'an evicted checkpoint is no longer listed');
  assert.equal(byDate.get(daysAgo(1))?.checkpoint, false, 'a plain daily backup is not a checkpoint');
});

test('a backup already made today still gets the month checkpoint on start or Backup now', async (t) => {
  const s = await startServer(t, ({ books }) => {
    const dir = path.join(books, 'data/backups', today);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'profile.json'), '{"businessName":"Today"}');
  });
  let r = await s.api('POST', '/api/backups/now', {});
  assert.ok([200, 429].includes(r.status), s.output());
  const marker = path.join(s.books, 'data/backups', `${today}.checkpoint`);
  assert.ok(await until(() => fs.existsSync(marker)), `the existing today backup was not marked\n${s.output()}`);
  r = await s.api('GET', '/api/backups');
  const entry = r.json.find((b) => b.date === today);
  assert.equal(entry?.checkpoint, true);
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
