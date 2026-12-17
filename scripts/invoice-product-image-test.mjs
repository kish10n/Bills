// Invoice product image snapshots: the line image helper and auto-link rules.
// Run: `node --test scripts/invoice-product-image-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { productLineImage } from '../src/utils/productImages.js';
import { resolveInvoiceLines } from '../src/utils/invoiceGuard.js';

test('productLineImage keeps a stored filename and rejects empty or data URLs', () => {
  assert.equal(productLineImage({ image: 'chair-a1b2c3d4e5f6.jpg' }), 'chair-a1b2c3d4e5f6.jpg');
  assert.equal(productLineImage({ image: '' }), '');
  assert.equal(productLineImage({}), '');
  assert.equal(productLineImage(null), '');
  assert.equal(productLineImage({ image: 'data:image/jpeg;base64,abc' }), '');
});

test('auto-linked rows store the product image, including an empty marker for no picture', () => {
  const products = [
    { id: 'p1', name: 'Lamp', unit: 'Pcs', stock: 5, image: 'lamp-a1b2c3d4e5f6.jpg' },
    { id: 'p2', name: 'Plain Box', unit: 'Pcs', stock: 5 },
    { id: 'p3', name: 'Boxed Lamp', unit: 'Pcs', stock: 5, altUnit: 'Box', altFactor: 12, image: 'boxed-112233445566.jpg' },
  ];
  const { items, problems } = resolveInvoiceLines({
    items: [
      { id: 'l1', name: 'Lamp', unit: 'Pcs', quantity: 1 },
      { id: 'l2', name: 'Plain Box', unit: 'Pcs', quantity: 1 },
      { id: 'l3', name: 'Boxed Lamp', unit: 'Box', quantity: 1 },
    ],
    products,
    legacyIds: [],
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(items.map((it) => [it.productId, it.image]), [
    ['p1', 'lamp-a1b2c3d4e5f6.jpg'],
    ['p2', ''],
    ['p3', 'boxed-112233445566.jpg'],
  ]);
});

test('an already-linked row keeps its stored image snapshot', () => {
  const product = { id: 'p1', name: 'Lamp', unit: 'Pcs', stock: 5, image: 'lamp-new.jpg' };
  const line = { id: 'l1', name: 'Lamp', unit: 'Pcs', productId: 'p1', image: 'lamp-old.jpg' };
  const { items } = resolveInvoiceLines({ items: [line], products: [product], legacyIds: [] });
  assert.equal(items[0], line);
  assert.equal(items[0].image, 'lamp-old.jpg');
});
