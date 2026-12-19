# Per-Product Sales and Purchase History — Design Spec

**Status:** Approved, in implementation
**Target:** after v2.1.0
**Author:** Codegravy Infotech
**Date:** 2026-12-19

## Problem

The Products list has no way to see where a product was sold or bought. Checking an item's rate, quantity and party means searching the invoice and purchase lists, and adding them up by hand. Products and stock are shared across businesses, and credit notes and purchase returns reverse part of the movement, so manual totals are easy to get wrong.

## Goals

1. Clicking a product row anywhere except the selection checkbox cell, the Batches link and the action buttons expands a read-only history panel directly below that row, like a client card opening in place with its history. It shows two tables, Sales and Purchases, newest first, with the date, party, bill number, quantity with unit, rate and amount; only one product row is expanded at a time.
2. The Sales table includes non-cancelled Tax Invoice, Bill of Supply and Composition bills plus credit notes as negative rows. The Purchases table includes all purchase bills plus non-cancelled debit notes (purchase returns) as negative rows. Quotations, proformas, delivery challans, sales orders, purchase orders and cancelled records are excluded.
3. The history covers bills from all businesses because the product list is shared. A Business column appears in both tables only when the shown rows carry more than one distinct business label. Each table ends with one total row per currency present, with quantity in the product's base unit and total amount.
4. The history calculation is a pure helper with unit tests, and the Products help page has a Sales and purchase history section.

## Non-goals

- Server endpoints, stored record shapes, migrations, or changing existing invoices, purchases, debit notes, products or stock.
- Editing, deleting, opening or linking bills from the history; date filters, search, sorting controls, export/print buttons or clickable history rows.
- A modal popup or separate page, or an extra toggle inside the expanded row; expanding a row shows both tables directly under it.
- Expanding kit lines into their component products, or adding any other document type.
- Adding dependencies, changing existing Products columns, actions or exports, refreshing `tests/design-baseline/*.png`, or touching the uncommitted stock-channel work in the working tree.

## Entry and expanded row

This follows the client account pattern in `src/components/ClientsView.jsx`, where clicking a client card expands that client's account and payment history in place. In `src/components/InventoryView.jsx`, clicking a product row anywhere except the selection checkbox cell, the Batches link and the action buttons toggles an expanded row directly below that product row; the product name is a `<button type="button" className="link-btn">` with a chevron and `aria-expanded`, and the Edit pencil keeps calling `openEdit(product)`. The selection checkbox cell, the Batches button and the `.table-actions` cell stop click propagation so they keep their current actions. Only one product row is expanded at a time: clicking another row closes the first and opens the second, and clicking the open row again closes it.

The expanded row is a second `<tr>` with one `<td colSpan={8}>` holding `ProductHistoryPanel`, covering the checkbox, Name, HSN/SAC, Rate, GST %, Unit, Stock and Actions columns. It shows the product name heading with a `HelpButton` pointing at `products#product-history`, then the Sales and Purchases tables immediately; there is no extra toggle, modal or overlay. While data loads it shows `Loading history…`. If any of the three fetches fails, it shows `Could not load this product's history.` and raises the toast `Failed to load product history`. Each table has an empty state: `No sales yet.` or `No purchases yet.`. The panel only displays data; it writes nothing.

## Rows, matching and returns

`src/utils/productHistory.js` exports `productHistory(product, { bills = [], purchases = [], debitNotes = [] } = {})`, returning `{ showBusiness, sales: { rows, totals }, purchases: { rows, totals } }`. It is pure and Node-safe, using `salesSign`, `baseQty`, `roundQty`, `productKey`, `billCurrency` and `isActiveDebitNote` from the existing helpers.

Sales rows come from bills where `salesSign(bill) !== 0`, with sign `salesSign(bill)` (+1 sales types, -1 credit notes): Sales types are Tax Invoice, Bill of Supply and Composition bills; cancelled bills, quotations, proformas, delivery challans and sales orders have sign 0 and do not appear. Purchase rows come from every purchase bill with sign +1, and from every debit note where `isActiveDebitNote(dn)` with sign -1. Purchase orders and cancelled debit notes are not included.

A line matches the product when its `productId` equals `product.id`, or when the line has no `productId` and `productKey(line.name)` equals `productKey(product.name)`. A line whose `productId` belongs to another product is never matched by name. Kit lines stay on the kit product; component products do not list the kit's sales.

Each row has: `key` (`sale:<record id>:<line index>`, `purchase:<record id>:<line index>`, `debit:<record id or dnNumber>:<line index>`), `date` (saved date string), `party`, `billNo`, `voucherNo`, `sublabel`, `business`, `currency`, `quantity`, `unit`, `rate`, `amount`, `baseQuantity`. Sales `party` is `data.client.name || clientName`; purchase and debit-note `party` is `supplierName`. Sales `billNo` is `invoiceNumber`, with sublabel `Credit note` for credit notes. Purchase `billNo` is `invoiceNumber` and `voucherNo` is `voucherNumber`; debit-note `billNo` is `billNumber`, `voucherNo` is `dnNumber`, with sublabel `Purchase return`. Business reads the raw `data.profile.businessName` or `ownerName`, trimmed, else `Unassigned`. Sales and credit notes use `billCurrency(bill)`; purchase bills and debit notes use `INR`.

Rows sort newest first by `date` string, then `billNo` with numeric comparison, then `key`. The displayed Date uses `parseLocalDate(date).toLocaleDateString('en-IN')`, or `-` when empty. In the Bill no. cell the main `billNo` renders in an `invoice-badge` span, and a muted line below shows `sublabel · voucherNo` when both exist, whichever exists alone, or nothing.

## Columns, currencies and totals

Both tables use the columns Date, Party, Business (only when `showBusiness` is true), Bill no., Qty, Rate and Amount; Qty, Rate and Amount are right-aligned and not wrapped. `showBusiness` is true when the distinct `business` labels across the sales and purchases rows number more than one.

Qty is the signed saved `line.quantity` shown with `line.unit || product.unit || 'Nos'`; returns have negative quantities. Rate is the saved `line.rate`. Amount is signed `quantity × rate` rounded to paise, before discounts and GST; credit notes and debit notes have negative amounts, and tax-inclusive bills keep the saved rate as entered. Rows display currency with `formatCurrency(amount, currency)`.

After the rows, each table has one bold total row per currency present, in first-appearance order from the sorted rows. A total row shows `Total` in the Date cell, the currency's signed quantity summed with `baseQty` and rounded to 3 places in the product's base unit (`product.unit || 'Nos'`) in the Qty cell, and the currency's signed amount sum in the Amount cell; Party, Business and Bill no. cells are empty and Rate is blank. A table with no rows shows its empty state and no total row.

## Data loading and storage

`src/components/ProductHistoryPanel.jsx` loads `getAllBills()`, `getAllPurchases()` and `getAllDebitNotes()` in one `Promise.all` when the row expands and the panel mounts, then calls `productHistory(product, { bills, purchases, debitNotes })`. Nothing is stored or posted; there are no server, API or storage changes. Unit tests live in `scripts/product-history-test.mjs` using `node:test`, and that file is added to the `node --test` group in `package.json` `test:unit`.

## Verification

- `node --test scripts/product-history-test.mjs` exits 0.
- `npm run lint` exits 0.
- `npm run build` exits 0.
- `node tests/design-check.mjs --rules` exits 0.
- `node docs-site/build.mjs` exits 0 and `npm run help:index` keeps `src/utils/helpIndex.json` equal to the generated index (`node scripts/howto-test.mjs` exits 0).
- `npm run test:unit` exits 0.

## Rollback

Remove `src/components/ProductHistoryPanel.jsx`, `src/utils/productHistory.js`, `scripts/product-history-test.mjs`, the expanded-row wiring and name button in `src/components/InventoryView.jsx`, the new help section and its `src/utils/helpIndex.json` refresh, and the `test:unit` script entry. Saved bill, purchase, debit-note and product records are untouched.
