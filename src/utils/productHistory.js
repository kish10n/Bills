// Pure and Node-safe: scripts/product-history-test.mjs imports it directly.
import { salesSign, baseQty, roundQty, listOf } from '../utils.js';
import { isActiveDebitNote } from './debitNotes.js';
import { productKey } from './purchaseStock.js';
import { billCurrency } from './fx.js';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const businessName = (raw) => String(raw ?? '').trim() || 'Unassigned';

const matches = (product, line) => {
  if (line?.productId) return line.productId === product.id;
  const key = productKey(product.name);
  return !!key && productKey(line?.name) === key;
};

const byNewest = (a, b) => String(b.date || '').localeCompare(String(a.date || ''))
  || String(b.billNo || '').localeCompare(String(a.billNo || ''), undefined, { numeric: true })
  || String(a.key).localeCompare(String(b.key));

function rowsFor(sign, { keyPrefix, billId, id, date, party, billNo, voucherNo, sublabel, business, currency, items, product }) {
  const rows = [];
  listOf(items).forEach((line, index) => {
    if (!matches(product, line)) return;
    const quantity = Number(line.quantity) || 0;
    const rate = Number(line.rate) || 0;
    rows.push({
      key: `${keyPrefix}:${id}:${index}`, billId: billId || '', date: date || '', party: party || '', billNo: billNo || '', voucherNo: voucherNo || '',
      sublabel: sublabel || '', business, currency, quantity: sign * quantity, unit: line.unit || product.unit || 'Nos',
      rate, amount: r2(sign * quantity * rate), baseQuantity: sign * baseQty(line),
    });
  });
  return rows;
}

const sumAmount = (rows) => r2(rows.reduce((s, r) => s + r.amount, 0));
const sumBase = (rows) => roundQty(rows.reduce((s, r) => s + r.baseQuantity, 0), 3);

function totalsFor(rows) {
  const totals = [];
  for (const r of rows) {
    const hit = totals.find((t) => t.currency === r.currency);
    if (hit) hit.rows.push(r); else totals.push({ currency: r.currency, rows: [r] });
  }
  return totals.map((t) => ({ currency: t.currency, quantity: sumBase(t.rows), amount: sumAmount(t.rows) }));
}

export function productHistory(product, { bills = [], purchases = [], debitNotes = [] } = {}) {
  const sales = [];
  for (const bill of listOf(bills)) {
    const sign = salesSign(bill);
    if (!sign) continue;
    const d = bill.data || {};
    sales.push(...rowsFor(sign, {
      keyPrefix: 'sale', billId: bill.id, id: bill.id, date: bill.invoiceDate,
      party: d.client?.name || bill.clientName, billNo: bill.invoiceNumber, voucherNo: '',
      sublabel: sign < 0 ? 'Credit note' : '', business: businessName(d.profile?.businessName),
      currency: billCurrency(bill), items: d.items, product,
    }));
  }
  sales.sort(byNewest);

  const buys = [];
  for (const p of listOf(purchases)) {
    buys.push(...rowsFor(1, {
      keyPrefix: 'purchase', id: p.id, date: p.date, party: p.supplierName,
      billNo: p.invoiceNumber, voucherNo: p.voucherNumber, sublabel: '', business: businessName(p.ownerName),
      currency: 'INR', items: p.items, product,
    }));
  }
  for (const dn of listOf(debitNotes)) {
    if (!isActiveDebitNote(dn)) continue;
    buys.push(...rowsFor(-1, {
      keyPrefix: 'debit', id: dn.id || dn.dnNumber || '', date: dn.date, party: dn.supplierName,
      billNo: dn.billNumber, voucherNo: dn.dnNumber, sublabel: 'Purchase return', business: businessName(dn.ownerName),
      currency: 'INR', items: dn.items, product,
    }));
  }
  buys.sort(byNewest);

  const labels = new Set([...sales, ...buys].map((r) => r.business));
  return {
    showBusiness: labels.size > 1,
    sales: { rows: sales, totals: totalsFor(sales) },
    purchases: { rows: buys, totals: totalsFor(buys) },
  };
}
