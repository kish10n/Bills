// Shared invoice stock guard: the four stock-taking document types, line
// linking and stock shortfall checks. Pure and Node-safe, imported by the
// invoice editor and server.js. See docs/superpowers/specs/2026-12-17-invoice-stock-guard-design.md.
import { stockDelta, isServiceProduct, stockOnHand, roundQty } from '../utils.js';
import { kitLineFields } from './manufacturing.js';
import { productLineImage } from './productImages.js';

export const STOCK_TAKING_TYPES = ['tax-invoice', 'bill-of-supply', 'composition', 'delivery-challan'];

export const isStockShortError = (err) => err?.status === 422 && err?.body?.code === 'stock-short';

export const shortfallMessage = (s) => `${s.name}: need ${s.needed}, only ${s.available} left in stock.`;

// Products where a negative change leaves the new stock below zero. Missing
// products, services and kits (stocked through their items) are skipped, and
// a blank stock box counts as zero.
export function shortfallsForChanges({ products, changes }) {
  const out = [];
  for (const [id, raw] of Object.entries(changes || {})) {
    const change = roundQty(raw);
    if (!(change < 0)) continue;
    const product = (products || []).find((p) => p.id === id);
    if (!product || isServiceProduct(product) || product.kit) continue;
    const before = stockOnHand(product);
    const after = roundQty(before + change);
    if (after >= 0) continue;
    out.push({ id, name: product.name || id, needed: roundQty(-change), available: before, before, after, change });
  }
  return out;
}

// The stock problems between what a bill has already done (appliedBefore)
// and what it should do now (appliedAfter), e.g. an edit's net delta.
export function stockProblems({ products, appliedBefore, appliedAfter }) {
  return shortfallsForChanges({ products, changes: stockDelta(appliedBefore, appliedAfter) });
}

const normName = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
const normUnit = (s) => String(s || '').trim().toLowerCase();
const altFactorOf = (p) => {
  const f = Number(p?.altFactor);
  return String(p?.altUnit ?? '').trim() && Number.isFinite(f) && f > 0 && f !== 1 ? f : 0;
};

// Links new unlinked non-charge rows to one saved product by exact name and
// reports rows that cannot be linked. Charge lines, already-linked rows and
// stored legacy line ids are left as they are; inputs are not mutated.
export function resolveInvoiceLines({ items, products, legacyIds }) {
  const legacy = legacyIds instanceof Set ? legacyIds : new Set(legacyIds || []);
  const byName = new Map();
  for (const p of products || []) {
    const key = normName(p?.name);
    if (!key) continue;
    const list = byName.get(key) || [];
    list.push(p);
    byName.set(key, list);
  }
  const resolved = [];
  const problems = [];
  for (const item of items || []) {
    const name = String(item?.name || '').trim();
    if (!item || item.isCharge || !name || item.productId || legacy.has(item.id)) {
      resolved.push(item);
      continue;
    }
    const matches = byName.get(normName(item.name)) || [];
    if (matches.length === 0) {
      problems.push({
        itemId: item.id, name, reason: 'missing',
        message: `"${name}" is not in Products. Save it to Products or pick a product; this document cannot be saved until then.`,
      });
      resolved.push(item);
      continue;
    }
    if (matches.length > 1) {
      problems.push({
        itemId: item.id, name, reason: 'ambiguous',
        message: `Several saved products are named "${name}". Pick the product from the list to save this document.`,
      });
      resolved.push(item);
      continue;
    }
    const product = matches[0];
    const factor = altFactorOf(product);
    const kitItems = kitLineFields(product);
    if (!isServiceProduct(product)) {
      const baseUnit = normUnit(product.unit || 'Nos');
      const altUnit = factor ? normUnit(product.altUnit) : '';
      const unit = normUnit(item.unit);
      if (unit !== baseUnit && unit !== altUnit) {
        const sold = altUnit ? `${product.unit || 'Nos'} or ${product.altUnit}` : (product.unit || 'Nos');
        problems.push({
          itemId: item.id, name, reason: 'unit',
          message: `${product.name || name} is sold in ${sold}, not ${item.unit || 'that unit'}. Pick the product from the list to save this document.`,
        });
        resolved.push(item);
        continue;
      }
      if (unit === altUnit) {
        resolved.push({ ...item, productId: product.id, image: productLineImage(product), ...kitItems, unitFactor: factor, baseUnit: product.unit || 'Nos' });
        continue;
      }
    }
    resolved.push({ ...item, productId: product.id, image: productLineImage(product), ...kitItems });
  }
  return { items: resolved, problems };
}
