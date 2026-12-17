// Invoice stock guard: shared pure rules used by the invoice editor and the
// server bill transaction. Run: `node --test scripts/invoice-guard-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STOCK_TAKING_TYPES, shortfallsForChanges, stockProblems, resolveInvoiceLines,
} from '../src/utils/invoiceGuard.js';
import { stockEffect } from '../src/utils.js';

const pen = { id: 'p1', name: 'Blue Pen', unit: 'Pcs', stock: 10, altUnit: 'Box', altFactor: 12 };
const service = { id: 's1', name: 'Repair', unit: 'Hrs', kind: 'service' };
const kit = { id: 'k1', name: 'School Kit', unit: 'Set', stock: 5, kit: true, madeHere: true, bom: [{ productId: 'p1', qty: 2 }, { productId: 'p2', qty: 1 }] };
const notebook = { id: 'p2', name: 'Notebook', unit: 'Pcs', stock: 4 };
const products = [pen, service, kit, notebook];

test('the four stock-taking types are the ones guarded', () => {
  assert.deepEqual(STOCK_TAKING_TYPES, ['tax-invoice', 'bill-of-supply', 'composition', 'delivery-challan']);
  const items = [{ name: 'Blue Pen', productId: 'p1', unit: 'Pcs', quantity: 1, rate: 10, taxPercent: 18 }];
  for (const type of STOCK_TAKING_TYPES) {
    const after = stockEffect(items, type, 'unpaid');
    assert.deepEqual(stockProblems({ products, appliedBefore: {}, appliedAfter: after }), []);
  }
  // A quotation, proforma or credit note moves no stock out and is never
  // refused by the guard.
  for (const type of ['quotation', 'proforma', 'credit-note', 'sales-order']) {
    const after = stockEffect(items, type, 'unpaid');
    assert.deepEqual(stockProblems({ products, appliedBefore: {}, appliedAfter: after }), []);
  }
});

test('two lines of one product add up and report the total shortfall', () => {
  const items = [
    { productId: 'p1', unit: 'Pcs', quantity: 6, rate: 10, taxPercent: 18 },
    { productId: 'p1', unit: 'Pcs', quantity: 5, rate: 10, taxPercent: 18 },
  ];
  const after = stockEffect(items, 'tax-invoice', 'unpaid');
  assert.deepEqual(after, { p1: -11 });
  const short = shortfallsForChanges({ products, changes: { p1: -11 } });
  assert.deepEqual(short, [{ id: 'p1', name: 'Blue Pen', needed: 11, available: 10, before: 10, after: -1, change: -11 }]);
});

test('alternate-unit lines count in the product base unit', () => {
  const items = [{ productId: 'p1', unit: 'Box', unitFactor: 12, baseUnit: 'Pcs', quantity: 1, rate: 120, taxPercent: 18 }];
  const after = stockEffect(items, 'bill-of-supply', 'unpaid');
  assert.deepEqual(after, { p1: -12 });
  assert.equal(stockProblems({ products, appliedBefore: {}, appliedAfter: after })[0].needed, 12);
  // 10 pieces in stock: 1 box (12 pieces) is refused; 5 pieces is fine.
  assert.equal(shortfallsForChanges({ products, changes: { p1: -10 } }).length, 0);
  assert.equal(shortfallsForChanges({ products, changes: { p1: -12 } }).length, 1);
});

test('kit lines are guarded through their item products', () => {
  const items = [{ productId: 'k1', unit: 'Set', quantity: 3, rate: 200, taxPercent: 18, kitItems: [{ productId: 'p1', qty: 2 }, { productId: 'p2', qty: 1 }] }];
  const after = stockEffect(items, 'tax-invoice', 'unpaid');
  assert.deepEqual(after, { p1: -6, p2: -3 });
  const short = stockProblems({ products, appliedBefore: {}, appliedAfter: after });
  assert.equal(short.length, 0, 'six pens and three notebooks are enough');
  const more = stockEffect([{ ...items[0], quantity: 5 }], 'tax-invoice', 'unpaid');
  assert.deepEqual(more, { p1: -10, p2: -5 });
  assert.deepEqual(shortfallsForChanges({ products, changes: more }).map((s) => [s.id, s.needed, s.available]), [['p2', 5, 4]]);
});

test('blank-stock goods count as zero; services are skipped', () => {
  const blank = { id: 'b1', name: 'Blank Stock Item', unit: 'Pcs' };
  const listed = [...products, blank];
  const short = shortfallsForChanges({ products: listed, changes: { b1: -1 } });
  assert.deepEqual(short, [{ id: 'b1', name: 'Blank Stock Item', needed: 1, available: 0, before: 0, after: -1, change: -1 }]);
  assert.deepEqual(shortfallsForChanges({ products: listed, changes: { s1: -5 } }), []);
  assert.deepEqual(shortfallsForChanges({ products: listed, changes: { missing: -5 } }), []);
});

test('an edit counts the bill own earlier deduction back', () => {
  // Today stock is 3 after this bill already took 5 from 8.
  const listed = [{ ...pen, stock: 3 }];
  // Unchanged save: no delta, allowed.
  assert.deepEqual(stockProblems({ products: listed, appliedBefore: { p1: -5 }, appliedAfter: { p1: -5 } }), []);
  // Reducing 5 -> 3 puts 2 back.
  assert.deepEqual(stockProblems({ products: listed, appliedBefore: { p1: -5 }, appliedAfter: { p1: -3 } }), []);
  // Raising 5 -> 6 takes one more, leaving 2.
  assert.deepEqual(stockProblems({ products: listed, appliedBefore: { p1: -5 }, appliedAfter: { p1: -6 } }), []);
  // Raising 5 -> 9 takes four more, but only three are left.
  assert.deepEqual(stockProblems({ products: listed, appliedBefore: { p1: -5 }, appliedAfter: { p1: -9 } })[0].needed, 4);
});

test('an old oversold bill can be re-saved unchanged but not sell more', () => {
  const listed = [{ ...pen, stock: -2 }];
  assert.deepEqual(stockProblems({ products: listed, appliedBefore: { p1: -5 }, appliedAfter: { p1: -5 } }), []);
  const more = stockProblems({ products: listed, appliedBefore: { p1: -5 }, appliedAfter: { p1: -6 } });
  assert.equal(more.length, 1);
  assert.equal(more[0].change, -1);
  assert.equal(more[0].after, -3);
});

test('unlinked rows link to one exact saved product by trimmed, case and space-insensitive name', () => {
  const input = [{ id: 'l1', name: '  blue   PEN ', unit: 'Pcs', quantity: 2, rate: 10 }];
  const { items, problems } = resolveInvoiceLines({ items: input, products, legacyIds: [] });
  assert.deepEqual(problems, []);
  assert.equal(items[0].productId, 'p1');
  assert.equal(items[0].name, '  blue   PEN ', 'the typed name is kept');
  assert.equal(input[0].productId, undefined, 'the input row is not mutated');
  // A kit gets its items; an alternate unit gets the box factor fields.
  const kitRow = resolveInvoiceLines({ items: [{ id: 'l2', name: 'School Kit', unit: 'Set', quantity: 1 }], products, legacyIds: [] });
  assert.equal(kitRow.items[0].productId, 'k1');
  assert.deepEqual(kitRow.items[0].kitItems, [{ productId: 'p1', qty: 2 }, { productId: 'p2', qty: 1 }]);
  const boxRow = resolveInvoiceLines({ items: [{ id: 'l3', name: 'Blue Pen', unit: 'Box', quantity: 1 }], products, legacyIds: [] });
  assert.equal(boxRow.items[0].productId, 'p1');
  assert.equal(boxRow.items[0].unitFactor, 12);
  assert.equal(boxRow.items[0].baseUnit, 'Pcs');
  // The box row now moves 12 pieces through stockEffect.
  assert.deepEqual(stockEffect(boxRow.items, 'tax-invoice', 'unpaid'), { p1: -12 });
});

test('missing, ambiguous and unit-mismatched rows are reported and left unlinked', () => {
  const twice = [...products, { ...pen, id: 'p1b', name: 'blue pen' }];
  const { items, problems } = resolveInvoiceLines({
    items: [
      { id: 'm', name: 'Ghost Item', unit: 'Pcs', quantity: 1 },
      { id: 'a', name: 'Blue Pen', unit: 'Pcs', quantity: 1 },
      { id: 'u', name: 'Blue Pen', unit: 'Box', quantity: 1 },
    ],
    products: twice,
    legacyIds: [],
  });
  assert.deepEqual(problems.map((p) => [p.itemId, p.reason]), [['m', 'missing'], ['a', 'ambiguous'], ['u', 'ambiguous']]);
  assert.deepEqual(items.map((i) => i.productId), [undefined, undefined, undefined]);
  for (const p of problems) assert.equal(typeof p.message, 'string');
  assert.ok(/Products/.test(problems[0].message));
  assert.ok(/pick|choose/i.test(problems[1].message));

  const oneMismatch = resolveInvoiceLines({ items: [{ id: 'u2', name: 'Blue Pen', unit: 'Kg', quantity: 1 }], products, legacyIds: [] });
  assert.deepEqual(oneMismatch.problems.map((p) => [p.itemId, p.reason]), [['u2', 'unit']]);
  assert.equal(oneMismatch.items[0].productId, undefined);
  assert.ok(/Pcs/.test(oneMismatch.problems[0].message) && /Box/.test(oneMismatch.problems[0].message));
  // A service's unit is not required to match a goods unit.
  const svc = resolveInvoiceLines({ items: [{ id: 'sv', name: 'Repair', unit: 'Pcs', quantity: 1 }], products, legacyIds: [] });
  assert.deepEqual(svc.problems, []);
  assert.equal(svc.items[0].productId, 's1');
});

test('delivery-charge, already-linked and legacy rows are exempt and untouched', () => {
  const rows = [
    { id: 'c', name: 'Delivery charges', isCharge: true, unit: 'Nos', quantity: 1 },
    { id: 'linked', name: 'Whatever', productId: 'p1', unit: 'Pcs', quantity: 1 },
    { id: 'old', name: 'Old one-off line', unit: 'Pcs', quantity: 1 },
    { id: 'blank', name: '', unit: 'Pcs', quantity: 1 },
  ];
  const snapshot = JSON.parse(JSON.stringify(rows));
  const { items, problems } = resolveInvoiceLines({ items: rows, products: [], legacyIds: new Set(['old']) });
  assert.deepEqual(problems, []);
  assert.deepEqual(items, snapshot);
});

test('shortfall messages name the product and the amounts', async () => {
  const { shortfallMessage } = await import('../src/utils/invoiceGuard.js');
  const text = shortfallMessage({ name: 'Blue Pen', needed: 12, available: 10 });
  assert.ok(text.includes('Blue Pen') && text.includes('12') && text.includes('10'));
});
