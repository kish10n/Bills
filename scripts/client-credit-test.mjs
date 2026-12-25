// Client overpayment credit: balance per bill, FIFO client credit and the
// dual-entry transfer plan. Run: `node --test scripts/client-credit-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { getBillOverpayment, getClientCredit, planCreditApplication } from '../src/utils/clientCredit.js';
import { localToday } from '../src/utils.js';

const sale = (id, over = {}) => ({
  id, invoiceType: 'tax-invoice', invoiceNumber: id, invoiceDate: '2026-11-01',
  clientName: 'Ravi Stores', totalAmount: 100, status: 'unpaid', payments: [],
  ...over,
});
const pay = (amount, mode = 'cash') => ({ amount, mode });

test('bill overpayment counts real payments only and handles non-sale or cancelled bills', () => {
  assert.equal(getBillOverpayment(null), 0);
  assert.equal(getBillOverpayment(sale('none')), -100);
  assert.equal(getBillOverpayment(sale('paid', { payments: [pay(120)] })), 20);
  assert.equal(getBillOverpayment(sale('ignored-inbound', { payments: [pay(120), pay(50, 'credit-applied')] })), 20);
  assert.equal(getBillOverpayment(sale('transferred-out', { payments: [pay(120), pay(-20, 'credit-transferred-out')] })), 0);
  assert.equal(getBillOverpayment(sale('cancelled', { status: 'cancelled', payments: [pay(50)] })), 50);
  for (const invoiceType of ['quotation', 'proforma', 'delivery-challan', 'sales-order']) {
    assert.equal(getBillOverpayment(sale(`not-${invoiceType}`, { invoiceType, payments: [pay(50)] })), 50, invoiceType);
  }
  const tds = sale('tds', { payments: [pay(100)], data: { totals: { tdsAmount: 10 } } });
  assert.equal(getBillOverpayment(tds), 10, 'TDS deducted by the client is not an overpayment');
  assert.equal(getBillOverpayment(sale('string-amount', { payments: [{ amount: '25' }] })), -75, 'numeric string payment counted');
  assert.equal(getBillOverpayment(sale('blank-amount', { payments: [{ amount: '' }] })), -100, 'bad payment entries are zero');
});

test('client credit is matched by normalised name, ignores tiny excess and sorts oldest first', () => {
  assert.deepEqual(getClientCredit('', [sale('a')]), { available: 0, sources: [] });
  assert.deepEqual(getClientCredit(null, [sale('a')]), { available: 0, sources: [] });
  assert.deepEqual(getClientCredit('Ravi Stores', undefined), { available: 0, sources: [] });

  const bills = [
    sale('newer', { invoiceNumber: 'INV-3', invoiceDate: '2026-11-10', payments: [pay(150)] }),
    sale('other', { clientName: 'Mohan Traders', payments: [pay(200)] }),
    sale('under', { invoiceNumber: 'INV-U', payments: [pay(90)] }),
    sale('older', { clientName: '  ravi   stores ', invoiceNumber: 'INV-1', invoiceDate: '2026-10-01', payments: [pay(120)] }),
    sale('tiny', { invoiceNumber: 'INV-T', payments: [pay(100.004)] }),
    sale('tiny-over', { invoiceNumber: 'INV-T2', payments: [pay(100.006)] }),
    sale('no-date', { invoiceNumber: 'INV-0', invoiceDate: '', payments: [pay(110)] }),
  ];
  const credit = getClientCredit('Ravi Stores', bills);
  assert.equal(credit.available, 80.006);
  assert.deepEqual(credit.sources.map((s) => s.billId), ['no-date', 'older', 'tiny-over', 'newer']);
  assert.deepEqual(credit.sources.find((s) => s.billId === 'older'), {
    billId: 'older', invoiceNumber: 'INV-1', overpaid: 20, invoiceDate: '2026-10-01',
  });
  assert.equal(credit.sources.find((s) => s.billId === 'newer').overpaid, 50);
  assert.ok(Math.abs(credit.sources.find((s) => s.billId === 'tiny-over').overpaid - 0.006) < 1e-9);
  assert.ok(!credit.sources.some((s) => s.billId === 'other' || s.billId === 'tiny'));
});

test('plan clears nothing for missing, zero, negative or NaN credit', () => {
  const bills = [sale('a', { payments: [pay(120)] })];
  assert.equal(planCreditApplication('Ravi Stores', bills, 0, 'new'), null);
  assert.equal(planCreditApplication('Ravi Stores', bills, -5, 'new'), null);
  assert.equal(planCreditApplication('Ravi Stores', bills, NaN, 'new'), null);
  assert.equal(planCreditApplication('Nobody', bills, 10, 'new'), null);
  assert.equal(planCreditApplication('Ravi Stores', [], 10, 'new'), null);
});

test('plan applies FIFO across bills, clamps to available and describes both entries', () => {
  const old = sale('old', {
    invoiceNumber: 'INV-1', invoiceDate: '2026-10-01', status: 'unpaid',
    payments: [{ amount: 130, mode: 'upi', id: 'p-old' }],
  });
  const recent = sale('recent', {
    invoiceNumber: 'INV-2', invoiceDate: '2026-11-01', status: 'paid',
    payments: [pay(150)],
  });
  const before = JSON.stringify([old, recent]);
  const plan = planCreditApplication(' Ravi Stores ', [old, recent], 60, 'new-bill');

  assert.equal(plan.amountApplied, 60);
  assert.deepEqual(plan.consumedFrom, [
    { billId: 'old', invoiceNumber: 'INV-1', amount: 30 },
    { billId: 'recent', invoiceNumber: 'INV-2', amount: 30 },
  ]);
  assert.equal(plan.sourcePatches.length, 2);
  assert.deepEqual(plan.sourcePatches.map((p) => p.billId), ['old', 'recent']);
  const oldPatch = plan.sourcePatches[0].updatedBill;
  const recentPatch = plan.sourcePatches[1].updatedBill;
  assert.equal(oldPatch.payments.length, 2);
  assert.equal(oldPatch.payments[0].id, 'p-old', 'existing payment entries kept');
  assert.equal(oldPatch.payments[1].amount, -30);
  assert.equal(oldPatch.payments[1].mode, 'credit-transferred-out');
  assert.equal(oldPatch.payments[1].creditTargetBillId, 'new-bill');
  assert.equal(oldPatch.payments[1].note, 'Transferred to new-bill');
  assert.equal(oldPatch.payments[1].date, localToday());
  assert.match(oldPatch.payments[1].id, /^credit_out_/);
  assert.ok(!Number.isNaN(Date.parse(oldPatch.payments[1].recordedAt)));
  assert.equal(oldPatch.paidAmount, 100);
  assert.equal(oldPatch.status, 'paid', 'stale source status is updated from its payments');
  assert.equal(recentPatch.payments[1].amount, -30);
  assert.equal(recentPatch.paidAmount, 120);
  assert.equal(recentPatch.status, 'paid');

  assert.equal(plan.targetEntry.amount, 60);
  assert.equal(plan.targetEntry.mode, 'credit-applied');
  assert.equal(plan.targetEntry.note, 'Applied from prior overpayments (INV-1, INV-2)');
  assert.deepEqual(plan.targetEntry.creditSourceBillIds, ['old', 'recent']);
  assert.equal(plan.targetEntry.date, localToday());
  assert.match(plan.targetEntry.id, /^credit_in_/);
  assert.ok(!Number.isNaN(Date.parse(plan.targetEntry.recordedAt)));

  assert.equal(JSON.stringify([old, recent]), before, 'input bills are not mutated');
  assert.equal(old.payments.length, 1);
  assert.equal(recent.payments.length, 1);

  const clamped = planCreditApplication('Ravi Stores', [old, recent], 999, 'new-bill');
  assert.equal(clamped.amountApplied, 80, 'asking for more than available applies only what exists');
  assert.equal(clamped.targetEntry.amount, 80);

  const one = planCreditApplication('Ravi Stores', [sale('one', { payments: [pay(120)] })], 20, 'new');
  assert.equal(one.targetEntry.note, 'Applied from prior overpayment (one)');
  assert.equal(one.sourcePatches[0].updatedBill.status, 'paid');
});

test('cancelled and non-sale sources keep their status after a transfer', () => {
  const cancelled = sale('c', { status: 'cancelled', payments: [pay(50)] });
  const quote = sale('q', { invoiceType: 'quotation', status: 'draft', payments: [pay(30)] });
  const plan = planCreditApplication('Ravi Stores', [cancelled, quote], 80, 'new');
  assert.equal(plan.amountApplied, 80);
  assert.equal(plan.sourcePatches[0].updatedBill.status, 'cancelled');
  assert.equal(plan.sourcePatches[1].updatedBill.status, 'draft');
  assert.equal(plan.sourcePatches[0].updatedBill.paidAmount, 0);
  assert.equal(plan.sourcePatches[1].updatedBill.paidAmount, 0);
});

test('applying part of a bill leaves the rest available for the next invoice', () => {
  const bill = sale('a', { payments: [pay(120)] });
  const plan = planCreditApplication('Ravi Stores', [bill], 10, 'new-1');
  assert.equal(plan.amountApplied, 10);
  const after = [plan.sourcePatches[0].updatedBill];
  const credit = getClientCredit('Ravi Stores', after);
  assert.equal(credit.available, 10);
  assert.equal(credit.sources[0].overpaid, 10);
  const next = planCreditApplication('Ravi Stores', after, 10, 'new-2');
  assert.equal(next.amountApplied, 10);
  assert.equal(getBillOverpayment(next.sourcePatches[0].updatedBill), 0);
});

test('a null payment entry is ignored like an empty one', () => {
  assert.equal(getBillOverpayment(sale('null-payment', { payments: [pay(120), null] })), 20);
});

test('wrong-shape payments and bills do not crash client credit', () => {
  assert.equal(getBillOverpayment(sale('payments-string', { payments: 'cash' })), -100);
  assert.equal(getBillOverpayment(sale('payments-object', { payments: {} })), -100);
  assert.equal(getBillOverpayment(sale('payments-null-list', { payments: null })), -100);
  assert.equal(getBillOverpayment(sale('payments-entries', { payments: [pay(120), null, 'cash', 5] })), 20);
  assert.deepEqual(getClientCredit('Ravi Stores', [null, 'x', sale('a', { payments: [pay(150)] })]).available, 50);
  const plan = planCreditApplication('Ravi Stores', [
    sale('overpaid', { payments: [pay(150), null, 'cash'] }),
  ], 20, 'new-bill');
  assert.equal(plan.amountApplied, 20);
  assert.equal(plan.sourcePatches[0].updatedBill.payments.length, 2, 'bad entries are not carried into the patch');
});
