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
    cwd: app, env: { ...process.env, VBILL_HOME: books, VBILL_PHONE_ACCESS: '', VBILL_PIN: '' },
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

  // Saving with a JPEG data URL writes <id>.jpg and stores the filename on the product.
  let res = await saveProduct({ id: 'chair', name: 'Chair', sellingPrice: 500, image: jpegUrl(JPEG_1) });
  assert.equal(res.status, 200);
  assert.equal(readProduct('chair').image, 'chair.jpg');
  assert.deepEqual(fs.readFileSync(imageFile('chair.jpg')), JPEG_1);

  // Serving returns the exact bytes, as image/jpeg, never cached.
  res = await fetch(base + '/api/product-images/chair.jpg');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/jpeg');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), JPEG_1);

  // A save without an image field preserves the existing image.
  res = await saveProduct({ id: 'chair', name: 'Chair', sellingPrice: 600 });
  assert.equal(res.status, 200);
  assert.equal(readProduct('chair').image, 'chair.jpg');
  assert.deepEqual(fs.readFileSync(imageFile('chair.jpg')), JPEG_1);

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

  // Replacing the image overwrites the file.
  res = await saveProduct({ id: 'chair', name: 'Chair', sellingPrice: 600, image: jpegUrl(JPEG_2) });
  assert.equal(res.status, 200);
  assert.equal(readProduct('chair').image, 'chair.jpg');
  assert.deepEqual(fs.readFileSync(imageFile('chair.jpg')), JPEG_2);

  // Export carries productImages as JPEG data URLs.
  const exported = await (await fetch(base + '/api/export')).json();
  assert.equal(exported.productImages['chair.jpg'], jpegUrl(JPEG_2));
  assert.equal('plain.jpg' in exported.productImages, false);

  // Deleting removes the product JSON and its image file.
  res = await fetch(base + '/api/products/chair', { method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.equal(fs.existsSync(productFile('chair')), false);
  assert.equal(fs.existsSync(imageFile('chair.jpg')), false);

  // Import restores both the product and its image.
  res = await fetch(base + '/api/import?overwrite=1', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(exported),
  });
  assert.equal(res.status, 200);
  assert.equal(readProduct('chair').image, 'chair.jpg');
  assert.deepEqual(fs.readFileSync(imageFile('chair.jpg')), JPEG_2);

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
