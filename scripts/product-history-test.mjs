import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productHistory } from '../src/utils/productHistory.js';

const pen = { id: 'p1', name: 'Pen', unit: 'Nos' };

const bill = (over = {}) => ({
  id: 'b1', invoiceNumber: 'INV-1', invoiceDate: '2026-11-05', invoiceType: 'tax-invoice', status: 'unpaid',
  data: {
    profile: { businessName: 'Codegravy Infotech' },
    client: { name: 'Ravi Stores' },
    items: [{ name: 'Pen', productId: 'p1', quantity: 2, rate: 100, unit: 'Nos', discount: 10, taxPercent: 18 }],
  },
  ...over,
});

test('tax invoice rows match by productId, use gross qty x rate, newest first, with totals', () => {
  const { showBusiness, sales, purchases } = productHistory(pen, {
    bills: [
      bill(),
      bill({ id: 'b2', invoiceNumber: 'INV-2', invoiceDate: '2026-11-10',
        data: { profile: { businessName: 'Codegravy Infotech' }, client: { name: 'Mohan Traders' },
          items: [{ name: 'Pen', productId: 'p1', quantity: 3, rate: 100, unit: 'Nos' }] } }),
    ],
  });
  assert.equal(showBusiness, false);
  assert.equal(purchases.rows.length, 0);
  assert.equal(sales.rows.length, 2);
  assert.deepEqual(sales.rows.map((r) => r.billNo), ['INV-2', 'INV-1']);
  assert.deepEqual(sales.rows[1], {
    key: 'sale:b1:0', date: '2026-11-05', party: 'Ravi Stores', billNo: 'INV-1', voucherNo: '', sublabel: '',
    business: 'Codegravy Infotech', currency: 'INR', quantity: 2, unit: 'Nos', rate: 100, amount: 200, baseQuantity: 2,
  });
  assert.equal(sales.rows[0].party, 'Mohan Traders');
  assert.deepEqual(sales.totals, [{ currency: 'INR', quantity: 5, amount: 500 }]);
});

test('credit notes are negative rows and non-sales or cancelled bills are left out', () => {
  const { sales } = productHistory(pen, {
    bills: [
      bill({ id: 'bos', invoiceNumber: 'BOS-1', invoiceDate: '2026-11-01', invoiceType: 'bill-of-supply',
        data: { profile: { businessName: 'Codegravy Infotech' }, client: { name: 'Ravi Stores' },
          items: [{ name: 'Pen', productId: 'p1', quantity: 1, rate: 100 }] } }),
      bill({ id: 'comp', invoiceNumber: 'COMP-1', invoiceDate: '2026-11-02', invoiceType: 'composition',
        data: { profile: { businessName: 'Codegravy Infotech' }, client: { name: 'Ravi Stores' },
          items: [{ name: 'Pen', productId: 'p1', quantity: 2, rate: 50 }] } }),
      bill({ id: 'cn1', invoiceNumber: 'CN-1', invoiceDate: '2026-11-12', invoiceType: 'credit-note',
        data: { profile: { businessName: 'Codegravy Infotech' }, client: { name: 'Ravi Stores' },
          items: [{ name: 'Pen', productId: 'p1', quantity: 1, rate: 100 }] } }),
      bill({ id: 'cnc', invoiceNumber: 'CN-2', invoiceDate: '2026-11-13', invoiceType: 'credit-note', status: 'cancelled' }),
      bill({ id: 'can', invoiceNumber: 'INV-9', invoiceDate: '2026-11-14', status: 'cancelled' }),
      bill({ id: 'q', invoiceNumber: 'Q-1', invoiceDate: '2026-11-15', invoiceType: 'quotation' }),
      bill({ id: 'p', invoiceNumber: 'PF-1', invoiceDate: '2026-11-15', invoiceType: 'proforma' }),
      bill({ id: 'dc', invoiceNumber: 'DC-1', invoiceDate: '2026-11-15', invoiceType: 'delivery-challan' }),
      bill({ id: 'so', invoiceNumber: 'SO-1', invoiceDate: '2026-11-15', invoiceType: 'sales-order' }),
    ],
  });
  assert.deepEqual(sales.rows.map((r) => r.billNo), ['CN-1', 'COMP-1', 'BOS-1']);
  assert.equal(sales.rows[0].quantity, -1);
  assert.equal(sales.rows[0].amount, -100);
  assert.equal(sales.rows[0].baseQuantity, -1);
  assert.equal(sales.rows[0].sublabel, 'Credit note');
  assert.equal(sales.rows[0].key, 'sale:cn1:0');
  assert.equal(sales.rows[1].sublabel, '');
  assert.equal(sales.rows[2].sublabel, '');
  assert.deepEqual(sales.totals, [{ currency: 'INR', quantity: 2, amount: 100 }]);
});

test('purchase bills use supplier invoice and voucher numbers, ownerName and INR', () => {
  const { showBusiness, purchases } = productHistory(pen, {
    purchases: [
      { id: 'pu1', invoiceNumber: 'SUP-5', voucherNumber: 'PUR/26-27/0001', date: '2026-11-08', supplierName: 'Paper Hub',
        ownerName: 'Codegravy Infotech',
        items: [{ name: 'Pen', productId: 'p1', quantity: 10, rate: 60 }, { name: 'Pencil', productId: 'p2', quantity: 5, rate: 10 }] },
    ],
  });
  assert.equal(showBusiness, false);
  assert.equal(purchases.rows.length, 1);
  assert.deepEqual(purchases.rows[0], {
    key: 'purchase:pu1:0', date: '2026-11-08', party: 'Paper Hub', billNo: 'SUP-5', voucherNo: 'PUR/26-27/0001',
    sublabel: '', business: 'Codegravy Infotech', currency: 'INR', quantity: 10, unit: 'Nos', rate: 60, amount: 600, baseQuantity: 10,
  });
  assert.deepEqual(purchases.totals, [{ currency: 'INR', quantity: 10, amount: 600 }]);
});

test('debit notes are negative purchase rows with bill number, return sublabel and DN number', () => {
  const { purchases } = productHistory(pen, {
    purchases: [
      { id: 'pu1', invoiceNumber: 'SUP-5', voucherNumber: 'PUR/26-27/0001', date: '2026-11-08', supplierName: 'Paper Hub',
        ownerName: 'Codegravy Infotech', items: [{ name: 'Pen', productId: 'p1', quantity: 10, rate: 60 }] },
    ],
    debitNotes: [
      { id: 'dn1', dnNumber: 'DN/26-27/0001', billNumber: 'SUP-5', date: '2026-11-09', supplierName: 'Paper Hub',
        ownerName: 'Codegravy Infotech', items: [{ name: 'Pen', productId: 'p1', quantity: 2, rate: 60 }] },
      { id: 'dn2', dnNumber: 'DN/26-27/0002', billNumber: 'SUP-5', date: '2026-11-10', supplierName: 'Paper Hub',
        ownerName: 'Codegravy Infotech', cancelled: true, items: [{ name: 'Pen', productId: 'p1', quantity: 1, rate: 60 }] },
    ],
  });
  assert.deepEqual(purchases.rows.map((r) => r.key), ['debit:dn1:0', 'purchase:pu1:0']);
  assert.deepEqual(purchases.rows[0], {
    key: 'debit:dn1:0', date: '2026-11-09', party: 'Paper Hub', billNo: 'SUP-5', voucherNo: 'DN/26-27/0001',
    sublabel: 'Purchase return', business: 'Codegravy Infotech', currency: 'INR', quantity: -2, unit: 'Nos', rate: 60, amount: -120, baseQuantity: -2,
  });
  assert.deepEqual(purchases.totals, [{ currency: 'INR', quantity: 8, amount: 480 }]);
});

test('lines without productId match by normalised name; another productId never matches by name', () => {
  const { sales } = productHistory(pen, {
    bills: [
      bill({ id: 'old', invoiceNumber: 'INV-OLD', invoiceDate: '2026-10-01',
        data: { profile: { businessName: 'Codegravy Infotech' }, client: { name: 'Ravi Stores' },
          items: [{ name: '  pen ', quantity: 4, rate: 25 }, { name: 'Pen', productId: 'p2', quantity: 9, rate: 100 }, { name: '', quantity: 1, rate: 1 }] } }),
    ],
  });
  assert.deepEqual(sales.rows.map((r) => r.billNo), ['INV-OLD']);
  assert.equal(sales.rows[0].quantity, 4);
  assert.equal(sales.rows[0].amount, 100);
  assert.equal(sales.rows[0].unit, 'Nos');
  assert.deepEqual(sales.totals, [{ currency: 'INR', quantity: 4, amount: 100 }]);
});

test('a kit sale shows only under the kit product, not its items', () => {
  const kit = { id: 'kit1', name: 'School Kit', unit: 'Nos' };
  const kitBill = bill({ id: 'kb', invoiceNumber: 'INV-K', invoiceDate: '2026-11-06',
    data: { profile: { businessName: 'Codegravy Infotech' }, client: { name: 'Ravi Stores' },
      items: [{ name: 'School Kit', productId: 'kit1', quantity: 1, rate: 500, unit: 'Nos', kitItems: [{ productId: 'p1', qty: 10 }] }] } });
  assert.equal(productHistory(pen, { bills: [kitBill] }).sales.rows.length, 0);
  const kitRows = productHistory(kit, { bills: [kitBill] }).sales.rows;
  assert.equal(kitRows.length, 1);
  assert.equal(kitRows[0].amount, 500);
});

test('a line in a second unit keeps its saved qty and unit while totals count the base unit', () => {
  const { sales } = productHistory({ id: 'p1', name: 'Pen', unit: 'Pcs' }, {
    bills: [
      bill({ id: 'box', invoiceNumber: 'INV-BOX', invoiceDate: '2026-11-05',
        data: { profile: { businessName: 'Codegravy Infotech' }, client: { name: 'Ravi Stores' },
          items: [{ name: 'Pen', productId: 'p1', quantity: 2, rate: 1200, unit: 'Box', unitFactor: 12, baseUnit: 'Pcs' }] } }),
      bill({ id: 'pc', invoiceNumber: 'INV-PC', invoiceDate: '2026-11-04',
        data: { profile: { businessName: 'Codegravy Infotech' }, client: { name: 'Ravi Stores' },
          items: [{ name: 'Pen', productId: 'p1', quantity: 1, rate: 100, unit: 'Pcs' }] } }),
    ],
  });
  assert.equal(sales.rows[0].quantity, 2);
  assert.equal(sales.rows[0].unit, 'Box');
  assert.equal(sales.rows[0].baseQuantity, 24);
  assert.equal(sales.rows[1].baseQuantity, 1);
  assert.deepEqual(sales.totals, [{ currency: 'INR', quantity: 25, amount: 2500 }]);
});

test('rows keep their bill currency and each currency gets its own total, purchases in INR', () => {
  const line = (quantity, rate) => ({ name: 'Pen', productId: 'p1', quantity, rate, unit: 'Nos' });
  const data = (items, extra = {}) => ({ profile: { businessName: 'Codegravy Infotech' }, client: { name: 'Ravi Stores' }, items, ...extra });
  const { sales, purchases } = productHistory(pen, {
    bills: [
      bill({ id: 'usd1', invoiceNumber: 'INV-U1', invoiceDate: '2026-11-10', currency: 'USD', data: data([line(1, 150)]) }),
      bill({ id: 'inr1', invoiceNumber: 'INV-I1', invoiceDate: '2026-11-09', data: data([line(1, 100)]) }),
      bill({ id: 'usd2', invoiceNumber: 'INV-U2', invoiceDate: '2026-11-08', data: data([line(1, 50)], { invoiceOptions: { currency: 'USD' } }) }),
    ],
    purchases: [
      { id: 'pu1', invoiceNumber: 'SUP-5', date: '2026-11-08', supplierName: 'Paper Hub', ownerName: 'Codegravy Infotech',
        currency: 'USD', items: [line(10, 60)] },
    ],
  });
  assert.deepEqual(sales.rows.map((r) => r.currency), ['USD', 'INR', 'USD']);
  assert.deepEqual(sales.totals, [{ currency: 'USD', quantity: 2, amount: 200 }, { currency: 'INR', quantity: 1, amount: 100 }]);
  assert.equal(purchases.rows[0].currency, 'INR');
  assert.deepEqual(purchases.totals, [{ currency: 'INR', quantity: 10, amount: 600 }]);
});

test('showBusiness is true only when rows carry more than one business label; labels trim and fall back to Unassigned', () => {
  const none = productHistory(pen, {});
  assert.equal(none.showBusiness, false);
  assert.deepEqual(none.sales, { rows: [], totals: [] });
  assert.deepEqual(none.purchases, { rows: [], totals: [] });

  const one = productHistory(pen, {
    bills: [bill({ data: { profile: { businessName: '  Codegravy Infotech  ' }, client: {}, items: [{ name: 'Pen', productId: 'p1', quantity: 1, rate: 10 }] } })],
    purchases: [{ id: 'pu1', invoiceNumber: 'SUP-1', date: '2026-11-08', supplierName: 'Paper Hub', ownerName: 'Codegravy Infotech', items: [{ name: 'Pen', productId: 'p1', quantity: 1, rate: 10 }] }],
  });
  assert.equal(one.showBusiness, false);
  assert.equal(one.sales.rows[0].business, 'Codegravy Infotech');

  const two = productHistory(pen, {
    bills: [bill({ clientName: 'Legacy Client', data: { profile: {}, client: {}, items: [{ name: 'Pen', productId: 'p1', quantity: 1, rate: 10 }] } })],
    purchases: [{ id: 'pu1', invoiceNumber: 'SUP-1', date: '2026-11-08', supplierName: 'Paper Hub', ownerName: 'Codegravy Infotech', items: [{ name: 'Pen', productId: 'p1', quantity: 1, rate: 10 }] }],
  });
  assert.equal(two.showBusiness, true);
  assert.equal(two.sales.rows[0].business, 'Unassigned');
  assert.equal(two.sales.rows[0].party, 'Legacy Client');
  assert.equal(two.purchases.rows[0].business, 'Codegravy Infotech');

  const blank = productHistory(pen, {
    purchases: [{ id: 'pu1', invoiceNumber: 'SUP-1', date: '2026-11-08', supplierName: 'Paper Hub', ownerName: '   ', items: [{ name: 'Pen', productId: 'p1', quantity: 1, rate: 10 }] }],
  });
  assert.equal(blank.showBusiness, false);
  assert.equal(blank.purchases.rows[0].business, 'Unassigned');
});

test('same-date rows sort by bill number numerically, newest number first', () => {
  const mk = (id, invoiceNumber) => bill({ id, invoiceNumber, invoiceDate: '2026-11-05',
    data: { profile: { businessName: 'Codegravy Infotech' }, client: { name: 'Ravi Stores' }, items: [{ name: 'Pen', productId: 'p1', quantity: 1, rate: 10 }] } });
  const { sales } = productHistory(pen, { bills: [mk('a', 'INV-2'), mk('b', 'INV-10')] });
  assert.deepEqual(sales.rows.map((r) => r.billNo), ['INV-10', 'INV-2']);
});
