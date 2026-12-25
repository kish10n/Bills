# Product History Bill Link — Design Spec

**Status:** Approved, ready to build
**Target:** unreleased (after v2.0.1)
**Author:** Codegravy Infotech
**Date:** 2026-12-25

## Problem

The per-product history (2026-12-19 spec) shows each bill's number as plain text. To see or reprint a bill found there, the user must leave Products, find the bill in the bills list — possibly under another business — and open it from there.

## Goals

1. In a product's history, clicking a bill number in the Sales table opens that bill's print preview popup — the same `PrintPreviewModal` the bills list uses — with zoom, Print and Download PDF.
2. Every sales row is clickable: Tax Invoice, Bill of Supply, Composition and Credit note, from any business.
3. Nothing stored changes; invoice numbers stay exactly as issued.

## Non-goals

- Changing invoice numbering. Per-business sequences stay as they are; numbers are not made globally unique; issued numbers are never rewritten.
- Clickable numbers in the Purchases table, or any purchase/debit-note print preview.
- Editing, deleting, cancelling, sharing or any other bill action from the history beyond Print and Download PDF.
- Restoring the expanded history row after the Print round-trip.

## Linking

Invoice numbers repeat across businesses (each business keeps its own numbering and prefix) and can collide across document types, so the link uses the bill record's unique id. `productHistory` adds an in-memory `billId` to each row: the bill's `id` on sales rows, empty on purchase and debit-note rows. The panel looks the bill up in the bills array it already fetched when the history opened. Nothing is stored, and no number changes.

## Entry

Sales bill numbers render as link-style buttons (`.link-btn`, "View bill" tooltip, keyboard focusable), matching the product-name button in the Products list. Rows without a number keep the plain dash. Purchases numbers keep the invoice badge and are not clickable.

## Popup

Clicking renders `PrintPreviewModal` exactly as the bills list does: the bill's saved snapshot (profile, client, details, items, totals, invoice type, custom terms and notes, extra sections, invoice options, payments), with zoom, Print and Download PDF.

Print closes the popup and runs the app's print pipeline, which opens the invoice editor briefly, prints, and returns; the expanded history row closes for that round-trip and is not re-expanded on return.

Download PDF builds the PDF from the stored bill, with the same toasts as the bills list.

## Verification

- `node --test scripts/product-history-test.mjs` exits 0 (`billId` asserted on sales rows, empty on purchase rows).
- `npm run lint` exits 0.
- `npm run build` exits 0.
- `node tests/design-check.mjs --rules` exits 0.
- `node docs-site/build.mjs` exits 0 and `npm run help:index` keeps `src/utils/helpIndex.json` current (`node scripts/howto-test.mjs` exits 0).
- `npm run test:unit` exits 0.

## Rollback

Revert the `billId` field in `src/utils/productHistory.js` and its test assertions, the link button and modal in `src/components/ProductHistoryPanel.jsx`, the `onPrint` pass-through in `src/components/InventoryView.jsx` and `src/App.jsx`, the spec file, the `products.mjs` paragraph, the `todo.text` move and the `CHANGELOG.md` Unreleased entry. No stored data to roll back.
