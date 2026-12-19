// Invoice PDF helpers with a fake canvas and jsPDF document.
// Run: `node --test scripts/bill-pdf-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { addCanvasAsA4Pages, safeBreaks, billPdfName } from '../src/utils/billPdf.js';

const setupCanvasDocument = () => {
  const slices = [];
  const prev = globalThis.document;
  globalThis.document = {
    createElement() {
      const slice = {
        width: 0, height: 0, fill: [], drawArgs: [], ctx: null,
        getContext() {
          this.ctx = {
            fillStyle: '',
            fillRect: (...args) => this.fill.push(args),
            drawImage: (...args) => this.drawArgs.push(args),
          };
          return this.ctx;
        },
        toDataURL: (type, quality) => `data:${type};base64,SLICE${slices.length - 1}_${quality}`,
      };
      slices.push(slice);
      return slice;
    },
  };
  return { slices, restore() { if (prev === undefined) delete globalThis.document; else globalThis.document = prev; } };
};

const makeDoc = () => {
  const events = [];
  return {
    events,
    addPage() { events.push({ type: 'page' }); },
    addImage(...args) { events.push({ type: 'image', args }); },
  };
};

const makeCanvas = (width, height) => ({ width, height });
const setupDoc = () => {
  const env = setupCanvasDocument();
  const doc = makeDoc();
  return { ...env, doc };
};

test('a single-page canvas stays on one page and can start on a new page', () => {
  const env = setupDoc();
  try {
    const canvas = makeCanvas(100, 100);
    addCanvasAsA4Pages(env.doc, canvas, false, [], { pageW: 100, pageH: 100 });
    assert.equal(env.slices.length, 1);
    assert.equal(env.doc.events.length, 1);
    assert.equal(env.doc.events[0].type, 'image');
    assert.equal(env.doc.events[0].args[0], 'data:image/jpeg;base64,SLICE0_0.92');
    assert.deepEqual(env.doc.events[0].args.slice(1), ['JPEG', 0, 0, 100, 100, undefined, 'FAST']);
    assert.deepEqual(env.slices[0].drawArgs[0], [canvas, 0, 0, 100, 100, 0, 0, 100, 100]);
    assert.deepEqual(env.slices[0].fill, [[0, 0, 100, 100]]);

    const doc2 = makeDoc();
    addCanvasAsA4Pages(doc2, canvas, true, [], { pageW: 100, pageH: 100 });
    assert.deepEqual(doc2.events.map((e) => e.type), ['page', 'image']);
  } finally { env.restore(); }
});

test('a near-one-page rounding sliver stays whole and a tiny trailing sliver is dropped', () => {
  const env = setupDoc();
  try {
    const nearly = makeCanvas(100, 101);
    addCanvasAsA4Pages(env.doc, nearly, false, [], { pageW: 100, pageH: 100 });
    assert.equal(env.slices.length, 1, '101px on a 100px slice is treated as rounding noise');
    assert.equal(env.slices[0].height, 101);

    const doc2 = makeDoc();
    const sliver = makeCanvas(100, 102);
    addCanvasAsA4Pages(doc2, sliver, false, [], { pageW: 100, pageH: 100 });
    assert.equal(env.slices.filter((s) => s.height === 102).length, 0);
    assert.equal(doc2.events.filter((e) => e.type === 'image').length, 1, '2px second page is not worth a page');
    assert.equal(doc2.events.filter((e) => e.type === 'page').length, 0);
  } finally { env.restore(); }
});

test('long canvases split on safe breaks and add pages between slices', () => {
  const env = setupDoc();
  try {
    const canvas = makeCanvas(100, 250);
    addCanvasAsA4Pages(env.doc, canvas, false, [60, 80], { pageW: 100, pageH: 100 });
    assert.deepEqual(env.slices.map((s) => s.height), [80, 100, 70]);
    assert.deepEqual(env.doc.events.map((e) => e.type), ['image', 'page', 'image', 'page', 'image']);
    assert.deepEqual(env.slices.map((s) => s.drawArgs[0][4]), [80, 100, 70]);
    assert.equal(env.slices[1].drawArgs[0][2], 80);
    assert.equal(env.slices[2].drawArgs[0][2], 180);
    assert.deepEqual(env.slices.map((s) => env.doc.events.find((e) => e.type === 'image' && e.args[0].includes(`SLICE${env.slices.indexOf(s)}`)).args[5]), [80, 100, 70]);

    const doc2 = makeDoc();
    addCanvasAsA4Pages(doc2, canvas, true, [], { pageW: 100, pageH: 100 });
    assert.equal(doc2.events.filter((e) => e.type === 'page').length, 3, 'startOnNewPage adds one for every slice');
    assert.equal(doc2.events[0].type, 'page');
    assert.equal(doc2.events[1].type, 'image');
  } finally { env.restore(); }
});

test('a break outside the useful page range is ignored', () => {
  const env = setupDoc();
  try {
    const canvas = makeCanvas(100, 150);
    addCanvasAsA4Pages(env.doc, canvas, false, [10, 49, 101, 200], { pageW: 100, pageH: 100 });
    assert.deepEqual(env.slices.map((s) => s.height), [100, 50], 'only breaks in the lower half up to the slice end can cut');
  } finally { env.restore(); }
});

test('safeBreaks scales row and block bottoms, drops edges and sorts them', () => {
  const selectorSeen = [];
  const top = 20;
  const nodes = [
    { getBoundingClientRect: () => ({ bottom: 45 }) },
    { getBoundingClientRect: () => ({ bottom: 30 }) },
    { getBoundingClientRect: () => ({ bottom: 120 }) },
    { getBoundingClientRect: () => ({ bottom: 10 }) },
    { getBoundingClientRect: () => ({ bottom: 80 }) },
  ];
  const el = {
    getBoundingClientRect: () => ({ top, height: 100 }),
    querySelectorAll: (selector) => { selectorSeen.push(selector); return nodes; },
  };
  assert.deepEqual(safeBreaks(el, makeCanvas(200, 200)), [20, 50, 120]);
  assert.equal(selectorSeen[0], 'tr, .inv-footer-block, [data-pdf-page-boundary], .inv-signature');

  const zeroHeight = {
    getBoundingClientRect: () => ({ top: 0, height: 0 }),
    querySelectorAll: () => [{ getBoundingClientRect: () => ({ bottom: 0.5 }) }, { getBoundingClientRect: () => ({ bottom: 0 }) }],
  };
  assert.deepEqual(safeBreaks(zeroHeight, makeCanvas(100, 300)), [150], 'height 0 uses a scale of 1 and still filters canvas edges');
});

test('billPdfName uses the document label and replaces unsafe filename characters', () => {
  assert.equal(billPdfName({ invoiceType: 'tax-invoice', invoiceNumber: 'INV-2026-27-0012' }), 'Tax Invoice INV-2026-27-0012.pdf');
  assert.equal(billPdfName({ invoiceNumber: 'INV/1:2*3?4"5<6>7|8\\9' }), 'Tax Invoice INV-1-2-3-4-5-6-7-8-9.pdf');
  assert.equal(billPdfName({ invoiceType: 'credit-note', invoiceNumber: 'CN/1' }), 'Credit Note CN-1.pdf');
  assert.equal(billPdfName({}), 'Tax Invoice .pdf');
});
