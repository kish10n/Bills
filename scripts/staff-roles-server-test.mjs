// Staff logins and roles, against a real server: a copy of server.js in a
// throw-away folder, its books in another (VBILL_HOME), on test port 47480.
//   1. before Staff logins is turned on, every route answers as before;
//   2. enabling needs an owner account; accounts store only a PIN hash;
//   3. with it on, a mutating route needs a session (PC too) and a role that
//      allows it: Cashier saves bills/receipts, is refused settings and stock;
//      Delivery is refused whole-bill saves but may change dispatch status;
//   4. per-business roles: the switcher list shows only businesses with a role;
//   5. sessions live in memory: a server restart signs everyone out.
//
// Run: `node scripts/staff-roles-server-test.mjs`
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(fileURLToPath(import.meta.url), '..', '..');
const PORT = 47480;
const BASE = `http://127.0.0.1:${PORT}/api`;
let passed = 0, failed = 0;
const ok = (cond, label, extra = '') => { if (cond) { passed++; console.log(`  ok ${label}`); } else { failed++; console.log(`  FAIL ${label} ${extra}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-staff-test-'));
const APP = path.join(T, 'app');
const BOOKS = path.join(T, 'books');
for (const f of ['server.js', 'package.json', 'src/utils.js', ...fs.readdirSync(path.join(ROOT, 'src', 'utils')).filter((n) => n.endsWith('.js')).map((n) => `src/utils/${n}`)]) {
  fs.mkdirSync(path.dirname(path.join(APP, f)), { recursive: true });
  fs.copyFileSync(path.join(ROOT, f), path.join(APP, f));
}
fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(APP, 'node_modules'), 'junction');
fs.mkdirSync(path.join(BOOKS, 'data'), { recursive: true });
fs.writeFileSync(path.join(BOOKS, 'data', 'port.txt'), String(PORT));

const startServer = () => {
  const child = spawn(process.execPath, [path.join(APP, 'server.js')], {
    cwd: APP, env: { ...process.env, VBILL_HOME: BOOKS, VBILL_DEVICE_ACCESS: '', VBILL_PHONE_ACCESS: '', VBILL_PIN: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const exited = new Promise((r) => child.on('exit', r));
  return { child, exited, output: () => out };
};
let srv = startServer();

const call = async (method, url, body, cookie = '') => {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(BASE + url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  let json = null;
  try { json = await res.json(); } catch { /* none */ }
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, json, cookie: setCookie ? setCookie.split(';')[0] : cookie, setCookie };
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

try {
  if (!(await waitUp())) throw new Error(`server did not start:\n${srv.output()}`);

  // ---- before enabling: nothing changes ----
  const before = await call('GET', '/staff/session');
  ok(before.status === 200 && before.json?.enabled === false, 'before enabling: staff session is off');
  ok((await call('POST', '/bills', bill('NF-1'))).status === 200, 'before enabling: a bill saves with no session');
  ok((await call('POST', '/products', { id: 'p1', name: 'Pen', price: 10 })).status === 200, 'before enabling: a product saves with no session');
  ok((await call('POST', '/profile', { businessName: 'Codegravy Infotech', gstin: '29ABCDE1234F1ZW' })).status === 200, 'active business saved');
  ok((await call('POST', '/profiles', { id: 'biz_a', businessName: 'Codegravy Infotech', gstin: '29ABCDE1234F1ZW' })).status === 200, 'business A copy saved');
  ok((await call('POST', '/profiles', { id: 'biz_b', businessName: 'Other Firm', gstin: '29ZZZZZ9999Z1Z5' })).status === 200, 'business B copy saved');

  // ---- enabling needs an owner account first ----
  const early = await call('POST', '/staff/settings', { enabled: true });
  ok(early.status === 409 && early.json?.code === 'need-owner', 'enabling before an owner exists: refused (need-owner)', JSON.stringify(early.json));
  ok((await call('POST', '/staff', { name: 'Kishan', pin: '12345', role: 'owner' })).status === 400, 'a 5-digit PIN is refused');
  ok((await call('POST', '/staff', { name: '', pin: '123456' })).status === 400, 'a blank name is refused');

  const ownerCreate = await call('POST', '/staff', { name: 'Kishan', pin: '123456', role: 'owner' });
  ok(ownerCreate.status === 201 && ownerCreate.json?.account?.id && !('hash' in (ownerCreate.json?.account || {})), 'owner account created, hash not returned', JSON.stringify(ownerCreate.json));
  const ownerId = ownerCreate.json.account.id;
  const staffFile = fs.readFileSync(path.join(BOOKS, 'data', 'staff.json'), 'utf8');
  ok(!staffFile.includes('123456') && JSON.parse(staffFile).accounts[0].hash, 'staff.json holds only a PIN hash, never the digits');
  ok((await call('POST', '/staff', { name: 'kishan', pin: '222222', role: 'owner' })).status === 409, 'the same name twice is refused');
  ok((await call('POST', '/staff/settings', { enabled: true })).status === 200, 'Staff logins turned on');

  // ---- with it on: PC needs a session too, reads stay open ----
  ok((await call('GET', '/bills')).status === 200, 'reads stay open with no session');
  const noSession = await call('POST', '/bills', bill('NS-1'));
  ok(noSession.status === 401 && noSession.json?.code === 'staff-login', 'a write with no session is refused (401 staff-login)', JSON.stringify(noSession.json));
  ok((await call('POST', '/staff/login', { accountId: ownerId, pin: '999999' })).status === 401, 'login with a wrong PIN: 401');

  const ownerLogin = await call('POST', '/staff/login', { accountId: ownerId, pin: '123456' });
  ok(ownerLogin.status === 200 && ownerLogin.cookie.startsWith('vbill_staff='), 'owner logs in and gets the session cookie');
  const owner = ownerLogin.cookie;
  ok(/HttpOnly/.test(ownerLogin.setCookie || ''), 'the session cookie is HttpOnly');

  // Second owner allowed; Cashier and Delivery accounts
  const owner2 = await call('POST', '/staff', { name: 'Priya', pin: '333333', role: 'owner' }, owner);
  ok(owner2.status === 201 && owner2.json?.role === 'owner', 'a second owner is allowed');
  const ashaCreate = await call('POST', '/staff', { name: 'Asha', pin: '654321', role: 'cashier' }, owner);
  ok(ashaCreate.status === 201, 'Cashier account created');
  const ashaId = ashaCreate.json.account.id;
  const raviCreate = await call('POST', '/staff', { name: 'Ravi', pin: '111111', role: 'delivery' }, owner);
  ok(raviCreate.status === 201, 'Delivery account created');
  const raviId = raviCreate.json.account.id;

  const ownerBill = await call('POST', '/bills', bill('SR-1'), owner);
  ok(ownerBill.status === 200 && readBill('SR-1').by === 'Kishan', 'owner saves a bill; by records the owner', JSON.stringify(readBill('SR-1').by));

  // ---- Cashier ----
  const ashaLogin = await call('POST', '/staff/login', { accountId: ashaId, pin: '654321' });
  ok(ashaLogin.status === 200, 'Cashier logs in');
  const asha = ashaLogin.cookie;
  ok((await call('POST', '/bills', bill('SR-2'), asha)).status === 200 && readBill('SR-2').by === 'Asha', 'Cashier saves a new bill; by records the cashier');
  const rcpt = await call('POST', '/receipts', { id: 'rcp_1', billId: 'SR-1', amount: 100, date: '2026-09-02' }, asha);
  ok(rcpt.status === 200 && JSON.parse(fs.readFileSync(path.join(BOOKS, 'data', 'receipts', 'rcp_1.json'), 'utf8')).by === 'Asha', 'Cashier records a receipt; by records the cashier');
  const cClient = await call('POST', '/clients', { id: 'c1', name: 'Cash Client' }, asha);
  ok(cClient.status === 200, 'Cashier saves a client');
  for (const [label, method, url, body] of [
    ['a product', 'POST', '/products', { id: 'p2', name: 'Ink', price: 20 }],
    ['a product price import', 'POST', '/products/price-update', { changes: [] }],
    ['an expense', 'POST', '/expenses', { id: 'e1', date: '2026-09-02', amount: 50, description: 'Tea' }],
    ['a setting', 'POST', '/meta/enabledModules', { value: {} }],
    ['a stock adjustment', 'POST', '/stock-adjustments', { id: 'adj1', date: '2026-09-02', productId: 'p1', quantity: -1, reason: 'damaged' }],
    ['a staff role', 'POST', '/staff/roles', { accountId: ashaId, role: 'owner' }],
    ['a staff account', 'POST', '/staff', { name: 'Mallory', pin: '121212', role: 'cashier' }],
  ]) {
    const r = await call(method, url, body, asha);
    ok(r.status === 403 && r.json?.code === 'role-denied', `Cashier is refused ${label} (403 role-denied)`, `${r.status} ${JSON.stringify(r.json)}`);
  }
  ok((await call('POST', '/staff/roles', { accountId: ashaId, role: 'owner' }, asha)).status === 403, 'Cashier cannot promote themselves');
  ok((await call('GET', '/staff', undefined, asha)).status === 403, 'Cashier cannot read the account list and role map');
  ok((await call('GET', '/staff', undefined, owner)).status === 200, 'Owner reads the staff list and role map');

  // ---- Delivery ----
  const raviLogin = await call('POST', '/staff/login', { accountId: raviId, pin: '111111' });
  ok(raviLogin.status === 200, 'Delivery logs in');
  const ravi = raviLogin.cookie;
  ok((await call('POST', '/bills', bill('SR-3'), ravi)).status === 403, 'Delivery is refused a whole-bill save');
  ok((await call('POST', '/bills/SR-1/dispatch-status', { dispatchStatus: 'nonsense' }, ravi)).status === 400, 'a bad dispatch status is refused');
  const disp = await call('POST', '/bills/SR-1/dispatch-status', { dispatchStatus: 'ready' }, ravi);
  ok(disp.status === 200 && readBill('SR-1').dispatchStatus === 'ready' && readBill('SR-1').dispatchedBy === 'Ravi', 'Delivery marks a bill ready to dispatch; who did it is recorded', JSON.stringify(disp.json));
  ok(readBill('SR-1').totalAmount === 1180, 'the dispatch route changes nothing else on the bill');
  ok((await call('POST', '/receipts', { id: 'rcp_2', amount: 1 }, ravi)).status === 403, 'Delivery is refused a receipt');
  ok((await call('POST', '/bills/SR-2/dispatch-status', { dispatchStatus: 'dispatched' }, asha)).status === 200, 'Cashier may also mark dispatch status');

  // ---- per-business roles and switching business ----
  const ashaProfiles = await call('GET', '/profiles', undefined, asha);
  const ashaIds = (ashaProfiles.json || []).map((p) => p.id);
  ok(ashaIds.includes('biz_a') && !ashaIds.includes('biz_b'), 'Cashier is offered only businesses where they have a role', JSON.stringify(ashaIds));
  const ownerProfiles = await call('GET', '/profiles', undefined, owner);
  const ownerIds = (ownerProfiles.json || []).map((p) => p.id);
  ok(ownerIds.includes('biz_a') && ownerIds.includes('biz_b'), 'an Owner sees every business (to manage roles and switch)', JSON.stringify(ownerIds));

  // An owner opens business B and gives the Cashier a role there.
  ok((await call('POST', '/profile', { businessName: 'Other Firm', gstin: '29ZZZZZ9999Z1Z5' }, owner)).status === 200, 'Owner switches to business B (POST /api/profile)');
  ok((await call('POST', '/products', { id: 'prod-b', name: 'B Product', price: 5 }, owner)).status === 200, 'an Owner can work in B even before roles are set');
  ok((await call('POST', '/staff/roles', { accountId: ashaId, role: 'cashier' }, owner)).status === 200, 'Owner gives the Cashier a role in B');
  ok((await call('POST', '/profile', { businessName: 'Codegravy Infotech', gstin: '29ABCDE1234F1ZW' }, owner)).status === 200, 'Owner switches back to A');
  ok((await call('POST', '/products', { id: 'prod-a', name: 'A Product', price: 5 }, owner)).status === 200, 'back in A the Owner can work as before');

  const ashaProfiles2 = await call('GET', '/profiles', undefined, asha);
  const ashaIds2 = (ashaProfiles2.json || []).map((p) => p.id);
  ok(ashaIds2.includes('biz_a') && ashaIds2.includes('biz_b'), 'Cashier now sees both businesses where they have a role', JSON.stringify(ashaIds2));

  // A Cashier switches between their businesses through the narrow switch route.
  ok((await call('POST', '/profile', { businessName: 'Other Firm', gstin: '29ZZZZZ9999Z1Z5' }, asha)).status === 403, 'Cashier cannot save business details (POST /api/profile refused)');
  const cashierSwitch = await call('POST', '/profile/switch', { id: 'biz_b' }, asha);
  ok(cashierSwitch.status === 200 && cashierSwitch.json?.profile?.businessName === 'Other Firm', 'Cashier switches to B through /api/profile/switch', JSON.stringify(cashierSwitch.json));
  ok((await call('POST', '/products', { id: 'prod-b2', name: 'B2', price: 5 }, asha)).status === 403, 'in B the Cashier still cannot add products');
  ok((await call('POST', '/profile/switch', { id: 'biz_a' }, asha)).status === 200, 'Cashier switches back to A');
  // business C: no role for the Cashier, no copy of its own yet
  ok((await call('POST', '/profiles', { id: 'biz_c', businessName: 'Third Firm', gstin: '29YYYYY8888Y1Y5' }, owner)).status === 200, 'business C saved');
  const toC = await call('POST', '/profile/switch', { id: 'biz_c' }, asha);
  ok(toC.status === 403 && toC.json?.code === 'role-denied', 'Cashier cannot switch to a business where they have no role', JSON.stringify(toC.json));
  const ownerToC = await call('POST', '/profile/switch', { id: 'biz_c' }, owner);
  ok(ownerToC.status === 200, 'an Owner can switch to a business with no roles yet');
  ok((await call('POST', '/profile/switch', { id: 'biz_a' }, owner)).status === 200, 'Owner switches back to A');

  // ---- sessions live in memory; restart signs everyone out ----
  srv.child.kill();
  await srv.exited;
  srv = startServer();
  if (!(await waitUp())) throw new Error(`server did not restart:\n${srv.output()}`);
  const afterRestart = await call('POST', '/bills', bill('SR-9'), owner);
  ok(afterRestart.status === 401 && afterRestart.json?.code === 'staff-login', 'after a server restart the old session no longer works');
  const ownerAgain = await call('POST', '/staff/login', { accountId: ownerId, pin: '123456' });
  ok(ownerAgain.status === 200, 'owner can log in again after the restart');
  ok((await call('POST', '/staff/login', { name: 'kishan', pin: '123456' })).status === 200, 'login also works by name');

  // keep at least one Owner
  ok((await call('POST', '/staff/roles', { accountId: owner2.json.account.id, role: '' }, ownerAgain.cookie)).status === 200, 'the second Owner can be given no role while the first remains');
  const demoteLast = await call('POST', '/staff/roles', { accountId: ownerId, role: 'cashier' }, ownerAgain.cookie);
  ok(demoteLast.status === 409 && demoteLast.json?.code === 'last-owner', 'demoting the last Owner is refused', JSON.stringify(demoteLast.json));
  const deleteLast = await call('DELETE', `/staff/${ownerId}`, undefined, ownerAgain.cookie);
  ok(deleteLast.status === 409 && deleteLast.json?.code === 'last-owner', 'removing the last Owner is refused', JSON.stringify(deleteLast.json));

  // changing a PIN or removing an account ends its sessions
  const ashaAgain = await call('POST', '/staff/login', { accountId: ashaId, pin: '654321' });
  ok((await call('POST', `/staff/${ashaId}/pin`, { pin: '654320' }, ownerAgain.cookie)).status === 200, 'owner resets a Cashier PIN');
  ok((await call('POST', '/bills', bill('SR-10'), ashaAgain.cookie)).status === 401, 'a PIN reset ends that account’s sessions');
  ok((await call('POST', '/staff/login', { accountId: ashaId, pin: '654321' })).status === 401, 'the old PIN no longer logs in');
  const ashaNew = await call('POST', '/staff/login', { accountId: ashaId, pin: '654320' });
  ok(ashaNew.status === 200, 'the new PIN logs in');

  // turning Staff logins off makes every route open again but keeps accounts/roles
  ok((await call('POST', '/staff/settings', { enabled: false }, ownerAgain.cookie)).status === 200, 'owner turns Staff logins off');
  ok((await call('POST', '/bills', bill('SR-11'), ashaNew.cookie)).status === 200, 'with Staff logins off, routes answer without a live session');
  const stillThere = await call('GET', '/staff');
  ok(stillThere.json?.enabled === false && stillThere.json?.accounts?.length >= 4, 'accounts are kept while Staff logins is off');
  ok((await call('POST', '/staff/settings', { enabled: true })).status === 200, 'turning it back on needs no new owner (roles stayed)');
  ok((await call('POST', '/bills', bill('SR-12'), ashaNew.cookie)).status === 401, 'turning it back on needs a fresh sign-in');

  // the wrong-PIN limiter, last (it blocks further tries on this PC for a while)
  for (let i = 0; i < 5; i++) await call('POST', '/staff/login', { accountId: ownerId, pin: '000000' });
  const limited = await call('POST', '/staff/login', { accountId: ownerId, pin: '123456' });
  ok(limited.status === 429 && limited.json?.code === 'wait', 'after five wrong PINs the next try must wait', JSON.stringify(limited.json));
} catch (err) {
  failed++;
  console.log('  FAIL threw', err?.stack || err);
} finally {
  srv.child.kill();
  try { await srv.exited; } catch { /* gone */ }
  fs.rmSync(T, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
