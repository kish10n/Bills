# Product Images and Catalog PDF — Design Spec

**Status:** Approved, in implementation
**Target:** after v2.0.0
**Author:** Codegravy Infotech
**Date:** 2026-12-17

## Problem

Products carry no picture, so the product list and invoices cannot show what a shop sells. Wholesale customers ask for a picture catalog, and today the only export is a table of numbers. The two places a product is added by hand (Add Product / Edit Product and Save to Products on an invoice line) have no image field, backups have nothing image-related to carry, and the Products screen has no picture catalog action.

## Goals

1. Every product or service added through the Products form or the invoice Save to Products dialog carries an image. Editing a product that has no image yet requires adding one before saving.
2. Product images are stored as files in the books folder, travel in ZIP and JSON backups and restores, and are served locally with no browser cache.
3. Products has a Catalog PDF action that turns the currently shown products into a multi-page A4 picture catalog with a business header, placeholders for image-less products, and a note that prices exclude GST.

## Non-goals

- Server-side rejection of image-less products. CSV import, automatic product creation from purchase bills or imported invoices, tests and scripts keep creating them.
- Removing an image once it is set, image cropping or rotation, or an image thumbnail column in the Products table.
- Changing the existing table Print / PDF, Excel or CSV exports.
- A catalog cover page, a separate product picker, MRP, GST %, HSN, stock or purchase price in the catalog.
- Adding dependencies, git writes, fixing `scripts/linux-packaging-test.mjs` on macOS, or refreshing `tests/design-baseline/*.png`.

## Product images

The image is required in the two explicit add dialogs: Add Product in `InventoryView` and Save Line Product on an invoice line. The rule applies to every new product and service record created through those dialogs. Edit Product also requires an image before saving, so a legacy image-less record must get one on its next edit. A product that already has an image can replace it but cannot remove it. Bulk edit, product-update import, barcode assignment, stock updates, CSV import, purchase bill auto-creation and imported invoices stay exempt and preserve the existing image.

Upload accepts any browser-decodable image up to 5 MB. The file is decoded in the browser, scaled so its longer side is at most 800 px without upscaling, drawn onto a white background, saved as JPEG quality 0.82, and shown as a preview. It is never cropped or distorted. A non-image file, an over-5 MB file, zero dimensions or an undecodable file (such as HEIC) is refused with a message that names the problem; for an undecodable file the message tells the user to resave it as JPEG or PNG.

Image processing and URL construction live in `src/utils/productImages.js` (`productImageDataUrl`, `productImageUrl`). The shared form control is `src/components/ProductImageField.jsx`, used by both add dialogs: a 96 px square preview box, a muted image-off placeholder and an `Add image` button, or the image with `object-fit: contain` and a `Replace image` button. There is no Remove control. The server keeps accepting products without an `image` field so existing scripts and flows keep working; the required-image rule is enforced by the forms.

## Catalog PDF

The Catalog PDF action sits beside the Products table title and builds a catalog of the products currently shown, in their current search, filter and sort order (`sortedProducts`), with no separate picker. An empty shown list shows "No products to include" and builds nothing.

Every page has a business header built from the saved profile: logo contained in a 28 x 14 mm box when present, business name, and the address, city/state/pin, phone and email when present, plus the title "Product Catalog" in the accent colour. Missing contact fields are omitted.

Each product card shows the image contained without cropping or distortion, the product name, brand and category joined by ` | ` when set, the description when set, and the selling price with its unit. A product without an image, or whose image fails to load, gets a neutral light-grey image box with a muted image-off icon and the text "Image not available". The price uses `en-IN` grouping with two decimals, prefixed `Rs. ` for INR and the currency code plus a space for other currencies, because the built-in Helvetica jsPDF font lacks the rupee glyph. Prices are printed with the same value used elsewhere (`sellingPrice`, falling back to `rate`).

The layout is A4 portrait with 10 mm side margins: 3 columns by 4 rows (12 products per page), 4 mm gaps, cards 60.67 x 56 mm starting at y = 40 mm. No card splits across pages. Text blocks wrap and truncate with `...` so they never cross a card boundary. The footer at y = 287 mm on every page says "Prices exclusive of GST" on the left and `Page N of M` on the right.

The catalog is built with jsPDF vector text and embedded images, not `html2canvas`, and opens in the shared `PdfPreviewModal` for preview, download, print, WhatsApp and email, with a catalog help tooltip pointing at `products#catalog-pdf`.

## Storage and backups

Each image is stored separately as `data/product-images/<safeFileName(product.id)>.jpg`, and the product JSON `image` field holds that filename. `POST /api/products` decodes a `data:image/jpeg;base64,` payload to the file, rejects empty or invalid base64 or decoded bytes over 5 MB with a 400 `bad-request`, preserves the existing image when a save omits or does not carry one, and keeps accepting image-less records. Deleting a product deletes its image file. `GET /api/product-images/:file` serves only safe `.jpg` filenames inside the folder: 400 `invalid-path` for unsafe names, 404 `not-found` for missing files, `Content-Type: image/jpeg` and `Cache-Control: no-store` otherwise.

ZIP backups copy the data folder and so include `product-images/`. `GET /api/export` adds `productImages`, an object mapping every `.jpg` filename to a JPEG data URL. The store's export adds `productImages` under the products selection, and import sends it back. `POST /api/import` writes an image file only when the matching product record was written and the backup carries a valid JPEG data URL and safe `.jpg` filename; missing or invalid image entries are ignored and older backups without `productImages` still restore. The Products backup hint says "Product catalog with HSN, rate, stock and images".

## Verification

- `node --test scripts/product-image-server-test.mjs scripts/product-catalog-test.mjs` exits 0, covering save with JPEG data URL, serve bytes with headers, omitted-image preservation, image-less product save, replacement, export, import restore, delete of JSON and image, unsafe paths, empty catalog rejection, 13-product two-page output and `productImageUrl`.
- `npm run lint` exits 0.
- `npm run build` exits 0.
- `node tests/design-check.mjs --rules` exits 0.
- `node docs-site/build.mjs` exits 0 and `npm run help:index` regenerates `src/utils/helpIndex.json` with `products#catalog-pdf`.
- `npm run test:unit` reaches the new scripts; on macOS the pre-existing `scripts/linux-packaging-test.mjs` failure remains.

## Rollback

Delete the added image files under `data/product-images/` or restore the books folder from a backup made before the change. Product records without an `image` field remain readable, and the Catalog PDF action and image requirement can be removed from the client without touching stored product JSON.
