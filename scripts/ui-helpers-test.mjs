// DOM helpers with mocked globals: page bar fitting and spotlight search.
// Run: `node --test scripts/ui-helpers-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { fitPageBar } from '../src/components/pageBarSlots.js';

const withWindow = async (window, fn) => {
  const prev = globalThis.window;
  globalThis.window = window;
  try { return await fn(); } finally {
    if (prev === undefined) delete globalThis.window; else globalThis.window = prev;
  }
};

const makeBar = ({ scrollWidth = 500, clientWidth = 500, classes = [] } = {}) => {
  const set = new Set(classes);
  const bar = {
    clientWidth,
    get scrollWidth() { return typeof scrollWidth === 'function' ? scrollWidth(set) : scrollWidth; },
    classList: {
      add(...names) { names.forEach((n) => set.add(n)); },
      remove(...names) { names.forEach((n) => set.delete(n)); },
      contains(name) { return set.has(name); },
    },
    classes: set,
  };
  return bar;
};

test('fitPageBar leaves a bar that fits alone and clears old fit classes', async () => {
  const bar = makeBar({ classes: ['fit-search-icon', 'fit-wrap', 'fit-wrap-all', 'keep'] });
  const matchMediaCalls = [];
  await withWindow({ matchMedia(q) { matchMediaCalls.push(q); return { matches: false }; } }, () => {
    fitPageBar(bar);
    fitPageBar(null);
  });
  assert.deepEqual(bar.classes, new Set(['keep']));
  assert.deepEqual(matchMediaCalls, ['(max-width: 768px)']);
});

test('fitPageBar adds only the steps needed and treats clientWidth + 1 as fitting', async () => {
  const desktopOne = makeBar({
    scrollWidth: (classes) => (classes.has('fit-search-icon') ? 700 : 900),
    clientWidth: 800,
  });
  const desktopBoundary = makeBar({ scrollWidth: 801, clientWidth: 800 });
  const desktopAll = makeBar({ scrollWidth: 2000, clientWidth: 800 });
  await withWindow({ matchMedia: () => ({ matches: false }) }, () => {
    fitPageBar(desktopOne);
    fitPageBar(desktopBoundary);
    fitPageBar(desktopAll);
  });
  assert.deepEqual(desktopOne.classes, new Set(['fit-search-icon']));
  assert.deepEqual(desktopBoundary.classes, new Set());
  assert.deepEqual(desktopAll.classes, new Set(['fit-search-icon', 'fit-wrap', 'fit-wrap-all']));
});

test('fitPageBar on a phone starts with fit-search-icon and then uses the second-line steps', async () => {
  const fits = makeBar({ scrollWidth: 100, clientWidth: 500 });
  const wraps = makeBar({
    scrollWidth: (classes) => (classes.has('fit-wrap') ? 750 : 900),
    clientWidth: 800,
  });
  await withWindow({ matchMedia: () => ({ matches: true }) }, () => {
    fitPageBar(fits);
    fitPageBar(wraps);
  });
  assert.deepEqual(fits.classes, new Set(['fit-search-icon']));
  assert.deepEqual(wraps.classes, new Set(['fit-search-icon', 'fit-wrap']));
});

const makeSpotEl = (text, { visible = true, id = '' } = {}) => {
  const classes = new Set();
  const el = {
    textContent: text, offsetParent: visible ? {} : null, id,
    classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) },
    clicked: 0, scrolled: [],
    click() { this.clicked += 1; },
    scrollIntoView(opts) { this.scrolled.push(opts); },
    classes,
  };
  return el;
};

const setupSpotlightEnv = (elements, byId = {}) => {
  const root = { querySelectorAll: (selector) => (selector.includes('h1') ? elements : []) };
  const document = {
    body: root,
    querySelector: (selector) => (selector === '.main-content' ? root : null),
    getElementById: (id) => byId[id] || null,
  };
  const prevDoc = globalThis.document;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const prevNow = Date.now;
  let now = 0;
  let seq = 0;
  const jobs = new Map();
  globalThis.document = document;
  globalThis.setTimeout = (fn, delay = 0) => {
    const id = ++seq;
    jobs.set(id, { fn, at: now + Math.max(0, Number(delay) || 0) });
    return id;
  };
  globalThis.clearTimeout = (id) => { jobs.delete(id); };
  Date.now = () => now;
  const step = () => {
    let best = null;
    for (const [id, job] of jobs) {
      if (!best || job.at < best.job.at || (job.at === best.job.at && id < best.id)) best = { id, job };
    }
    if (!best) return false;
    jobs.delete(best.id);
    now = best.job.at;
    best.job.fn();
    return true;
  };
  const run = (n = 1) => { let ok = false; for (let i = 0; i < n; i += 1) ok = step(); return ok; };
  const runAll = (max = 100) => { let i = 0; while (i < max && step()) i += 1; };
  return {
    run, runAll, jobs, get now() { return now; },
    restore() {
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
      globalThis.setTimeout = prevSetTimeout;
      globalThis.clearTimeout = prevClearTimeout;
      Date.now = prevNow;
    },
  };
};

let spotCase = 0;
const freshSpotlight = () => import(`../src/utils/spotlight.js?case=${++spotCase}`);

test('spotlight finds by id, marks it and removes the outline later', async () => {
  const target = makeSpotEl('Settings section', { id: 'stock-channels' });
  const env = setupSpotlightEnv([], { 'stock-channels': target });
  try {
    const { spotlight } = await freshSpotlight();
    spotlight({ id: 'stock-channels' });
    assert.equal(env.jobs.size, 1, 'does not touch the DOM before its delay');
    env.run(1);
    assert.equal(target.classes.has('qs-spot'), true);
    assert.equal(target.scrolled.length, 0, 'id targets do not call scrollIntoView');
    env.run(1);
    assert.equal(target.classes.has('qs-spot'), false);
  } finally { env.restore(); }
});

test('spotlight matches text case-insensitively after a leading icon and prefers exact text', async () => {
  const starts = makeSpotEl('🗑 Trash bin extra');
  const exact = makeSpotEl('  🗑  Trash Bin  ');
  const hidden = makeSpotEl('Trash Bin', { visible: false });
  const env = setupSpotlightEnv([hidden, starts, exact]);
  try {
    const { spotlight } = await freshSpotlight();
    spotlight({ text: 'trash bin', click: true });
    env.run(1);
    assert.equal(exact.clicked, 1, 'exact normalised text wins over startsWith');
    assert.equal(starts.clicked, 0);
    assert.equal(hidden.clicked, 0);
    assert.deepEqual(exact.scrolled, [{ behavior: 'smooth', block: 'center' }]);
    env.run(1);
    assert.equal(exact.classes.has('qs-spot'), true, 'outline is added after the 250ms redraw delay');
    env.run(1);
    assert.equal(exact.classes.has('qs-spot'), false);
  } finally { env.restore(); }
});

test('spotlight scrolls a text target and falls back to the fallback id after three seconds', async () => {
  const textTarget = makeSpotEl('Plain label');
  const fallback = makeSpotEl('Fallback section', { id: 'fallback' });
  const env = setupSpotlightEnv([textTarget], { fallback });
  try {
    const { spotlight } = await freshSpotlight();
    spotlight({ text: 'Plain label' });
    env.run(1);
    assert.equal(textTarget.classes.has('qs-spot'), true);
    assert.equal(textTarget.scrolled.length, 0, 'scroll waits for Settings own scroll');
    env.run(1);
    assert.deepEqual(textTarget.scrolled, [{ behavior: 'smooth', block: 'center' }]);
    env.run(1);
    assert.equal(textTarget.classes.has('qs-spot'), false);

    const env2 = setupSpotlightEnv([], { fallback });
    try {
      spotlight({ text: 'Nothing matches', fallbackId: 'fallback' });
      const stop = env2.now + 4000;
      let sawFallbackMark = false;
      while (env2.now <= stop && env2.run(1)) {
        if (fallback.classes.has('qs-spot')) sawFallbackMark = true;
      }
      assert.equal(sawFallbackMark, true);
    } finally { env2.restore(); }
  } finally { env.restore(); }
});
