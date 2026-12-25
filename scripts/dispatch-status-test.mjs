import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DISPATCH_STATUSES, DISPATCH_STATUS_LABEL, DISPATCH_STATUS_COLORS, isDispatchDoc, dispatchStatusOf, withDispatchStatus,
} from '../src/utils/dispatchStatus.js';

test('dispatch states have ordered values, labels and colours', () => {
  assert.deepEqual(DISPATCH_STATUSES, ['not-dispatched', 'ready', 'dispatched']);
  assert.deepEqual(DISPATCH_STATUS_LABEL, {
    'not-dispatched': 'Not dispatched', ready: 'Ready to dispatch', dispatched: 'Dispatched',
  });
  assert.deepEqual(Object.keys(DISPATCH_STATUS_COLORS), DISPATCH_STATUSES);
  assert.deepEqual(DISPATCH_STATUS_COLORS['not-dispatched'], { bg: 'rgba(100, 116, 139, 0.16)', color: '#64748b' });
  assert.deepEqual(DISPATCH_STATUS_COLORS.ready, { bg: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' });
  assert.deepEqual(DISPATCH_STATUS_COLORS.dispatched, { bg: 'rgba(5, 150, 105, 0.14)', color: '#059669' });
});

test('only Tax Invoice, Bill of Supply and Composition bills carry a dispatch status', () => {
  assert.equal(isDispatchDoc({ invoiceType: 'tax-invoice' }), true);
  assert.equal(isDispatchDoc({ invoiceType: 'bill-of-supply' }), true);
  assert.equal(isDispatchDoc({ invoiceType: 'composition' }), true);
  assert.equal(isDispatchDoc({}), true);
  for (const invoiceType of ['quotation', 'proforma', 'delivery-challan', 'credit-note', 'sales-order']) {
    assert.equal(isDispatchDoc({ invoiceType }), false, invoiceType);
    assert.equal(dispatchStatusOf({ invoiceType, dispatchStatus: 'ready' }), '', invoiceType);
  }
});

test('missing, old or unknown dispatch values read as Not dispatched and valid ones pass through', () => {
  assert.equal(dispatchStatusOf({ invoiceType: 'tax-invoice' }), 'not-dispatched');
  assert.equal(dispatchStatusOf({ invoiceType: 'bill-of-supply', dispatchStatus: 'shipped' }), 'not-dispatched');
  assert.equal(dispatchStatusOf({ invoiceType: 'composition', dispatchStatus: 'ready' }), 'ready');
  assert.equal(dispatchStatusOf({ invoiceType: 'tax-invoice', dispatchStatus: 'dispatched' }), 'dispatched');
  assert.equal(dispatchStatusOf({ invoiceType: 'tax-invoice', status: 'cancelled', dispatchStatus: 'ready' }), 'ready');
});

test('withDispatchStatus sets a valid state on an in-scope bill and leaves other bills alone', () => {
  const bill = { id: 'INV/26-27/0001', invoiceType: 'bill-of-supply', status: 'unpaid', totalAmount: 1180 };
  const next = withDispatchStatus(bill, 'ready');
  assert.notEqual(next, bill);
  assert.equal(next.dispatchStatus, 'ready');
  assert.equal(bill.dispatchStatus, undefined);
  assert.deepEqual({ ...next, dispatchStatus: undefined }, { ...bill, dispatchStatus: undefined });
  assert.equal(withDispatchStatus({ invoiceType: 'tax-invoice' }, 'dispatched').dispatchStatus, 'dispatched');
  assert.equal(withDispatchStatus(bill, 'shipped'), bill);
  const quotation = { invoiceType: 'quotation' };
  assert.equal(withDispatchStatus(quotation, 'ready'), quotation);
  assert.equal(quotation.dispatchStatus, undefined);
});

