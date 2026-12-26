// Bill stock transaction on the real server: POST /api/bills and
// POST /api/bills/batch refuse shortfalls, move product stock with the bill
// atomically, and roll back on failure. A copy of server.js runs on temp books.
// Run: `node --test scripts/bill-stock-server-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stockEffect } from '../src/utils.js';

const PORT = 47472;
const base = `http://127.0.0.1:${PORT}/api`;

const item = (productId, quantity, name = productId) => ({ productId, name, unit: 'Pcs', quantity, rate: 100, taxPercent: 18 });
const bill = (id, items, { invoiceType = 'tax-invoice', status = 'unpaid', stockApplied, date = '2026-12-17', ...rest } = {}) => {
  const applied = stockApplied ?? stockEffect(items, invoiceType, status);
  return {
    id, invoiceNumber: id, invoiceType, invoiceDate: date, clientName: 'Test Client', status,
    totalAmount: 100, payments: [], ...rest,
    data: { items, totals: { total: 100 }, stockApplied: applied, ...(rest.data || {}) },
  };
};

test('bill stock is checked and written atomically with the bill', async (t) => {
  const root = path.resolve(fileURLToPath(import.meta.url), '..', '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-bill-stock-'));
  const app = path.join(temp, 'app');
  const books = path.join(temp, 'books');
  fs.mkdirSync(app);
  fs.mkdirSync(path.join(books, 'data'), { recursive: true });
  for (const file of ['server.js', 'package.json', 'src/utils.js',
    ...fs.readdirSync(path.join(root, 'src/utils')).filter((n) => n.endsWith('.js')).map((n) => 'src/utils/' + n)]) {
    fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(app, file));
  }
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(app, 'node_modules'), 'junction');
  fs.writeFileSync(path.join(books, 'data/port.txt'), String(PORT));

  const child = spawn(process.execPath, [path.join(app, 'server.js')], {
    cwd: app, env: { ...process.env, VBILL_HOME: books, VBILL_DEVICE_ACCESS: '', VBILL_PHONE_ACCESS: '', VBILL_PIN: '' },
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

  let ready = false;
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(base + '/products')).ok) { ready = true; break; } } catch { /* starting */ }
    if (child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, output);

  const call = async (method, url, body) => {
    const res = await fetch(base + url, {
      method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch { /* none */ }
    return { status: res.status, json };
  };
  const saveProduct = async (product) => {
    const res = await call('POST', '/products', product);
    assert.equal(res.status, 200);
  };
  const productFile = (id) => path.join(books, 'data/products', `${id}.json`);
  const billFile = (id) => path.join(books, 'data/bills', `${id}.json`);
  const readProduct = (id) => JSON.parse(fs.readFileSync(productFile(id), 'utf8'));

  await saveProduct({ id: 'pen', name: 'Blue Pen', unit: 'Pcs', stock: 10 });
  await saveProduct({ id: 'svc', name: 'Repair', unit: 'Hrs', kind: 'service' });
  await saveProduct({ id: 'blank', name: 'Blank Good', unit: 'Pcs' });
  await saveProduct({ id: 'scarf', name: 'Scarf', unit: 'Pcs', stock: 2 });
  await saveProduct({ id: 'typeStock', name: 'Type Stock', unit: 'Pcs', stock: 1 });
  await saveProduct({ id: 'quoted', name: 'Quoted Item', unit: 'Pcs', stock: 5 });
  await saveProduct({ id: 'batchB', name: 'Batch B', unit: 'Pcs', stock: 5 });
  await saveProduct({ id: 'loss', name: 'Loss Item', unit: 'Pcs', stock: 4 });
  await saveProduct({ id: 'csvProd', name: 'CSV Item', unit: 'Pcs', stock: 3 });
  await saveProduct({ id: 'lastUnit', name: 'Last Unit', unit: 'Pcs', stock: 1 });

  // A new sale decrements stock and returns the changed product records.
  let res = await call('POST', '/bills', bill('SALE-1', [item('pen', 3)]));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, true);
  assert.deepEqual(res.json.products.map((p) => [p.id, p.stock]), [['pen', 7]]);
  assert.equal(readProduct('pen').stock, 7);
  assert.equal(JSON.parse(fs.readFileSync(billFile('SALE-1'), 'utf8')).id, 'SALE-1');
  assert.ok(JSON.parse(fs.readFileSync(billFile('SALE-1'), 'utf8')).createdAt);

  // Editing the same bill counts its own earlier deduction back, and an
  // increase that would oversell is refused without changing any file.
  res = await call('POST', '/bills?overwrite=1', bill('SALE-1', [item('pen', 4)]));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(readProduct('pen').stock, 6);
  res = await call('POST', '/bills?overwrite=1', bill('SALE-1', [item('pen', 2)]));
  assert.equal(res.status, 200);
  assert.equal(readProduct('pen').stock, 8);
  res = await call('POST', '/bills?overwrite=1', bill('SALE-1', [item('pen', 11)]));
  assert.equal(res.status, 422, JSON.stringify(res.json));
  assert.equal(res.json.code, 'stock-short');
  assert.ok(res.json.error.includes('Blue Pen') && res.json.error.includes('need 9') && res.json.error.includes('only 8'), res.json.error);
  assert.equal(readProduct('pen').stock, 8);
  assert.equal(JSON.parse(fs.readFileSync(billFile('SALE-1'), 'utf8')).data.stockApplied.pen, -2);

  // Oversell is refused and leaves both the bill and product untouched.
  res = await call('POST', '/bills', bill('OVER-1', [item('scarf', 5)]));
  assert.equal(res.status, 422, JSON.stringify(res.json));
  assert.equal(res.json.code, 'stock-short');
  assert.ok(res.json.error.includes('Scarf') && res.json.error.includes('5') && res.json.error.includes('2'), res.json.error);
  assert.equal(fs.existsSync(billFile('OVER-1')), false);
  assert.equal(readProduct('scarf').stock, 2);

  // All four stock-taking document types refuse an oversell.
  for (const [i, invoiceType] of ['tax-invoice', 'bill-of-supply', 'composition', 'delivery-challan'].entries()) {
    res = await call('POST', '/bills', bill(`TYPE-${i}`, [item('typeStock', 2)], { invoiceType }));
    assert.equal(res.status, 422, `${invoiceType}: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.code, 'stock-short');
    assert.equal(fs.existsSync(billFile(`TYPE-${i}`)), false);
  }
  assert.equal(readProduct('typeStock').stock, 1);

  // Quotation, proforma and credit note stay unblocked.
  res = await call('POST', '/bills', bill('QUOTE-1', [item('quoted', 20)], { invoiceType: 'quotation' }));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  res = await call('POST', '/bills', bill('PROFORMA-1', [item('quoted', 20)], { invoiceType: 'proforma' }));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(readProduct('quoted').stock, 5);
  res = await call('POST', '/bills', bill('CN-1', [item('quoted', 2)], { invoiceType: 'credit-note' }));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(readProduct('quoted').stock, 7);
  // A credit note is not a stock-taking document: selling its returned stock
  // and then cancelling or deleting it is never refused for stock.
  res = await call('POST', '/bills', bill('QUOTED-SALE', [item('quoted', 7)]));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(readProduct('quoted').stock, 0);
  res = await call('POST', '/bills?overwrite=1', bill('CN-1', [item('quoted', 2)], { invoiceType: 'credit-note', status: 'cancelled' }));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(readProduct('quoted').stock, -2);
  res = await call('POST', '/bills', bill('CN-2', [item('quoted', 5)], { invoiceType: 'credit-note' }));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(readProduct('quoted').stock, 3);
  const cn2 = (await call('GET', '/bills')).json.find((b) => b.id === 'CN-2');
  res = await call('POST', '/bills?overwrite=1', { ...cn2, data: { ...cn2.data, stockApplied: {}, stockReturnedOnDelete: cn2.data.stockApplied } });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(readProduct('quoted').stock, -2);

  // A blank-stock good counts as zero and is refused the same way.
  res = await call('POST', '/bills', bill('BLANK-1', [item('blank', 1)]));
  assert.equal(res.status, 422, JSON.stringify(res.json));
  assert.equal(res.json.code, 'stock-short');
  assert.ok(res.json.error.includes('Blank Good') && res.json.error.includes('1') && res.json.error.includes('0'));
  assert.equal(fs.existsSync(billFile('BLANK-1')), false);
  assert.equal('stock' in readProduct('blank'), false);

  // A service is skipped: it moves no stock and never blocks.
  res = await call('POST', '/bills', bill('SVC-1', [item('svc', 50)]));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal('stock' in readProduct('svc'), false);

  // A batch combines the net deltas of all its writes: an edit that puts 2
  // back plus a new bill taking 3 leaves 0, though the new bill alone would
  // have been short.
  res = await call('POST', '/bills', bill('B1', [item('batchB', 4)]));
  assert.equal(res.status, 200);
  assert.equal(readProduct('batchB').stock, 1);
  res = await call('POST', '/bills/batch', { writes: [
    { bill: bill('B1', [item('batchB', 2)]), overwrite: true },
    { bill: bill('B2', [item('batchB', 3)]), overwrite: false },
  ] });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.success, true);
  assert.deepEqual(res.json.products.map((p) => [p.id, p.stock]), [['batchB', 0]]);
  assert.equal(res.json.results.length, 2);
  assert.equal(readProduct('batchB').stock, 0);
  assert.equal(JSON.parse(fs.readFileSync(billFile('B2'), 'utf8')).data.stockApplied.batchB, -3);
  const batchHistory = (await call('GET', '/edit-history?limit=100')).json || [];
  assert.ok(batchHistory.some((h) => h.action === 'changed' && h.number === 'B1'));
  assert.ok(batchHistory.some((h) => h.action === 'added' && h.number === 'B2'));

  // Combined deltas that would go below zero refuse the whole batch.
  await saveProduct({ id: 'combo', name: 'Combo', unit: 'Pcs', stock: 5 });
  res = await call('POST', '/bills/batch', { writes: [
    { bill: bill('COMBO-1', [item('combo', 3)]), overwrite: false },
    { bill: bill('COMBO-2', [item('combo', 3)]), overwrite: false },
  ] });
  assert.equal(res.status, 422, JSON.stringify(res.json));
  assert.equal(res.json.code, 'stock-short');
  assert.ok(res.json.error.includes('Combo') && res.json.error.includes('6') && res.json.error.includes('5'));
  assert.equal(readProduct('combo').stock, 5);
  assert.equal(fs.existsSync(billFile('COMBO-1')), false);
  assert.equal(fs.existsSync(billFile('COMBO-2')), false);

  // A failure while writing a bill rolls the product and earlier bills back.
  fs.mkdirSync(billFile('BATCH-BAD'));
  res = await call('POST', '/bills/batch', { writes: [
    { bill: bill('BATCH-GOOD', [item('loss', 2)]), overwrite: false },
    { bill: bill('BATCH-BAD', [item('loss', 2)]), overwrite: true },
  ] });
  assert.equal(res.status, 500, JSON.stringify(res.json));
  assert.equal(readProduct('loss').stock, 4);
  assert.equal(fs.existsSync(billFile('BATCH-GOOD')), false);

  // ?clientStock=1 is the bulk CSV bypass: bill saved, product untouched.
  res = await call('POST', '/bills?clientStock=1', bill('CSV-1', [item('csvProd', 5)]));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(fs.existsSync(billFile('CSV-1')), true);
  assert.equal(readProduct('csvProd').stock, 3);

  // Cancelling a sale puts stock back and is always allowed; un-cancelling
  // takes it out again and is refused when stock is short.
  await saveProduct({ id: 'unsale', name: 'Unsale', unit: 'Pcs', stock: 1 });
  res = await call('POST', '/bills', bill('UN-A', [item('unsale', 1)]));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  res = await call('POST', '/bills?overwrite=1', bill('UN-A', [item('unsale', 1)], { status: 'cancelled' }));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(readProduct('unsale').stock, 1);
  res = await call('POST', '/bills', bill('UN-B', [item('unsale', 1)]));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(readProduct('unsale').stock, 0);
  res = await call('POST', '/bills?overwrite=1', bill('UN-A', [item('unsale', 1)]));
  assert.equal(res.status, 422, JSON.stringify(res.json));
  assert.equal(res.json.code, 'stock-short');
  assert.ok(res.json.error.includes('Unsale') && res.json.error.includes('1') && res.json.error.includes('0'));
  assert.equal(readProduct('unsale').stock, 0);
  assert.equal(JSON.parse(fs.readFileSync(billFile('UN-A'), 'utf8')).status, 'cancelled');

  // Wrong-shape bill payloads are refused with 400 and written nowhere.
  for (const [label, body] of [
    ['payments string', bill('BAD-SHAPE-1', [item('pen', 1)], { payments: 'cash' })],
    ['payments object', bill('BAD-SHAPE-2', [item('pen', 1)], { payments: {} })],
    ['null payment entry', bill('BAD-SHAPE-3', [item('pen', 1)], { payments: [null] })],
    ['string payment entry', bill('BAD-SHAPE-4', [item('pen', 1)], { payments: ['cash'] })],
    ['items object', { ...bill('BAD-SHAPE-5', [item('pen', 1)]), data: { items: {} } }],
    ['items string', { ...bill('BAD-SHAPE-6', [item('pen', 1)]), data: { items: 'nope' } }],
    ['impossible invoice date', bill('BAD-SHAPE-7', [item('pen', 1)], { date: '2026-02-31' })],
    ['non-ISO invoice date', bill('BAD-SHAPE-8', [item('pen', 1)], { date: '05-11-2026' })],
  ]) {
    res = await call('POST', '/bills', body);
    assert.equal(res.status, 400, `${label}: ${JSON.stringify(res.json)}`);
    assert.equal(fs.existsSync(billFile(body.id)), false, `${label} wrote nothing`);
    assert.equal(readProduct('pen').stock, 8, `${label} moved no stock`);
  }

  // A negative or non-numeric quantity or rate is refused on bill and
  // purchase writes: totals clamp negatives to ₹0 while stock moved the other
  // way (docs/superpowers/specs/2026-12-26-data-consistency-design.md).
  for (const [label, body] of [
    ['negative data.items qty', bill('NEG-QTY-1', [item('pen', -2)])],
    ['negative top-level items qty', { ...bill('NEG-QTY-2', [item('pen', 1)]), items: [item('pen', -2)] }],
    ['negative rate', { ...bill('NEG-RATE-1', [item('pen', 1)]), data: { items: [{ ...item('pen', 1), rate: -5 }] } }],
    ['non-numeric qty', { ...bill('NEG-QTY-3', [item('pen', 1)]), data: { items: [{ ...item('pen', 1), quantity: 'abc' }] } }],
  ]) {
    res = await call('POST', '/bills', body);
    assert.equal(res.status, 400, `${label}: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.code, 'bad-request', label);
    assert.equal(fs.existsSync(billFile(body.id)), false, `${label} wrote nothing`);
    assert.equal(readProduct('pen').stock, 8, `${label} moved no stock`);
  }
  for (const [label, purchase] of [
    ['negative qty', { id: 'PUR-NEG-1', supplierName: 'Vendor', date: '2026-12-17', items: [{ name: 'Pen', quantity: -1, rate: 100, taxPercent: 0 }] }],
    ['negative rate', { id: 'PUR-NEG-2', supplierName: 'Vendor', date: '2026-12-17', items: [{ name: 'Pen', quantity: 1, rate: -100, taxPercent: 0 }] }],
  ]) {
    res = await call('POST', '/purchases', purchase);
    assert.equal(res.status, 400, `${label}: ${JSON.stringify(res.json)}`);
    assert.equal(res.json.code, 'bad-request', label);
    assert.equal(fs.existsSync(path.join(books, 'data/purchases', `${purchase.id}.json`)), false, `${label} wrote nothing`);
  }
  res = await call('POST', '/purchases', { id: 'PUR-OK-1', supplierName: 'Vendor', date: '2026-12-17', items: [{ name: 'Pen', quantity: 2, rate: 100, taxPercent: 0 }] });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(fs.existsSync(path.join(books, 'data/purchases', 'PUR-OK-1.json')), true);

  // A duplicate invoice number without overwrite is refused with 409.
  res = await call('POST', '/bills', bill('SALE-1', [item('pen', 1)]));
  assert.equal(res.status, 409, JSON.stringify(res.json));
  assert.equal(res.json.invoiceNumber, 'SALE-1');
  // Duplicate bill ids in one batch are refused with 400.
  res = await call('POST', '/bills/batch', { writes: [
    { bill: bill('DUP-1', [item('pen', 1)]), overwrite: false },
    { bill: bill('DUP-1', [item('pen', 1)]), overwrite: false },
  ] });
  assert.equal(res.status, 400, JSON.stringify(res.json));
  assert.equal(fs.existsSync(billFile('DUP-1')), false);
  assert.equal(readProduct('pen').stock, 8);

  // Batch route checks the period lock itself.
  res = await call('POST', '/period-lock', { upTo: '2026-11-30' });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  res = await call('POST', '/bills/batch', { writes: [
    { bill: bill('LOCKED-1', [item('pen', 1)], { date: '2026-11-15' }), overwrite: false },
  ] });
  assert.equal(res.status, 423, JSON.stringify(res.json));
  assert.equal(res.json.code, 'period-locked');
  assert.equal(readProduct('pen').stock, 8);
  assert.equal(fs.existsSync(billFile('LOCKED-1')), false);
  await call('POST', '/period-lock', { upTo: '' });

  // Two simultaneous saves for the last unit: one wins, one is refused.
  const [a, b] = await Promise.all([
    call('POST', '/bills', bill('LAST-A', [item('lastUnit', 1)])),
    call('POST', '/bills', bill('LAST-B', [item('lastUnit', 1)])),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 422]);
  assert.equal(readProduct('lastUnit').stock, 0);
  const okBill = a.status === 200 ? 'LAST-A' : 'LAST-B';
  const refusedBill = a.status === 200 ? 'LAST-B' : 'LAST-A';
  assert.equal(fs.existsSync(billFile(okBill)), true);
  assert.equal(fs.existsSync(billFile(refusedBill)), false);

  // Two devices saving the same bill at once: last write wins whole
  // (docs/superpowers/specs/2026-12-26-data-consistency-design.md; the
  // version-check rejection lives there). The earlier device's payment and
  // quantity are lost, never merged, and stock follows the winning save only.
  await saveProduct({ id: 'conc', name: 'Concurrent Item', unit: 'Pcs', stock: 20 });
  const concWithPay = bill('CONC-1', [item('conc', 2)], { payments: [{ id: 'pay-conc', amount: 100, date: '2026-12-17', mode: 'cash' }] });
  const concNoPay = bill('CONC-1', [item('conc', 5)]);
  const [c1, c2] = await Promise.all([
    call('POST', '/bills?overwrite=1', concWithPay),
    call('POST', '/bills?overwrite=1', concNoPay),
  ]);
  assert.deepEqual([c1.status, c2.status], [200, 200], JSON.stringify([c1.json, c2.json]));
  assert.deepEqual(fs.readdirSync(path.join(books, 'data/bills')).filter((n) => n.startsWith('CONC-1')), ['CONC-1.json']);
  const concFinal = (await call('GET', '/bills')).json.find((b) => b.id === 'CONC-1');
  const wonQty = concFinal.data.items[0].quantity;
  assert.ok(wonQty === 2 || wonQty === 5, `one whole save won (qty ${wonQty})`);
  const concWinner = wonQty === 2 ? concWithPay : concNoPay;
  assert.deepEqual(concFinal.data.items, concWinner.data.items, 'items are the winning save, not merged');
  assert.deepEqual(concFinal.payments, concWinner.payments, 'payments are the winning save, not merged');
  assert.deepEqual(concFinal.data.stockApplied, concWinner.data.stockApplied);
  assert.equal(readProduct('conc').stock, 20 - wonQty, 'stock applied the winning save once');
});

test('a stored negative-quantity bill line moves no stock', async (t) => {
  const root = path.resolve(fileURLToPath(import.meta.url), '..', '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-neg-stored-'));
  const app = path.join(temp, 'app');
  const books = path.join(temp, 'books');
  fs.mkdirSync(app);
  fs.mkdirSync(path.join(books, 'data/bills'), { recursive: true });
  fs.mkdirSync(path.join(books, 'data/products'), { recursive: true });
  for (const file of ['server.js', 'package.json', 'src/utils.js',
    ...fs.readdirSync(path.join(root, 'src/utils')).filter((n) => n.endsWith('.js')).map((n) => 'src/utils/' + n)]) {
    fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(app, file));
  }
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(app, 'node_modules'), 'junction');
  const probe = net.createServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  fs.writeFileSync(path.join(books, 'data/port.txt'), String(port));

  // Seed a product at stock 10 and a bill saved before the negative-line fix:
  // quantity -3, no stockApplied (as pre-v1.10.76 bills have none).
  fs.writeFileSync(path.join(books, 'data/products/pen.json'), JSON.stringify({ id: 'pen', name: 'Blue Pen', unit: 'Pcs', stock: 10 }));
  fs.writeFileSync(path.join(books, 'data/bills/NEG.json'), JSON.stringify({
    id: 'NEG', invoiceNumber: 'NEG', invoiceType: 'tax-invoice', invoiceDate: '2026-12-17',
    clientName: 'Test Client', status: 'unpaid', totalAmount: 0, payments: [],
    data: { items: [{ productId: 'pen', name: 'Blue Pen', unit: 'Pcs', quantity: -3, rate: 100, taxPercent: 18 }], totals: { total: 0 } },
  }));

  const child = spawn(process.execPath, [path.join(app, 'server.js')], {
    cwd: app, env: { ...process.env, VBILL_HOME: books, VBILL_DEVICE_ACCESS: '', VBILL_PHONE_ACCESS: '', VBILL_PIN: '' },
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
  let ready = false;
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/products`)).ok) { ready = true; break; } } catch { /* starting */ }
    if (child.exitCode !== null) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, output);
  const call = async (method, url, body) => {
    const res = await fetch(`http://127.0.0.1:${port}/api${url}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch { /* none */ }
    return { status: res.status, json };
  };
  const stock = async () => (await call('GET', '/products')).json.find((p) => p.id === 'pen').stock;
  assert.equal(await stock(), 10);

  // Correcting the stored negative line to 2 takes exactly 2 out (10 - 2 = 8):
  // the stored -3 counts as quantity 0 and adds no stock back.
  const res = await call('POST', '/bills?overwrite=1', bill('NEG', [item('pen', 2)]));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(await stock(), 8, 'the stored negative line is not added back on the edit');
});
