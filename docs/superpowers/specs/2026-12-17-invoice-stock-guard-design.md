# Invoice Stock Guard — Design Spec

**Status:** Approved, in implementation
**Target:** after v2.1.0
**Author:** Codegravy Infotech
**Date:** 2026-12-17

## Problem

Today a stock-taking document saves no matter what stock is left. That covers Tax Invoice, Bill of Supply, Composition bill and Delivery Challan. The stock hint under the quantity turns red, but it is only a warning, and selling more than is on the shelf takes the product below zero. A row whose name was typed instead of picked is not linked to any product, so the invoice takes nothing out of stock and the shortfall goes unnoticed. Stock is also changed by the browser after the bill is saved, in a second request, so two saves can race for the last unit and a failed stock update leaves the bill saved with stock unchanged.

The user cannot tell from the save that a document over-sells, the Products screen does not explain that a blank stock box counts as zero when selling, and clicking **Save it to Products** on a row leaves that row unlinked so its stock is still not counted.

## Goals

1. A stock-taking document is refused before anything is saved or numbered when a good would go below zero, or when a non-charge row is not linked to a saved product or service. The user sees the reason under the row and one warning toast.
2. The server owns stock for bill saves: `POST /api/bills` checks the net stock delta, refuses a shortfall with HTTP 422 `code: 'stock-short'`, and writes the product files plus the bill in one request with rollback. A batch route `POST /api/bills/batch` does the same for multi-bill flows.
3. Typing a name that matches exactly one saved product links the row on save; clicking **Save it to Products** links the row to the new product so its stock is counted. Missing, ambiguous or unit-mismatched rows are refused with a row reason and a warning toast.
4. Goods whose stock box is blank count as zero when selling, in the guard and in the stock hint. Services move no stock. Kits are guarded through their item products.
5. Un-cancelling an invoice or restoring one from Trash is refused when stock is short. Cancelling and deleting only put stock back and are never refused for stock.
6. The user guide, backlog line and this spec carry the new behaviour.

## Non-goals

- Batch shortfall blocking: *Only N left in batch X.* stays a warning.
- Guarding quotations, proformas or credit notes: quotations and proformas move no stock and credit notes put stock back.
- Server-side refusal for unlinked lines. The server refuses stock shortfalls only; old bills, deleted products, CSV imports and scripts with unlinked rows keep working.
- Blocking server-generated recurring bills or backup restore/import. Bulk CSV invoice import is exempt with an explicit `clientStock=1` flag and keeps its client stock path.
- Moving purchases, debit notes, stock adjustments, manual product edits, product CSV updates or manufacturing onto server-owned stock.
- True crash-proof multi-file transactions beyond write-and-rollback. JSON files stay the storage.
- Auto-creating products from invoice rows without the user; the Save to Products dialog remains.
- New dependencies, TypeScript, design-baseline screenshot updates or any git write.

## Rules

The four stock-taking types are `tax-invoice`, `bill-of-supply`, `composition` and `delivery-challan`, exported as `STOCK_TAKING_TYPES` from `src/utils/invoiceGuard.js`. Quotations, proformas and credit notes are untouched by the guard, including when edited, cancelled or deleted.

**Oversell is refused with no override.** Nothing is saved and no invoice number is reserved. The warning names the product and how much is needed and is left. The user reduces the quantity, records stock first, or uses a quotation or proforma.

**Every non-charge row must be linked.** On the four stock-taking types, a row with a non-empty name that is not linked to a saved product or service refuses the document. The delivery-charge line (`item.isCharge`) is exempt. A new unlinked goods row whose trimmed, case-insensitive, space-collapsed name matches exactly one saved product is linked on save; zero matches, several matches, or a unit that is neither the product's unit nor its alternate unit are refused with a row reason telling the user to pick the product or save it to Products. Legacy unlinked rows already on a saved bill are exempt by stored line `id` and stay untouched; new rows, duplicates and conversions are checked.

**Edits are judged by net delta.** A bill's own stored `stockApplied` is counted back before checking, so re-saving an unchanged old bill works, as does reducing a quantity. A save that takes a product further below zero when it is already negative is refused.

**Blank stock counts as zero when selling.** Services (`kind: 'service'`) are skipped; a good whose stock box is left blank counts as zero and cannot be sold until stock is entered. Kits are guarded through their item products. Two lines of the same product add up, and an alternate-unit line counts in the product's base unit. Batch shortfalls stay warning-only; only the product's total stock stops a sale.

`resolveInvoiceLines({ items, products, legacyIds })` returns `{ items, problems }` without mutating its inputs: it leaves charge lines and stored legacy row ids untouched, accepts already-linked rows, links a unique trimmed-name match with `productId`, kit fields and alternate-unit factor fields, and reports `{ itemId, name, reason: 'missing' | 'ambiguous' | 'unit', message }` otherwise. `shortfallsForChanges({ products, changes })` returns `{ id, name, needed, available, before, after, change }` for products where a negative change leaves the new stock below zero, skipping missing products and services and treating blank stock as `0`. `stockProblems({ products, appliedBefore, appliedAfter })` builds the changes from the two `stockApplied` records and calls `shortfallsForChanges`. Both client and server call these exports, so `src/utils/invoiceGuard.js` stays Node-safe and imports only helpers from `src/utils.js` and `src/utils/manufacturing.js`.

## Server transaction

A synchronous helper in `server.js` accepts an array of `{ bill, overwrite }` writes, validates ids and paths and rejects duplicate ids. `overwrite: false` collisions return the existing 409 shape `{ error: 'A bill with this invoice number already exists', invoiceNumber: bill.id }`. Each write is checked against the books lock with `lockProblem('bills', before, after, lockedUpTo())`, returning 423 `{ error, code: 'period-locked', lockedUpTo }`. The helper computes each bill's `appliedBefore` (the stored bill's `stockApplied`, or `{}` for a new file) and `appliedAfter` with `appliedStock`, sums the product deltas across the writes, and calls `shortfallsForChanges` when any write touches a stock-taking document type. Any product whose total stock would fall below zero returns 422 `{ error, code: 'stock-short', shortfalls }` before any file is written. A batch of only quotation, proforma or credit-note writes skips the check, so cancelling, editing or deleting a credit note is never refused for stock.

On success the helper writes the changed product files and every bill file, then returns the changed product records. If a write fails, it restores the prior product files and prior bill contents, or deletes newly created bill files, so a refusal leaves no file changed. Missing product files and service products are skipped, matching today's `stockUpdates` filtering; blank stock counts as zero through the shared helper.

`POST /api/bills` uses this helper and returns `{ success: true, products }`, keeping the existing `createdAt` behaviour. When `req.query.clientStock === '1'`, the route skips both the guard and the server stock writes and keeps the legacy write, so bulk CSV invoice import remains unguarded. `POST /api/bills/batch` reads `{ writes }` and returns `{ success: true, products, results }` after the same helper; since the dated-route lock middleware skips nested POST bill routes, the helper's own lock check covers it, and the route records the same per-bill edit-history entries `POST /api/bills` records. The production `stockMoves`/`commitStock` path is unchanged.

## Client flow

The guard runs client-side on the four stock-taking types before lazy counter reservation in `saveInvoiceToDBNow` and before any side effect. It covers Save, Save PDF, Print, WhatsApp, Save & leave, Ctrl+S, auto-save on an edited bill, duplicate and conversion. A refusal returns `null`: explicit saves show one warning toast plus inline red reasons under affected rows (a missing row keeps its **Save it to Products** button; ambiguous or unit rows say to pick the product; stock rows show needed and available), while auto-save suppresses the toast, stays `idle` and does not mark the bill saved.

Clicking **Save it to Products** on a row sets that row's `productId` (and kit fields) after the product is saved and refreshes products, so the row is linked and its stock counted. The existing dialog stays the way to create the product.

The client stops calling `applyStockChanges` for bill stock moves; that helper remains for purchases, debit notes and stock adjustments. The server response's changed products refresh local state and the existing low-stock and out-of-stock toasts. Multi-bill operations use one batch request so linked stock records move together: rename (new bill plus the old copy cleared to `stockApplied: {}`), conversion or absorb with source patches carrying `convertedTo` and `stockApplied: {}`, cancel/un-cancel with challan release/reabsorb, delete to Trash with release and its inverse restore on delete failure, and restore from Trash with reabsorb. The 409 retry path rebuilds source patches with the next number.

A server 422 `stock-short` response refreshes products, shows the server message as a warning toast unless auto-save, and returns `null`; other callers of `saveBill`/`saveBillsBatch` surface its message instead of a generic failure. Un-cancelling a stock-taking document or restoring one from Trash takes stock out again and is refused when short; cancelling and deleting a stock-taking document only add stock back and are never refused for stock. A refused Trash restore moves the restored file back to Trash. Bulk CSV invoice import passes `clientStock: true` through `saveBill` and keeps its existing aggregate stock application.

## Verification

- `node --test scripts/invoice-guard-test.mjs` exits 0, covering aggregated lines, kits, alternate units, blank-stock goods, services, own prior deduction, unchanged and further-deducted old oversold bills, exact-name unique auto-link, ambiguous, mismatched-unit and missing rows, delivery-charge and legacy exemptions, and non-stock document types.
- `node --test scripts/line-hints-test.mjs scripts/kit-stock-test.mjs` exits 0 with blank-stock goods treated as zero.
- `node --test scripts/bill-stock-server-test.mjs` exits 0 on a spawned server with temp `VBILL_HOME` books, covering sale decrement and response products, oversell 422 leaving files unchanged, all four stock-taking types refused, quotation/proforma/credit-note unblocked (including cancelling and deleting a credit note), own-deduction edit and increase refusal, blank-stock goods and services, batch combined deltas, history and rollback, `clientStock=1` bypass, un-cancel refused when short, and two simultaneous saves for the last unit yielding one 200 and one 422.
- `npm run lint`, `npm run test:unit`, `npm run build`, `node tests/design-check.mjs --rules` and `node docs-site/build.mjs` exit 0.

## Rollback

The guard can be removed from the client and the server route can fall back to the legacy bill write without touching stored bill or product JSON: bills keep their existing shape apart from the server writing the same `stockApplied` record the browser used to send with `applyStockChanges`. A books folder saved by the newer build stays readable, and no migration is needed. Refused saves wrote nothing, so there is nothing to repair for them.
