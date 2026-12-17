// Product catalog PDF: A4 portrait picture catalog, 3 x 4 cards per page,
// built with jsPDF text and embedded images (no html2canvas). The Products
// screen passes the products it currently shows; prices exclude GST.
import { productImageUrl } from './productImages.js';
import { pdfAccentRGB } from './printSettings.js';
import { getCountryConfig } from '../utils.js';

const PAGE_W = 210;
const MARGIN = 10;
const GRID_TOP = 40;
const COLS = 3;
const ROWS = 4;
const PER_PAGE = COLS * ROWS;
const GAP = 4;
const CARD_W = (PAGE_W - MARGIN * 2 - GAP * (COLS - 1)) / COLS;
const CARD_H = 56;
const FOOTER_Y = 287;
const IMAGE_H = 27;
const PAD = 3;
const DARK = [15, 23, 42];
const GREY = [100, 116, 139];

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image failed to load'));
    img.src = src;
  });
}

async function defaultLoadProductImage(product) {
  if (!product?.image) return null;
  const src = productImageUrl(product.image);
  if (!src) return null;
  try {
    const img = await loadImageElement(src);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return null;
    if (String(product.image).startsWith('data:')) return { dataUrl: src, width, height };
    // Stored files are loaded once here and embedded as bytes so jsPDF does
    // not fetch every image again with a synchronous request.
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.9), width, height };
  } catch {
    return null;
  }
}

async function defaultLoadLogo(logo) {
  if (!logo || typeof logo !== 'string') return null;
  try {
    const img = await loadImageElement(logo);
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return null;
    if (/^data:image\/(?:jpeg|jpg|png)[;,]/i.test(logo)) return { dataUrl: logo, width, height };
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);
    return { dataUrl: canvas.toDataURL('image/png'), width, height };
  } catch {
    return null;
  }
}

// Wraps to maxLines within maxWidth; any clipped text ends with "..." so it
// never crosses the card edge.
function fitLines(doc, text, maxWidth, maxLines) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  let raw = doc.splitTextToSize(clean, maxWidth).map((l) => String(l));
  const safe = [];
  for (const r of raw) {
    if (doc.getTextWidth(r) <= maxWidth) { safe.push(r); continue; }
    let cur = '';
    for (const ch of r) {
      if (doc.getTextWidth(cur + ch) <= maxWidth) cur += ch;
      else { if (cur) safe.push(cur); cur = ch; }
    }
    if (cur) safe.push(cur);
  }
  raw = safe;
  const lines = raw.slice(0, maxLines);
  if (raw.length > maxLines) {
    let last = lines[lines.length - 1].replace(/\s+$/, '');
    while (last.length > 0 && doc.getTextWidth(`${last}...`) > maxWidth) last = last.slice(0, -1);
    lines[lines.length - 1] = `${last.replace(/\s+$/, '')}...`;
  }
  return lines;
}

function drawHeader(doc, profile, logo, accent) {
  const p = profile || {};
  let textX = MARGIN;
  if (logo) {
    try {
      const box = { x: MARGIN, y: 10, w: 28, h: 14 };
      const scale = Math.min(box.w / logo.width, box.h / logo.height);
      const w = logo.width * scale;
      const h = logo.height * scale;
      const fmt = /^data:image\/png/i.test(logo.dataUrl) ? 'PNG' : 'JPEG';
      doc.addImage(logo.dataUrl, fmt, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h, undefined, 'FAST');
      textX = MARGIN + 32;
    } catch {
      textX = MARGIN;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...accent);
  doc.text('Product Catalog', PAGE_W - MARGIN, 14.5, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(...DARK);
  const nameLine = fitLines(doc, p.businessName || '', Math.max(30, PAGE_W - textX - MARGIN - 46), 1)[0];
  if (nameLine) doc.text(nameLine, textX, 14.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...GREY);
  const contacts = [
    p.address ? String(p.address) : '',
    [p.city, p.state, p.pin].filter(Boolean).join(', '),
    p.phone ? String(p.phone) : '',
    p.email ? String(p.email) : '',
  ].filter(Boolean);
  const lineW = PAGE_W - MARGIN - textX;
  contacts.slice(0, 4).forEach((line, i) => {
    const text = fitLines(doc, line, lineW, 1)[0];
    if (text) doc.text(text, textX, 20 + i * 3.6);
  });
}

function drawFooter(doc, page, total) {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...GREY);
  doc.text('Prices exclusive of GST', MARGIN, FOOTER_Y);
  doc.text(`Page ${page} of ${total}`, PAGE_W - MARGIN, FOOTER_Y, { align: 'right' });
}

function drawPlaceholder(doc, x, y, w, h) {
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.rect(x, y, w, h, 'FD');
  const cx = x + w / 2;
  const cy = y + h / 2;
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.35);
  const iw = 10;
  const ih = 7.5;
  const ix = cx - iw / 2;
  const iy = cy - ih / 2 - 3.2;
  doc.rect(ix, iy, iw, ih);
  doc.line(ix, iy + ih, ix + iw, iy);
  doc.circle(ix + iw - 2.2, iy + 2, 0.9, 'S');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...GREY);
  doc.text('Image not available', cx, cy + 7.5, { align: 'center' });
}

function drawProductImage(doc, image, x, y, w, h) {
  if (!image || !(image.width > 0) || !(image.height > 0)) {
    drawPlaceholder(doc, x, y, w, h);
    return;
  }
  try {
    const scale = Math.min(w / image.width, h / image.height);
    const dw = image.width * scale;
    const dh = image.height * scale;
    const fmt = /^data:image\/png/i.test(image.dataUrl) ? 'PNG' : 'JPEG';
    doc.addImage(image.dataUrl, fmt, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh, undefined, 'FAST');
  } catch {
    drawPlaceholder(doc, x, y, w, h);
  }
}

function drawCard(doc, product, cardX, cardY, image, currency) {
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.roundedRect(cardX, cardY, CARD_W, CARD_H, 2, 2, 'FD');

  const contentX = cardX + PAD;
  const contentW = CARD_W - PAD * 2;
  drawProductImage(doc, image, contentX, cardY + PAD, contentW, IMAGE_H);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...DARK);
  fitLines(doc, product.name || '', contentW, 2).forEach((line, i) => doc.text(line, contentX, cardY + 35 + i * 3.8));

  const meta = [product.brand, product.category]
    .filter((s) => s != null && String(s).trim())
    .map((s) => String(s).trim())
    .join(' | ');
  if (meta) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...GREY);
    const metaLine = fitLines(doc, meta, contentW, 1)[0];
    if (metaLine) doc.text(metaLine, contentX, cardY + 42.6);
  }

  const desc = String(product.description || '').trim();
  if (desc) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...GREY);
    fitLines(doc, desc, contentW, 2).forEach((line, i) => doc.text(line, contentX, cardY + 46.3 + i * 3.2));
  }

  const amount = Number(product.sellingPrice ?? product.rate) || 0;
  const number = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
  const priceText = `${currency === 'INR' ? 'Rs. ' : `${currency} `}${number}`;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...DARK);
  doc.text(priceText, contentX, cardY + 53.7);
  const priceW = doc.getTextWidth(priceText);
  const room = contentW - priceW - 1;
  if (room > 2) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    const unitLine = fitLines(doc, ` / ${product.unit || 'Nos'}`, room, 1)[0];
    if (unitLine) doc.text(unitLine, contentX + priceW, cardY + 53.7);
  }
}

export async function buildProductCatalogDoc({ products, profile, loadImage = defaultLoadProductImage, loadLogo = defaultLoadLogo }) {
  const list = Array.isArray(products) ? products : [];
  if (!list.length) throw new Error('No products to include');
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const accent = pdfAccentRGB();
  const currency = getCountryConfig(profile?.country || 'India').currency;
  const pageCount = Math.ceil(list.length / PER_PAGE);

  let logo = null;
  try { logo = profile?.logo ? await loadLogo(profile.logo) : null; } catch { logo = null; }

  const images = [];
  for (const product of list) {
    let img = null;
    try { img = await loadImage(product); } catch { img = null; }
    images.push(img);
  }

  doc.setPage(1);
  drawHeader(doc, profile, logo, accent);
  list.forEach((product, i) => {
    const onPage = i % PER_PAGE;
    if (i > 0 && onPage === 0) {
      doc.addPage();
      drawHeader(doc, profile, logo, accent);
    }
    const col = onPage % COLS;
    const row = Math.floor(onPage / COLS);
    drawCard(doc, product, MARGIN + col * (CARD_W + GAP), GRID_TOP + row * (CARD_H + GAP), images[i], currency);
  });
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    drawFooter(doc, p, pageCount);
  }
  return doc;
}
