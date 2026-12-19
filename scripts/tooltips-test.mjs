// Tooltip controller with a minimal mocked DOM and controlled timers.
// Run: `node --test scripts/tooltips-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';

const makeClassList = () => {
  const set = new Set();
  return {
    set,
    add(...names) { names.forEach((n) => set.add(n)); },
    remove(...names) { names.forEach((n) => set.delete(n)); },
    contains(name) { return set.has(name); },
  };
};

const makeTip = (tag = 'DIV') => {
  const attrs = new Map();
  const styleProps = new Map();
  const classList = makeClassList();
  const tip = {
    tagName: tag, className: '', dataset: {}, textContent: '', offsetWidth: 80, offsetHeight: 18,
    classList, styleProps,
    style: { left: '', top: '', setProperty(k, v) { styleProps.set(k, v); } },
    setAttribute(k, v) { attrs.set(k, v); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    attrs,
  };
  return tip;
};

const makeAnchor = ({ title = '', tipText = '', aria = null, text = '', rect = {}, visible = true } = {}) => {
  const attrs = new Map();
  if (title) attrs.set('title', title);
  if (aria !== null) attrs.set('aria-label', aria);
  const dataset = {};
  if (tipText) dataset.tip = tipText;
  const classList = makeClassList();
  const contained = new Set();
  const rectValue = { top: 100, left: 40, width: 40, height: 20, ...rect };
  const anchor = {
    attrs, dataset, textContent: text, isConnected: visible, classList,
    contained,
    hasAttribute(k) { return attrs.has(k); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    removeAttribute(k) { attrs.delete(k); },
    getBoundingClientRect() {
      return { ...rectValue, bottom: rectValue.top + rectValue.height, right: rectValue.left + rectValue.width };
    },
    contains(node) { return node === anchor || contained.has(node); },
    addContained(node) { contained.add(node); },
  };
  return anchor;
};

const setupTooltipEnv = () => {
  const docListeners = new Map();
  const winListeners = new Map();
  const body = { children: [], appendChild(el) { this.children.push(el); } };
  const document = {
    body,
    createElement(tag) { return makeTip(tag); },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };
  const window = {
    innerWidth: 300,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
  };
  const observers = [];
  class MutationObserver {
    constructor(cb) { this.cb = cb; this.observed = false; this.disconnected = 0; observers.push(this); }
    observe(target, options) { this.target = target; this.options = options; this.observed = true; }
    disconnect() { this.observed = false; this.disconnected += 1; }
  }
  const prev = {
    document: globalThis.document, window: globalThis.window, MutationObserver: globalThis.MutationObserver,
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
  };
  globalThis.document = document;
  globalThis.window = window;
  globalThis.MutationObserver = MutationObserver;

  let now = 0;
  let seq = 0;
  const jobs = new Map();
  globalThis.setTimeout = (fn, delay = 0) => {
    const id = ++seq;
    jobs.set(id, { fn, at: now + Math.max(0, Number(delay) || 0) });
    return id;
  };
  globalThis.clearTimeout = (id) => { jobs.delete(id); };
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
  const run = () => step();
  const fire = (type, event = {}) => {
    const list = docListeners.get(type) || [];
    list.forEach((fn) => fn({ pointerType: 'mouse', ...event }));
  };
  const fireWindow = (type, event = {}) => {
    const list = winListeners.get(type) || [];
    list.forEach((fn) => fn(event));
  };
  const hover = (el) => fire('pointerover', { target: { closest: () => el } });
  const focus = (el, focusVisible = true) => fire('focusin', {
    target: { closest: () => el, matches: (sel) => sel === ':focus-visible' && focusVisible },
  });
  return {
    document, window, body, jobs, observers, docListeners, winListeners,
    get tip() { return body.children[0]; },
    get now() { return now; },
    run, fire, fireWindow, hover, focus,
    restore() {
      for (const k of Object.keys(prev)) {
        if (prev[k] === undefined) delete globalThis[k];
        else globalThis[k] = prev[k];
      }
    },
  };
};

let tooltipCase = 0;
const loadTooltips = async (env) => {
  const mod = await import(`../src/utils/tooltips.js?case=${++tooltipCase}`);
  mod.startTooltips();
  return mod;
};

test('startTooltips creates one tooltip bubble and registers listeners once', async () => {
  const env = setupTooltipEnv();
  try {
    const mod = await loadTooltips(env);
    assert.equal(env.body.children.length, 1);
    assert.equal(env.tip.className, 'app-tip');
    assert.equal(env.tip.getAttribute('role'), 'tooltip');
    const before = [...env.docListeners.entries()].map(([k, v]) => [k, v.length]);
    const winBefore = [...env.winListeners.entries()].map(([k, v]) => [k, v.length]);
    mod.startTooltips();
    assert.equal(env.body.children.length, 1, 'second start does not append another bubble');
    assert.deepEqual([...env.docListeners.entries()].map(([k, v]) => [k, v.length]), before);
    assert.deepEqual([...env.winListeners.entries()].map(([k, v]) => [k, v.length]), winBefore);
    assert.deepEqual(Object.keys(Object.fromEntries(env.docListeners)).sort(), ['focusin', 'focusout', 'keydown', 'pointerdown', 'pointerout', 'pointerover']);
    assert.deepEqual(Object.keys(Object.fromEntries(env.winListeners)).sort(), ['blur', 'resize', 'scroll']);
  } finally { env.restore(); }
});

test('hovering a title lifts and restores it, places the bubble, and watches React title changes', async () => {
  const env = setupTooltipEnv();
  try {
    await loadTooltips(env);
    const anchor = makeAnchor({ title: 'Save', text: 'Save', rect: { top: 100, left: 40 } });
    env.hover(anchor);
    assert.equal(anchor.hasAttribute('title'), false, 'native title is removed while hovered');
    assert.equal(env.tip.classList.contains('show'), false, 'bubble waits for the hover delay');
    env.run();
    assert.equal(env.tip.classList.contains('show'), true);
    assert.equal(env.tip.textContent, 'Save');
    assert.equal(env.tip.dataset.place, 'top');
    assert.equal(env.tip.style.left, '20px');
    assert.equal(env.tip.style.top, '74px');
    assert.equal(env.tip.styleProps.get('--tip-arrow'), '40px');
    const observer = env.observers.at(-1);
    assert.equal(observer.observed, true);
    assert.deepEqual(observer.options, { attributes: true, attributeFilter: ['title'] });

    env.hover(anchor);
    assert.equal(env.jobs.size, 0, 'hovering the same anchor again does not schedule another placement');

    anchor.setAttribute('title', 'Saved');
    observer.cb();
    assert.equal(env.tip.textContent, 'Saved');
    assert.equal(anchor.hasAttribute('title'), false, 'React re-added title is lifted again');
    assert.equal(anchor.contains({}), false);

    const inside = { inside: true };
    anchor.addContained(inside);
    env.fire('pointerout', { relatedTarget: inside });
    assert.equal(env.tip.classList.contains('show'), true, 'moving into a child keeps the tip');
    env.fire('pointerout', { relatedTarget: {} });
    assert.equal(env.tip.classList.contains('show'), false);
    assert.equal(anchor.getAttribute('title'), 'Saved', 'native title comes back with the latest text');
    assert.equal(observer.observed, false);
    assert.equal(env.observers.at(-1).disconnected, 2, 'take releases once, pointerout releases again');
  } finally { env.restore(); }
});

test('data-tip and non-repeating aria-label show; touch and repeating aria-label do not', async () => {
  const env = setupTooltipEnv();
  try {
    await loadTooltips(env);
    const touch = makeAnchor({ title: 'Touch', text: 'Touch' });
    env.fire('pointerover', { pointerType: 'touch', target: { closest: () => touch } });
    assert.equal(touch.hasAttribute('title'), true);
    assert.equal(env.jobs.size, 0);

    const tipOnly = makeAnchor({ tipText: 'Tip text', text: 'x', rect: { top: 2, left: 5, width: 30, height: 20 } });
    env.hover(tipOnly);
    assert.equal(tipOnly.attrs.has('title'), false);
    env.run();
    assert.equal(env.tip.classList.contains('show'), true);
    assert.equal(env.tip.textContent, 'Tip text');
    assert.equal(env.tip.dataset.place, 'bottom');
    assert.equal(env.tip.style.top, '30px');
    assert.equal(env.tip.style.left, '6px');
    assert.equal(env.tip.styleProps.get('--tip-arrow'), '14px');
    env.fire('pointerout', { relatedTarget: {} });
    assert.equal(env.tip.classList.contains('show'), false);

    const repeat = makeAnchor({ aria: 'Copy', text: '  Copy  ' });
    env.hover(repeat);
    assert.equal(env.jobs.size, 0, 'aria-label equal to button text needs no bubble');
    assert.equal(env.tip.classList.contains('show'), false);

    const ariaOnly = makeAnchor({ aria: 'Copy invoice number', text: '#', rect: { top: 100, left: 280, width: 30, height: 20 } });
    env.hover(ariaOnly);
    env.run();
    assert.equal(env.tip.textContent, 'Copy invoice number');
    assert.equal(env.tip.style.left, '214px');
    assert.equal(env.tip.styleProps.get('--tip-arrow'), '70px');

    const empty = makeAnchor({ text: 'No label' });
    env.hover(empty);
    assert.equal(env.jobs.size, 0);
  } finally { env.restore(); }
});

test('focus-visible shows immediately without removing title; focusout, escape and blur hide or release', async () => {
  const env = setupTooltipEnv();
  try {
    await loadTooltips(env);
    const anchor = makeAnchor({ title: 'Focus tip', text: 'Focus tip' });
    env.focus(anchor, false);
    assert.equal(env.jobs.size, 0, 'non focus-visible does not show');
    env.focus(anchor, true);
    assert.equal(anchor.getAttribute('title'), 'Focus tip');
    env.run();
    assert.equal(env.tip.classList.contains('show'), true);
    assert.equal(env.tip.textContent, 'Focus tip');
    assert.equal(env.observers.at(-1).observed, false, 'focus does not remove or watch the title');
    env.fire('focusout');
    assert.equal(env.tip.classList.contains('show'), false);
    assert.equal(anchor.getAttribute('title'), 'Focus tip');

    env.hover(anchor);
    env.run();
    assert.equal(anchor.hasAttribute('title'), false);
    assert.equal(env.tip.classList.contains('show'), true);
    env.fire('keydown', { key: 'a' });
    assert.equal(env.tip.classList.contains('show'), true, 'other keys do nothing');
    env.fire('keydown', { key: 'Escape' });
    assert.equal(env.tip.classList.contains('show'), false);
    assert.equal(anchor.hasAttribute('title'), false, 'hiding the bubble keeps the title lifted while hovered');
    env.hover(anchor);
    env.run();
    env.fire('pointerdown');
    assert.equal(env.tip.classList.contains('show'), false);
    env.fireWindow('scroll');
    env.hover(anchor);
    env.run();
    env.fireWindow('scroll');
    assert.equal(env.tip.classList.contains('show'), false);
    env.fireWindow('blur');
    assert.equal(anchor.getAttribute('title'), 'Focus tip', 'blur releases the hovered anchor');
  } finally { env.restore(); }
});

test('moving the pointer directly to another target releases the old title and shows the new tip', async () => {
  const env = setupTooltipEnv();
  try {
    await loadTooltips(env);
    const first = makeAnchor({ title: 'First', text: 'First' });
    const second = makeAnchor({ title: 'Second', text: 'Second' });
    env.hover(first);
    env.run();
    assert.equal(first.hasAttribute('title'), false);
    env.hover(second);
    assert.equal(first.getAttribute('title'), 'First');
    assert.equal(second.hasAttribute('title'), false);
    assert.equal(env.tip.classList.contains('show'), false, 'old bubble hidden while waiting for the new one');
    env.run();
    assert.equal(env.tip.textContent, 'Second');
    assert.equal(env.tip.classList.contains('show'), true);
  } finally { env.restore(); }
});
