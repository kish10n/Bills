// v1.10.7 — Regenerates the PNG icon set from `public/favicon.svg`.
//
// Why this exists: the PWA manifest declares 192/512/maskable/apple
// PNGs but the corresponding files were never shipped (see v1.10.2
// changelog "⚠ Action required"). Without them:
//   • Android "Add to Home Screen" falls back to the SVG (works,
//     but no adaptive-icon safe zone → the icon can get cropped).
//   • iOS silently ignores SVG apple-touch-icons and renders a
//     generated screenshot tile of the current page.
// This script eliminates the "queued follow-up" note.
//
// Run: `npm run icons`
//
// Uses `sharp` (native binary with prebuilt Windows/macOS/Linux
// tarballs — no build step). The source is a single vector tile with
// solid fills, so every target renders from the same mark.

import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_SVG = path.join(ROOT, 'public', 'favicon.svg');
const OUT_DIR = path.join(ROOT, 'public', 'icons');

if (!fs.existsSync(SRC_SVG)) {
  console.error(`FATAL: source SVG missing at ${SRC_SVG}`);
  process.exit(1);
}
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

const svgBuffer = fs.readFileSync(SRC_SVG);

const BRAND_BG = '#1e293b';
const svgText = svgBuffer.toString('utf8');

// Maskable icons need a solid-color safe zone around the artwork because
// Android's adaptive-icon shape (circle, squircle, teardrop…) masks the outer
// 40%. The CG mark sits inside the central safe circle of the SVG, and the tile
// is the same slate as the solid background, so a full-size render flattened
// onto #1e293b survives any mask without showing transparent corners.
// Apple-touch icons use the same solid background; iOS rounds a square image
// itself and transparent corners can turn black.
async function renderPng(size, purpose) {
  if (purpose === 'maskable' || purpose === 'solid') {
    const tile = await sharp(svgBuffer).resize(size, size).png().toBuffer();
    return sharp({
      create: { width: size, height: size, channels: 4, background: BRAND_BG },
    })
      .composite([{ input: tile, top: 0, left: 0 }])
      .png()
      .toBuffer();
  }
  return sharp(svgBuffer).resize(size, size).png().toBuffer();
}

const targets = [
  { name: 'icon-192.png',      size: 192, purpose: 'any' },
  { name: 'icon-512.png',      size: 512, purpose: 'any' },
  { name: 'maskable-192.png',  size: 192, purpose: 'maskable' },
  { name: 'maskable-512.png',  size: 512, purpose: 'maskable' },
  { name: 'apple-touch-180.png', size: 180, purpose: 'solid' },
];

let total = 0;
for (const t of targets) {
  const buf = await renderPng(t.size, t.purpose);
  const outPath = path.join(OUT_DIR, t.name);
  fs.writeFileSync(outPath, buf);
  total += buf.length;
  console.log(`  ${t.name.padEnd(24)} ${String(t.size + '×' + t.size).padEnd(9)} ${(buf.length / 1024).toFixed(1)} KB  ${t.purpose}`);
}
console.log(`\nWrote ${targets.length} PNGs to ${path.relative(ROOT, OUT_DIR)}/ (${(total / 1024).toFixed(1)} KB total)`);

// v1.10.69 - Windows needs a real .ico, and until now we shipped none: the
// HTA launcher and the Desktop shortcut both drew the blank white page icon,
// which reads as "corrupt download" to a user who has never seen the app
// before.
//
// Two things matter for an icon that does not look broken:
//
// 1. THE ART HAS TO SURVIVE 16 PIXELS. The full icon leaves the CG mark at
//    66% of the tile so it reads cleanly in a browser tab. At 16-48px the gap
//    between the two interlocking strokes shrinks towards a single pixel and
//    the pale cyan half smears. So the small sizes use the same monogram and
//    tile, enlarged to 78% of the square. Same brand, no mush. Type foundries
//    call this an optical size; it is the same reason a 6pt typeface is not
//    just a shrunk 60pt one.
//
// 2. THE CONTAINER HAS TO BE THE BORING KIND. An .ico may hold PNGs, and
//    Windows 11 reads them happily - but .NET's icon loader silently falls
//    back to a smaller image when asked for a PNG-compressed 256, and older
//    shells ignore such entries altogether. Uncompressed BGRA bitmaps are
//    what every Windows since 95 expects, so those are used for every size
//    that fits in one, with PNG kept only for 256 where the bitmap would be
//    256 KB on its own.
const ICO_SMALL = [16, 20, 24, 32, 48];   // simplified mark (larger monogram)
const ICO_LARGE = [64, 128, 256];         // full tile
const ICO_OUT = path.join(ROOT, 'release-templates', '_system-scripts', 'app-icon.ico');

const FULL_MARK_TRANSFORM = 'translate(11 19.125) scale(0.125) translate(-332 -303)';
const SMALL_MARK_TRANSFORM = 'translate(7 16.65) scale(0.14925) translate(-332 -303)';
if (!svgText.includes(FULL_MARK_TRANSFORM)) {
  console.error('FATAL: public/favicon.svg mark transform not found; update generate-icons.mjs');
  process.exit(1);
}
const SIMPLE_SVG = Buffer.from(svgText.replace(FULL_MARK_TRANSFORM, SMALL_MARK_TRANSFORM));

// An uncompressed icon image: a BITMAPINFOHEADER whose height is doubled
// (colour rows plus the mask), bottom-up BGRA rows, then a 1bpp AND mask.
// The mask is all zeroes because the alpha channel already carries the
// shape; it still has to be there, and its rows still pad to 4 bytes.
async function icoBitmap(svg, size) {
  const { data } = await sharp(svg).resize(size, size).raw().ensureAlpha().toBuffer({ resolveWithObject: true });
  const dib = Buffer.alloc(40);
  dib.writeUInt32LE(40, 0);          // header size
  dib.writeInt32LE(size, 4);         // width
  dib.writeInt32LE(size * 2, 8);     // height: colour + mask
  dib.writeUInt16LE(1, 12);          // planes
  dib.writeUInt16LE(32, 14);         // bits per pixel
  dib.writeUInt32LE(0, 16);          // BI_RGB, no compression

  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    const src = (size - 1 - y) * size * 4;   // bottom-up
    for (let x = 0; x < size; x++) {
      const s = src + x * 4;
      const d = (y * size + x) * 4;
      pixels[d] = data[s + 2];       // B
      pixels[d + 1] = data[s + 1];   // G
      pixels[d + 2] = data[s];       // R
      pixels[d + 3] = data[s + 3];   // A
    }
  }
  const maskRow = Math.ceil(size / 32) * 4;
  return Buffer.concat([dib, pixels, Buffer.alloc(maskRow * size)]);
}

const images = [];
for (const size of ICO_SMALL) images.push({ size, buf: await icoBitmap(SIMPLE_SVG, size), png: false });
for (const size of ICO_LARGE) {
  images.push(size === 256
    ? { size, buf: await renderPng(256, 'any'), png: true }
    : { size, buf: await icoBitmap(svgBuffer, size), png: false });
}

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);            // reserved
header.writeUInt16LE(1, 2);            // 1 = icon (2 would be a cursor)
header.writeUInt16LE(images.length, 4);

const entries = [];
let offset = 6 + images.length * 16;
for (const { size, buf } of images) {
  const e = Buffer.alloc(16);
  e.writeUInt8(size === 256 ? 0 : size, 0); // 0 means 256 - the field is one byte
  e.writeUInt8(size === 256 ? 0 : size, 1);
  e.writeUInt8(0, 2);                       // palette size (0 = truecolour)
  e.writeUInt8(0, 3);                       // reserved
  e.writeUInt16LE(1, 4);                    // colour planes
  e.writeUInt16LE(32, 6);                   // bits per pixel
  e.writeUInt32LE(buf.length, 8);
  e.writeUInt32LE(offset, 12);
  entries.push(e);
  offset += buf.length;
}

const ico = Buffer.concat([header, ...entries, ...images.map((i) => i.buf)]);
fs.writeFileSync(ICO_OUT, ico);
console.log(`Wrote ${path.relative(ROOT, ICO_OUT)} (${images.map((i) => i.size).join(', ')} px, ${(ico.length / 1024).toFixed(1)} KB)`);

