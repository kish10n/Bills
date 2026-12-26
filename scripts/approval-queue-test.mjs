// Pending owner approvals for a Cashier's writes to issued bills, against a
// real server: a copy of server.js in a throw-away folder, its books in
// another (VBILL_HOME), on test port 47481.
//   1. a Cashier's edit to a saved bill is stored as a pending proposal, the
//      bill on disk is unchanged, and the Cashier cannot approve it;
//   2. the owner approves: the bill is saved with by/approvedBy and a history
//      line;
//   3. the owner rejects: the bill stays and the proposal is gone;
//   4. a bill that changed between proposal and approval answers 409
//      approval-stale and the proposal is removed;
//   5. a Cashier's delete follows the same approve/reject/stale rules;
//   6. a batch write splits: new bills save, edits to saved bills wait.
//
// Run: `node scripts/approval-queue-test.mjs`
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '..', '..');
const PORT = 47481;
const BASE = `http://127.0.0.1:${PORT}/api`;
let passed = 0, failed = 0;
const ok = (cond, label, extra = '') => { if (cond) { passed++; console.log(`  ok ${label}`); } else { failed++; console.log(`  FAIL ${label} ${extra}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-approval-test-'));
const APP = path.join(T, 'app');
const BOOKS = path.join(T, 'books');
for (const f of ['server.js', 'package.json', 'src/utils.js', ...fs.readdirSync(path.join(ROOT, 'src', 'utils')).filter((n) => n.endsWith('.js')).map((n) => `src/utils/${n}`)]) {
  fs.mkdirSync(path.dirname(path.join(APP, f)), { recursive: true });
  fs.copyFileSync(path.join(ROOT, f), path.join(APP, f));
}
fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(APP, 'node_modules'), 'junction');
fs.mkdirSync(path.join(BOOKS, 'data'), { recursive: true });
fs.writeFileSync(path.join(BOOKS, 'data', 'port.txt'), String(PORT));

const child = spawn(process.execPath, [path.join(APP, 'server.js')], {
  cwd: APP, env: { ...process.env, VBILL_HOME: BOOKS, VBILL_DEVICE_ACCESS: '', VBILL_PHONE_ACCESS: '', VBILL_PIN: '' }, stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
child.stdout.on('data', (d) => { out += d; });
child.stderr.on('data', (d) => { out += d; });
const exited = new Promise((r) => child.on('exit', r));

const call = async (method, url, body, cookie = '') => {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(BASE + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await res.json(); } catch { /* none */ }
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, json, cookie: setCookie ? setCookie.split(';')[0] : cookie };
};
const waitUp = async () => {
  for (const end = Date.now() + 20000; Date.now() < end; await sleep(250)) {
    try { if ((await fetch(`${BASE}/version`)).ok) return true; } catch { /* starting */ }
  }
  return false;
};
const bill = (id, total = 1180, over = {}) => ({
  id, invoiceNumber: id, invoiceType: 'tax-invoice', invoiceDate: '2026-09-01', clientName: 'Codegravy Infotech Labs', status: 'unpaid',
  totalAmount: total, totalTaxAmount: total - total / 1.18, payments: [],
  data: { items: [{ name: 'Design', quantity: 1, rate: total / 1.18, taxPercent: 18 }], totals: { total }, profile: { businessName: 'Codegravy Infotech', gstin: '29ABCDE1234F1ZW' } },
  ...over,
});
const readBill = (id) => JSON.parse(fs.readFileSync(path.join(BOOKS, 'data', 'bills', `${id}.json`), 'utf8'));
const billExists = (id) => fs.existsSync(path.join(BOOKS, 'data', 'bills', `${id}.json`));
const pending = async (cookie) => (await call('GET', '/pending-approvals', undefined, cookie)).json?.approvals || [];
const history = () => fs.readdirSync(path.join(BOOKS, 'data', 'edit-history')).sort().flatMap((f) => fs.readFileSync(path.join(BOOKS, 'data', 'edit-history', f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));

try {
  if (!(await waitUp())) throw new Error(`server did not start:\n${out}`);
  await call('POST', '/profile', { businessName: 'Codegravy Infotech', gstin: '29ABCDE1234F1ZW' });
  const ownerCreate = await call('POST', '/staff', { name: 'Kishan', pin: '123456', role: 'owner' });
  ok(ownerCreate.status === 201, 'owner created');
  ok((await call('POST', '/staff/settings', { enabled: true })).status === 200, 'Staff logins on');
  const owner = (await call('POST', '/staff/login', { accountId: ownerCreate.json.account.id, pin: '123456' })).cookie;
  const ashaCreate = await call('POST', '/staff', { name: 'Asha', pin: '654321', role: 'cashier' }, owner);
  ok(ashaCreate.status === 201, 'cashier created');
  const asha = (await call('POST', '/staff/login', { accountId: ashaCreate.json.account.id, pin: '654321' })).cookie;
  ok(owner.startsWith('vbill_staff=') && asha.startsWith('vbill_staff='), 'both signed in');

  ok((await call('POST', '/bills', bill('AP-1'), owner)).status === 200, 'owner saves AP-1');
  ok(readBill('AP-1').totalAmount === 1180, 'AP-1 is 1180 on disk');

  // ---- 1. Cashier edit becomes a pending proposal ----
  const proposed = await call('POST', '/bills?overwrite=1', bill('AP-1', 2000), asha);
  ok(proposed.status === 202 && proposed.json?.pending === true && proposed.json?.approval?.action === 'edit', 'Cashier edit answers 202 pending (edit)', `${proposed.status} ${JSON.stringify(proposed.json)}`);
  ok(readBill('AP-1').totalAmount === 1180, 'the bill on disk is unchanged while the proposal waits');
  ok(proposed.json?.approval?.proposedByName === 'Asha', 'the proposal names who made it');
  ok((await pending(owner)).length === 1, 'the owner sees one pending proposal');
  const editId = proposed.json.approval.id;
  ok((await call('POST', `/pending-approvals/${editId}/approve`, {}, asha)).status === 403, 'the Cashier cannot approve their own proposal');
  ok((await call('POST', `/pending-approvals/${editId}/reject`, {}, asha)).status === 403, 'the Cashier cannot reject either');
  ok((await call('POST', '/bills?overwrite=1', { ...bill('AP-1', 2000), payments: 'nope' }, asha)).status === 400, 'a wrong-shape proposal is refused (400)');

  // ---- 2. Owner approves the edit ----
  const approved = await call('POST', `/pending-approvals/${editId}/approve`, {}, owner);
  ok(approved.status === 200 && approved.json?.success === true, 'owner approves the edit');
  const edited = readBill('AP-1');
  ok(edited.totalAmount === 2000 && edited.by === 'Asha' && edited.approvedBy === 'Kishan', 'approved edit is applied with by = Cashier and approvedBy = Owner', JSON.stringify({ t: edited.totalAmount, by: edited.by, approvedBy: edited.approvedBy }));
  ok((await pending(owner)).length === 0, 'the approved proposal is gone from the list');
  ok(history().some((h) => h.kind === 'bills' && h.id === 'AP-1' && h.by === 'Asha' && h.approvedBy === 'Kishan'), 'the edit history line carries by and approvedBy', JSON.stringify(history().slice(-2)));

  // ---- 3. Reject leaves the bill alone ----
  const delProposal = await call('DELETE', '/bills/AP-1', undefined, asha);
  ok(delProposal.status === 202 && delProposal.json?.pending === true && delProposal.json?.approval?.action === 'delete', 'Cashier delete answers 202 pending (delete)', `${delProposal.status} ${JSON.stringify(delProposal.json)}`);
  ok(billExists('AP-1'), 'the bill is still on disk while the delete waits');
  const rejected = await call('POST', `/pending-approvals/${delProposal.json.approval.id}/reject`, {}, owner);
  ok(rejected.status === 200 && billExists('AP-1'), 'owner rejects the delete: the bill stays');
  ok((await pending(owner)).length === 0, 'the rejected proposal is gone');

  // ---- 5. Owner approves a delete ----
  const delAgain = await call('DELETE', '/bills/AP-1', undefined, asha);
  const delOk = await call('POST', `/pending-approvals/${delAgain.json.approval.id}/approve`, {}, owner);
  ok(delOk.status === 200 && !billExists('AP-1'), 'owner approves the delete: the bill moves to Trash');
  ok(fs.existsSync(path.join(BOOKS, 'data', 'trash', 'AP-1.json')), 'the deleted bill is in the Trash');
  ok(history().some((h) => h.id === 'AP-1' && h.action === 'deleted' && h.by === 'Asha' && h.approvedBy === 'Kishan'), 'the delete history line carries by and approvedBy');

  // ---- 6. A new bill by the Cashier saves straight away ----
  ok((await call('POST', '/bills', bill('AP-2'), asha)).status === 200 && readBill('AP-2').by === 'Asha' && !readBill('AP-2').approvedBy, 'Cashier new bill saves directly with by, no approval');
  ok((await pending(owner)).length === 0, 'no proposal for a new bill');

  // ---- 4. Stale edit: the bill changed before approval ----
  const staleEdit = await call('POST', '/bills?overwrite=1', bill('AP-2', 5000), asha);
  ok(staleEdit.status === 202, 'Cashier proposes a second edit of AP-2');
  const ownerEdit = await call('POST', '/bills?overwrite=1', { ...bill('AP-2', 1300), status: 'paid', paidAmount: 1300, payments: [{ date: '2026-09-05', amount: 1300, mode: 'cash' }] }, owner);
  ok(ownerEdit.status === 200 && readBill('AP-2').totalAmount === 1300, 'owner changes AP-2 directly (a payment lands)');
  const stale = await call('POST', `/pending-approvals/${staleEdit.json.approval.id}/approve`, {}, owner);
  ok(stale.status === 409 && stale.json?.code === 'approval-stale', 'approving the stale proposal answers 409 approval-stale', `${stale.status} ${JSON.stringify(stale.json)}`);
  const kept = readBill('AP-2');
  ok(kept.totalAmount === 1300 && kept.status === 'paid' && kept.payments?.[0]?.amount === 1300, 'the owner’s newer change is kept, the stale proposal was not applied');
  ok((await pending(owner)).length === 0, 'the stale proposal is removed');

  // stale delete too
  const staleDel = await call('DELETE', '/bills/AP-2', undefined, asha);
  await call('POST', '/bills?overwrite=1', { ...bill('AP-2', 1300), status: 'paid', paidAmount: 1200, payments: [{ date: '2026-09-06', amount: 1200, mode: 'cash' }] }, owner);
  const staleDelRes = await call('POST', `/pending-approvals/${staleDel.json.approval.id}/approve`, {}, owner);
  ok(staleDelRes.status === 409 && staleDelRes.json?.code === 'approval-stale' && billExists('AP-2'), 'stale delete is refused and the bill stays');

  // ---- 7. Batch: new bills save, edits wait ----
  const batch = await call('POST', '/bills/batch', {
    writes: [{ bill: bill('AP-2', 9999), overwrite: true }, { bill: bill('AP-NEW'), overwrite: false }],
  }, asha);
  ok(batch.status === 200 && Array.isArray(batch.json?.pending) && batch.json.pending.length === 1, 'Cashier batch splits: one proposal for the saved bill', JSON.stringify(batch.json));
  ok(billExists('AP-NEW') && readBill('AP-NEW').by === 'Asha', 'the new bill in the batch saved with by');
  ok(readBill('AP-2').totalAmount === 1300, 'the saved bill in the batch is unchanged while it waits');
  ok((await pending(owner)).length === 1, 'the batch edit is in the pending list');
  await call('POST', `/pending-approvals/${batch.json.pending[0].id}/reject`, {}, owner);

  // an unknown / already-handled proposal answers 404
  ok((await call('POST', '/pending-approvals/nope/approve', {}, owner)).status === 404, 'approving a proposal that is not there: 404');
  ok((await call('POST', '/pending-approvals/nope/reject', {}, owner)).status === 404, 'rejecting a proposal that is not there: 404');
} catch (err) {
  failed++;
  console.log('  FAIL threw', err?.stack || err);
} finally {
  child.kill();
  try { await exited; } catch { /* gone */ }
  fs.rmSync(T, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
