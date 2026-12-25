// Saved dispatch state for sales Tax Invoices, Bills of Supply and
// Composition bills. Pure and Node-safe: shared by the Dashboard, the
// client account list, the invoice editor and the unit tests.
import { SALES_INVOICE_TYPES } from '../utils.js';

export const DISPATCH_STATUSES = ['not-dispatched', 'ready', 'dispatched'];

export const DISPATCH_STATUS_LABEL = {
  'not-dispatched': 'Not dispatched',
  ready: 'Ready to dispatch',
  dispatched: 'Dispatched',
};

// Same translucent status style as PAYMENT_STATUS_COLORS, so the pills read
// in both light and dark themes.
export const DISPATCH_STATUS_COLORS = {
  'not-dispatched': { bg: 'rgba(100, 116, 139, 0.16)', color: '#64748b' },
  ready: { bg: 'rgba(245, 158, 11, 0.14)', color: '#f59e0b' },
  dispatched: { bg: 'rgba(5, 150, 105, 0.14)', color: '#059669' },
};

export const isDispatchDoc = (bill) => SALES_INVOICE_TYPES.includes(bill?.invoiceType || 'tax-invoice');

export const dispatchStatusOf = (bill) => {
  if (!isDispatchDoc(bill)) return '';
  return DISPATCH_STATUSES.includes(bill?.dispatchStatus) ? bill.dispatchStatus : 'not-dispatched';
};

export const withDispatchStatus = (bill, status) => (
  isDispatchDoc(bill) && DISPATCH_STATUSES.includes(status)
    ? { ...bill, dispatchStatus: status }
    : bill
);
