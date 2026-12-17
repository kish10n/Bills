# Product Image on the Invoice — Design Spec

**Status:** Approved, in implementation
**Target:** after v2.0.0
**Author:** Codegravy Infotech
**Date:** 2026-12-17

## Problem

Products carry a picture, but billing does not show it. While typing an item name the suggestion list shows only name, HSN, price, MRP and stock, the invoice line has no picture of the product, and printed invoices and PDFs never show product images. A business that sells by picture cannot confirm the right product while billing or show the product on the bill.

## Goals

1. The Item suggestion list shows a small product thumbnail before every product name for every document type the invoice editor handles.
2. A linked invoice line shows the product thumbnail left of the Item box; a linked product with no picture shows a placeholder, while unlinked and older snapshot-less lines show nothing.
3. Printed/preview invoices and PDFs show a small inline thumbnail before the item name in all six designs when the line has an image, without changing invoices that have none.
4. An issued invoice keeps the picture it was issued with after the product image is replaced or the product is deleted; backups and restores carry those snapshots.

## Non-goals

- Product list table thumbnails, purchase bills, manufacturing BOM, batch picker, stock adjustments or any product picker outside the invoice editor's Item suggestions.
- Uploading, replacing or removing a product image from an invoice line; products own images.
- A Customise toggle to hide product images; images show whenever available.
- Backfilling images onto invoices saved before this feature, or refreshing snapshots on duplicate/convert.
- Placeholder icons on printed/preview invoices.
- Changing product image requirements, cropping, orientation, catalog PDF, CSV imports or the Saved Invoices PDF archive.
- New dependencies, TypeScript, design-baseline updates or git writes.

## Product image on the invoice

`src/utils/productImages.js` exports `productLineImage(product)`, returning the product's stored image filename (not a `data:` URL), or an empty string when it has no picture. Picking a product from the suggestions or scanning its barcode sets `image: productLineImage(product)` on the line. Exact-name auto-linking in `resolveInvoiceLines` (`src/utils/invoiceGuard.js`) sets the same `image` on newly linked rows while leaving already-linked rows, and their stored snapshot, untouched. Saving through Save to Products sets the new product's image on the row. A line linked to a product with no picture keeps `image: ''` so the editor shows a placeholder; a custom line or an old saved line has no `image` property and shows no thumbnail. Duplicate and conversion clone the stored items and copy their images; older saved lines without an image stay image-less until the product is picked on that line again.

`src/components/ProductThumb.jsx` is the shared thumbnail control: a fixed square box (32 px in the suggestion dropdown, 40 px in the invoice editor, 45 px — about 12 mm — on the printed invoice) with a contained image, no cropping, built from `productImageUrl(image)`. A missing image, empty filename or failed load shows a muted `ImageOff` placeholder when requested. The printed invoice calls it with `placeholder={false}` so nothing prints when an image is missing or broken.

The suggestion dropdown in `SuggestingInput` (`src/components/InvoiceGenerator.jsx`) renders a 32 px `ProductThumb` before the product name, with the metadata remaining right-aligned. The same control is shared by every document type, so Tax Invoice, Bill of Supply, Composition, Quotation, Proforma, Delivery Challan and Credit Note all show it.

Each linked line in `LineItem` renders a 40 px `ProductThumb` after the drag grip and before the Item box when `item.image !== undefined`. Rows without an `image` property are unchanged in the DOM, keeping custom and older lines clean.

On the printed/preview invoice, `src/components/InvoiceItemName.jsx` wraps the existing item name, description and size text in a flex row with a 45 px `ProductThumb` before it only when `item.image` is truthy; when absent it returns the children with no wrapper. It is used in the shared table of `InvoicePreview` (classic, modern, minimal, compact-gst) and in both item tables of `InvoiceGridLayout` (boxed, tally). PDF capture stays on `html2canvas` with the existing `imageTimeout: 15_000` and `img` page-boundary protection.

## Snapshot storage and backups

Product image uploads are immutable. `POST /api/products` saves a JPEG upload as `data/product-images/<safeFileName(product.id)>-<sha256 first 12 hex>.jpg` and stores that filename in `product.image`; replacing an image writes a new file. A file is deleted only when no product record and no saved or trashed bill item references it. Cleanup runs after a product image replacement, product deletion, permanent bill deletion, trash delete and old-trash purge; snapshots left by line edits may remain harmlessly. `GET /api/product-images/:file` and its no-store headers are unchanged.

A saved bill line stores the filename of the image it was given, so replacing or deleting the product never changes an issued invoice. ZIP backups already copy `data/product-images/`; `GET /api/export` already exports every `.jpg` there. The selective store backup includes `productImages` when a backup includes products or bills. `POST /api/import` writes an image only when the matching product or bill was written and the backup carries a valid JPEG data URL for a safe `.jpg` filename; missing or invalid entries are ignored and older backups without `productImages` still restore.

## Verification

- `node --test scripts/invoice-product-image-test.mjs scripts/product-image-server-test.mjs` exits 0, covering `productLineImage`, auto-link snapshots, preserved linked snapshots, immutable filenames, replacement, referenced-file preservation, export/import and permanent-delete cleanup.
- `npm run lint` exits 0.
- `npm run build` exits 0.
- `node tests/design-check.mjs --rules` exits 0.
- `node scripts/invoice-fit-test.mjs` exits 0.
- `node docs-site/build.mjs` exits 0 and `npm run help:index` regenerates `src/utils/helpIndex.json` with `invoices#product-images`.
- `npm run test:unit` reaches the new script; on macOS the pre-existing `scripts/linux-packaging-test.mjs` failure remains.

## Rollback

Product images referenced by bills remain in `data/product-images/` and older invoices keep printing them; restoring a backup made before the change removes the new snapshot files and image column rendering. Invoice lines without an `image` field render as before, and product records with either legacy `<id>.jpg` or new content-hashed filenames remain readable.
