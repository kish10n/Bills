// Product images on the real server: stored as files, served with no-store,
// preserved on image-less saves, exported/imported, and deleted with the product.
// Both code and books live in a temporary folder, following the other *-server-test checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const JPEG_1 = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9]);
const JPEG_2 = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0x02, 0x00, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00, 0xFF, 0xD9]);
const jpegUrl = (bytes) => `data:image/jpeg;base64,${bytes.toString('base64')}`;

test('product images are stored, served, preserved, backed up and deleted', async (t) => {
  const root = path.resolve(fileURLToPath(import.meta.url), '..', '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vbill-product-images-'));
  const app = path.join(temp, 'app'), books = path.join(temp, 'books');
  fs.mkdirSync(app);
  fs.mkdirSync(path.join(books, 'data'), { recursive: true });
  for (const file of ['server.js', 'package.json', 'src/utils.js',
    ...fs.readdirSync(path.join(root, 'src/utils')).filter(n => n.endsWith('.js')).map(n => 'src/utils/' + n)]) {
    fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(app, file));
  }
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(app, 'node_modules'), 'junction');
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  fs.writeFileSync(path.join(books, 'data/port.txt'), String(port));
  const child = spawn(process.execPath, [path.join(app, 'server.js')], {
    cwd: app, env: { ...process.env, VBILL_HOME: books, VBILL_DEVICE_ACCESS: '', VBILL_PHONE_ACCESS: '', VBILL_PIN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  t.after(async () => {
    if (child.exitCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.kill();
      await exited;
    }
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(base + '/api/products')).ok) { ready = true; break; } } catch { /* starting */ }
    if (child.exitCode !== null) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, output);

  const productFile = (id) => path.join(books, 'data/products', `${id}.json`);
  const imageFile = (name) => path.join(books, 'data/product-images', name);
  const readProduct = (id) => JSON.parse(fs.readFileSync(productFile(id), 'utf8'));
  const saveProduct = (product) => fetch(base + '/api/products', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(product),
  });

  assert.equal(fs.existsSync(path.join(books, 'data/product-images')), true, 'data/product-images is created at startup');

  // Saving with a JPEG data URL writes a content-hashed filename and stores it on the product.
  let res = await saveProduct({ id: 'chair', name: 'Chair', sellingPrice: 500, image: jpegUrl(JPEG_1) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).image, readProduct('chair').image);
  const image1 = readProduct('chair').image;
  assert.match(image1, /^chair-[0-9a-f]{12}\.jpg$/);
  assert.deepEqual(fs.readFileSync(imageFile(image1)), JPEG_1);

  // Serving returns the exact bytes, as image/jpeg, never cached.
  res = await fetch(base + `/api/product-images/${encodeURIComponent(image1)}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), JPEG_1);

  // A save without an image field preserves the existing image.
  res = await saveProduct({ id: 'chair', name: 'Chair', sellingPrice: 600 });
  assert.equal(res.status, 200);
  assert.equal(readProduct('chair').image, image1);
  assert.deepEqual(fs.readFileSync(imageFile(image1)), JPEG_1);

  // A product with no image still saves and carries no image field.
  res = await saveProduct({ id: 'plain', name: 'Plain' });
  assert.equal(res.status, 200);
  assert.equal('image' in readProduct('plain'), false);

  // Empty or invalid image data is refused.
  res = await saveProduct({ id: 'bad', name: 'Bad', image: 'data:image/jpeg;base64,' });
  assert.equal(res.status, 400);
  assert.equal(fs.existsSync(productFile('bad')), false);
  res = await saveProduct({ id: 'bad', name: 'Bad', image: 'data:image/jpeg;base64,@@@' });
  assert.equal(res.status, 400);
  assert.equal(fs.existsSync(productFile('bad')), false);

  // A saved bill stores the image filename; replacing the product image
  // writes a new file and keeps the old file the bill still references.
  const saveBill = (id, image) => fetch(base + '/api/bills?overwrite=1', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id, invoiceNumber: id, invoiceDate: '2026-12-17', invoiceType: 'tax-invoice', status: 'unpaid',
      data: { stockApplied: {}, items: [{ id: `${id}-line`, productId: 'chair', name: 'Chair', unit: 'Pcs', quantity: 1, rate: 500, taxPercent: 0, image }] },
    }),
  });
  res = await saveBill('IMG-BILL-1', image1);
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(JSON.parse(fs.readFileSync(path.join(books, 'data/bills/IMG-BILL-1.json'), 'utf8')).data.items[0].image, image1);

  res = await saveProduct({ id: 'chair', name: 'Chair', sellingPrice: 600, image: jpegUrl(JPEG_2) });
  assert.equal(res.status, 200);
  const image2 = readProduct('chair').image;
  assert.match(image2, /^chair-[0-9a-f]{12}\.jpg$/);
  assert.notEqual(image2, image1);
  assert.deepEqual(fs.readFileSync(imageFile(image2)), JPEG_2);
  assert.deepEqual(fs.readFileSync(imageFile(image1)), JPEG_1, 'the bill keeps its old image file');
  assert.equal((await fetch(base + `/api/product-images/${encodeURIComponent(image1)}`)).status, 200);

  // Export carries product and bill snapshot images as JPEG data URLs.
  const exported = await (await fetch(base + '/api/export')).json();
  assert.equal(exported.productImages[image1], jpegUrl(JPEG_1));
  assert.equal(exported.productImages[image2], jpegUrl(JPEG_2));
  assert.equal('plain.jpg' in exported.productImages, false);

  // Deleting the product removes its JSON and unreferenced current image,
  // but keeps the image referenced by the saved bill.
  res = await fetch(base + '/api/products/chair', { method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.equal(fs.existsSync(productFile('chair')), false);
  assert.equal(fs.existsSync(imageFile(image2)), false);
  assert.equal(fs.existsSync(imageFile(image1)), true);

  // Import restores the product image and a missing bill snapshot.
  fs.unlinkSync(imageFile(image1));
  res = await fetch(base + '/api/import?overwrite=1', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(exported),
  });
  assert.equal(res.status, 200);
  assert.equal(readProduct('chair').image, image2);
  assert.deepEqual(fs.readFileSync(imageFile(image2)), JPEG_2);
  assert.deepEqual(fs.readFileSync(imageFile(image1)), JPEG_1);

  // A second bill references the current image; deleting the product keeps
  // it while that bill exists, and permanent bill deletion cleans it up.
  res = await saveBill('IMG-BILL-2', image2);
  assert.equal(res.status, 200);
  res = await fetch(base + '/api/products/chair', { method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.equal(fs.existsSync(imageFile(image2)), true);
  res = await fetch(base + '/api/bills/IMG-BILL-2?permanent=1', { method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.equal(fs.existsSync(imageFile(image2)), false);
  assert.equal(fs.existsSync(imageFile(image1)), true);

  // Trashing a bill keeps its snapshot; deleting it from the Trash removes
  // the unreferenced snapshot file.
  res = await fetch(base + '/api/bills/IMG-BILL-1', { method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.equal(fs.existsSync(imageFile(image1)), true);
  res = await fetch(base + '/api/trash/IMG-BILL-1', { method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.equal(fs.existsSync(imageFile(image1)), false);

  // A backup that includes only bills still restores their snapshot image.
  res = await fetch(base + '/api/import?overwrite=1', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bills: exported.bills, productImages: exported.productImages, profile: {} }),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(fs.readFileSync(imageFile(image1)), JPEG_1);

  // An older backup without productImages still imports its products.
  const oldBackup = { products: [{ id: 'legacy', name: 'Legacy' }], profile: {} };
  res = await fetch(base + '/api/import?overwrite=1', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(oldBackup),
  });
  assert.equal(res.status, 200);
  assert.equal(readProduct('legacy').name, 'Legacy');

  // Unsafe names are refused, missing safe names are 404.
  res = await fetch(base + '/api/product-images/..%2Fchair.jpg');
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, 'invalid-path');
  res = await fetch(base + '/api/product-images/chair.png');
  assert.equal(res.status, 400);
  res = await fetch(base + '/api/product-images/nobody.jpg');
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, 'not-found');
});
