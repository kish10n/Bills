// Product catalog PDF: empty list refused, pages split at 12 cards, image URLs
// built for stored filenames, product description not printed.
// Run: `node --test scripts/product-catalog-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { buildProductCatalogDoc } from '../src/utils/productCatalogPdf.js';
import { productImageUrl } from '../src/utils/productImages.js';

function pdfText(doc) {
  const buf = Buffer.from(doc.output('arraybuffer'));
  const raw = buf.toString('latin1');
  const parts = [];
  const header = /\/Length (\d+)[^>]*>>\s*stream\r?\n/g;
  let match;
  while ((match = header.exec(raw))) {
    const start = header.lastIndex;
    const end = start + Number(match[1]);
    const data = buf.subarray(start, end);
    try {
      parts.push(inflateSync(data).toString('latin1'));
    } catch {
      parts.push(data.toString('latin1'));
    }
  }
  return parts.join('\n');
}

test('productImageUrl passes data URLs through and encodes stored filenames', () => {
  assert.equal(productImageUrl(''), '');
  assert.equal(productImageUrl('data:image/jpeg;base64,abc'), 'data:image/jpeg;base64,abc');
  assert.equal(productImageUrl('a/b.jpg'), '/api/product-images/a%2Fb.jpg');
  assert.equal(productImageUrl('chair.jpg'), '/api/product-images/chair.jpg');
});

test('buildProductCatalogDoc rejects an empty product list', async () => {
  await assert.rejects(
    () => buildProductCatalogDoc({ products: [], profile: {}, loadImage: async () => null, loadLogo: async () => null }),
    { message: 'No products to include' },
  );
});

test('buildProductCatalogDoc lays out 13 products on 2 pages with placeholders', async () => {
  const products = Array.from({ length: 13 }, (_, i) => ({
    id: `p${i + 1}`, name: `Product ${i + 1}`, sellingPrice: 100 + i, unit: 'Pcs',
    brand: i % 2 ? 'Brand' : '', category: i % 3 ? 'Category' : '', description: i === 0 ? 'A description long enough to wrap across the card width several times over' : '',
  }));
  const doc = await buildProductCatalogDoc({ products, profile: {}, loadImage: async () => null, loadLogo: async () => null });
  assert.equal(doc.getNumberOfPages(), 2);
  assert.ok(doc.output('arraybuffer').byteLength > 0);
});

test('buildProductCatalogDoc prints name, brand and price but not the product description', async () => {
  const products = [{
    id: 'p1',
    name: 'Alpha Widget',
    sellingPrice: 100,
    unit: 'Pcs',
    brand: 'Acme',
    description: 'UNIQUEDESCRIPTIONMARKER',
  }];
  const doc = await buildProductCatalogDoc({ products, profile: {}, loadImage: async () => null, loadLogo: async () => null });
  const text = pdfText(doc);
  assert.match(text, /Alpha Widget/);
  assert.match(text, /Acme/);
  assert.match(text, /Rs\. 100\.00/);
  assert.match(text, /\/ Pcs/);
  assert.doesNotMatch(text, /UNIQUEDESCRIPTIONMARKER/);
});
