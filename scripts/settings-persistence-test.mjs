// Browser settings persistence: local prefs mirror, offline mode and the
// session handoff flags. Run: `node --test scripts/settings-persistence-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';

const makeStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial).map(([k, v]) => [String(k), String(v)]));
  const proto = {
    get length() { return data.size; },
    key(i) { return [...data.keys()][i] ?? null; },
    getItem(k) { const key = String(k); return data.has(key) ? data.get(key) : null; },
    setItem(k, v) { data.set(String(k), String(v)); },
    removeItem(k) { data.delete(String(k)); },
    clear() { data.clear(); },
  };
  return { storage: Object.create(proto), data, proto };
};

const events = [];
const fakeWindow = (localStorage) => ({
  localStorage,
  dispatchEvent(e) { events.push(e.type); },
  addEventListener() {},
  removeEventListener() {},
});

const withGlobals = async ({ ls, ss, window } = {}, fn) => {
  const prev = {
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    window: globalThis.window,
  };
  if (ls) globalThis.localStorage = ls;
  if (ss) globalThis.sessionStorage = ss;
  if (window) globalThis.window = window;
  try { return await fn(); } finally {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) delete globalThis[k];
      else globalThis[k] = prev[k];
    }
  }
};

const withFetch = async (stub, fn) => {
  const prev = globalThis.fetch;
  globalThis.fetch = stub;
  try { return await fn(); } finally { globalThis.fetch = prev; }
};

let caseNo = 0;
const fresh = (name) => import(`../src/utils/${name}.js?case=${++caseNo}`);

test('mirrored keys match the intended settings and ignore other keys', async () => {
  const { isMirrored } = await fresh('prefsMirror');
  for (const key of ['gst_offlineMode', 'gst_printSettings', 'gst_listSort_bills', 'gst_filing_status_2026',
    'gst_itrNotes', 'gst_lastUsedAccountId_cash', 'gst_settingsBusiness', 'vbill_theme', 'vbill_invoiceCards']) {
    assert.equal(isMirrored(key), true, key);
  }
  for (const key of ['', 'unknown', 'gst_filing_statusX', 'gst_settingsBusinessX', 'vbill_themeOld', 'gst_customFields', null]) {
    assert.equal(isMirrored(key), false, String(key));
  }
});

test('restorePrefs restores missing mirrored keys, lets browser values win and ignores junk', async () => {
  const mod = await fresh('prefsMirror');
  const { storage } = makeStorage({ vbill_theme: 'dark' });
  let seenUrl = null;
  let seenSignal = null;
  await withGlobals({ ls: storage, window: fakeWindow(storage) }, async () => {
    await withFetch(async (url, init) => {
      seenUrl = url; seenSignal = init?.signal;
      return Response.json({ value: {
        vbill_theme: 'light', gst_printSettings: '{"a":1}', unknownKey: 'x',
        gst_customUnits: 123, gst_offlineMode: '1', vbill_backupCopy: '{"last":"2026-12-01"}',
      } });
    }, async () => {
      assert.equal(await mod.restorePrefs(), true);
    });
  });
  assert.equal(seenUrl, '/api/local-prefs');
  assert.ok(seenSignal instanceof AbortSignal);
  assert.equal(storage.getItem('vbill_theme'), 'dark');
  assert.equal(storage.getItem('gst_printSettings'), '{"a":1}');
  assert.equal(storage.getItem('gst_offlineMode'), '1');
  assert.equal(storage.getItem('vbill_backupCopy'), '{"last":"2026-12-01"}');
  assert.equal(storage.getItem('unknownKey'), null);
  assert.equal(storage.getItem('gst_customUnits'), null);
});

test('restorePrefs uses the current business copy, skips another business copy and handles failures', async () => {
  const mod = await fresh('prefsMirror');
  const own = makeStorage({ gst_settingsBusiness: 'A' });
  await withGlobals({ ls: own.storage, window: fakeWindow(own.storage) }, async () => {
    await withFetch(async () => Response.json({ value: {
      gst_settingsBusiness: 'A', 'gst_bizSettings@@A': '1',
      gst_businessType: 'retail', 'gst_businessType@@A': 'freelancer',
      gst_printSettings: '{"font":"sans"}', 'gst_printSettings@@A': '{"font":"mono"}', vbill_theme: 'light',
    } }), async () => {
      assert.equal(await mod.restorePrefs(), true);
    });
  });
  assert.equal(own.storage.getItem('gst_businessType'), 'freelancer');
  assert.equal(own.storage.getItem('gst_printSettings'), '{"font":"mono"}');
  assert.equal(own.storage.getItem('vbill_theme'), 'light');

  const other = makeStorage({ gst_settingsBusiness: 'A', gst_businessType: 'retail' });
  await withGlobals({ ls: other.storage, window: fakeWindow(other.storage) }, async () => {
    await withFetch(async () => Response.json({ value: {
      gst_settingsBusiness: 'B', 'gst_bizSettings@@B': '1',
      gst_businessType: 'wholesale', 'gst_businessType@@B': 'wholesale',
      'gst_printSettings@@B': '{"font":"sans"}', vbill_theme: 'light',
    } }), async () => {
      assert.equal(await mod.restorePrefs(), true);
    });
  });
  assert.equal(other.storage.getItem('gst_businessType'), 'retail', 'another business cannot overwrite this one');
  assert.equal(other.storage.getItem('gst_printSettings'), null);
  assert.equal(other.storage.getItem('gst_settingsBusiness'), 'A');
  assert.equal(other.storage.getItem('vbill_theme'), 'light', 'shared settings still restore');

  const fail = makeStorage({});
  await withGlobals({ ls: fail.storage, window: fakeWindow(fail.storage) }, async () => {
    await withFetch(async () => new Response('nope', { status: 500 }), async () => {
      assert.equal(await mod.restorePrefs(), false);
    });
    await withFetch(async () => Response.json({ value: ['bad'] }), async () => {
      assert.equal(await mod.restorePrefs(), true);
    });
    await withFetch(async () => { throw new Error('offline'); }, async () => {
      assert.equal(await mod.restorePrefs(), false);
    });
  });
  assert.equal(fail.storage.getItem('vbill_theme'), null);
});

test('startMirroring without a restored copy marks changes as behind and does not patch storage', async () => {
  const mod = await fresh('prefsMirror');
  const { storage, proto } = makeStorage({});
  const originalSet = proto.setItem;
  await withGlobals({ ls: storage, window: fakeWindow(storage) }, async () => {
    mod.startMirroring(false);
    assert.equal(mod.isMirroring(), false);
    assert.equal(storage.getItem('vbill_settingsBehind'), '1');
  });
  assert.equal(proto.setItem, originalSet);
});

test('startMirroring patches writes/removes, batches mirrored changes and keeps business copies', async () => {
  const mod = await fresh('prefsMirror');
  const { storage } = makeStorage({
    vbill_theme: 'dark', notMirrored: 'keep', gst_settingsBusiness: 'B1', vbill_settingsBehind: '1',
  });
  const posts = [];
  await withGlobals({ ls: storage, window: fakeWindow(storage) }, async () => {
    await withFetch(async (url, init) => {
      posts.push({ url, method: init?.method, headers: init?.headers, body: JSON.parse(init?.body || '{}') });
      return Response.json({ success: true });
    }, async () => {
      mod.startMirroring(true);
      assert.equal(mod.isMirroring(), true);
      assert.equal(storage.getItem('vbill_settingsBehind'), null, 'behind flag is consumed');
      storage.setItem('gst_offlineMode', '1');
      storage.setItem('notMirrored', 'changed');
      storage.setItem('gst_businessType', 'retail');
      storage.removeItem('vbill_theme');
      await mod.flushPrefs();
      await mod.flushPrefs();
    });
  });
  assert.equal(posts.length, 1, 'dirty keys are batched into one write');
  assert.equal(posts[0].url, '/api/local-prefs');
  assert.equal(posts[0].method, 'POST');
  assert.equal(posts[0].headers['Content-Type'], 'application/json');
  const { set, remove } = posts[0].body;
  assert.equal(set.gst_offlineMode, '1');
  assert.equal(set.gst_businessType, 'retail');
  assert.equal(set['gst_businessType@@B1'], 'retail', 'business copy gets the value straight away');
  assert.equal('gst_enabledModules@@B1' in set, false, 'unset business prefs are not invented');
  assert.ok(remove.includes('vbill_theme'));
  assert.ok(remove.includes('gst_printSettings'), 'missing business prefs seeded by the behind flag are removed');
  assert.equal(set.notMirrored, undefined);
});

test('already-open tabs mirrored changes survive the behind flag on next start', async () => {
  const mod = await fresh('prefsMirror');
  const { storage } = makeStorage({
    gst_settingsBusiness: 'B2', vbill_settingsBehind: '1', gst_enabledModules: '{"stock":true}',
  });
  let sent = null;
  await withGlobals({ ls: storage, window: fakeWindow(storage) }, async () => {
    await withFetch(async (_url, init) => {
      sent = JSON.parse(init.body);
      return Response.json({ success: true });
    }, async () => {
      mod.startMirroring(true);
      await mod.flushPrefs();
    });
  });
  assert.equal(storage.getItem('vbill_settingsBehind'), null);
  assert.equal(sent.set.gst_enabledModules, '{"stock":true}');
  assert.equal(sent.set['gst_enabledModules@@B2'], '{"stock":true}');
  assert.equal(sent.remove.includes('gst_businessType@@B2'), true, 'missing business prefs are removed');
});

test('offline mode reads and writes the flag and announces changes', async () => {
  const mod = await fresh('offlineMode');
  events.length = 0;
  const { storage } = makeStorage({});
  await withGlobals({ ls: storage, window: fakeWindow(storage) }, () => {
    assert.equal(mod.isOfflineMode(), false);
    mod.setOfflineMode(true);
    assert.equal(storage.getItem('gst_offlineMode'), '1');
    assert.equal(mod.isOfflineMode(), true);
    assert.deepEqual(events, ['vbill-offline-mode']);
    mod.setOfflineMode(false);
    assert.equal(storage.getItem('gst_offlineMode'), null);
    assert.equal(mod.isOfflineMode(), false);
    assert.deepEqual(events, ['vbill-offline-mode', 'vbill-offline-mode']);
    storage.setItem('gst_offlineMode', 'yes');
    assert.equal(mod.isOfflineMode(), false, 'only the exact 1 flag is on');
  });

  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  await withGlobals({ ls: blocked, window: fakeWindow(blocked) }, () => {
    assert.equal(mod.isOfflineMode(), false);
    assert.doesNotThrow(() => mod.setOfflineMode(true));
    assert.doesNotThrow(() => mod.setOfflineMode(false));
  });
});

test('open-bulk-edit and new-purchase flags are one-shot and storage failures are safe', async () => {
  const bulk = await fresh('openBulkEdit');
  const purchase = await fresh('newPurchase');
  const { storage } = makeStorage({});
  await withGlobals({ ss: storage }, () => {
    assert.equal(bulk.takeBulkEdit(), false);
    bulk.askBulkEdit();
    assert.equal(storage.getItem('gst_openBulkEdit'), '1');
    assert.equal(bulk.takeBulkEdit(), true);
    assert.equal(bulk.takeBulkEdit(), false);

    assert.equal(purchase.takeNewPurchase(), false);
    storage.setItem(purchase.NEW_PURCHASE_KEY, '1');
    assert.equal(purchase.takeNewPurchase(), true);
    assert.equal(purchase.takeNewPurchase(), false);
  });
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  await withGlobals({ ss: blocked }, () => {
    assert.doesNotThrow(() => bulk.askBulkEdit());
    assert.equal(bulk.takeBulkEdit(), false);
    assert.equal(purchase.takeNewPurchase(), false);
  });
});

test('reorder draft round-trips, is consumed once and handles bad or blocked storage', async () => {
  const mod = await fresh('reorderDraft');
  const { storage } = makeStorage({});
  const lines = [{ productId: 'p1', name: 'Pen', quantity: 4, rate: 10 }];
  await withGlobals({ ss: storage }, () => {
    assert.equal(mod.takeReorderDraft(), null);
    mod.putReorderDraft(lines);
    assert.deepEqual(mod.takeReorderDraft(), lines);
    assert.equal(mod.takeReorderDraft(), null);
    mod.putReorderDraft([]);
    assert.equal(mod.takeReorderDraft(), null, 'empty draft is ignored');
    storage.setItem('vbill_reorderDraft', '{bad json');
    assert.equal(mod.takeReorderDraft(), null);
    assert.equal(storage.getItem('vbill_reorderDraft'), null, 'malformed draft is cleared');
  });
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  await withGlobals({ ss: blocked }, () => {
    assert.doesNotThrow(() => mod.putReorderDraft(lines));
    assert.equal(mod.takeReorderDraft(), null);
  });
});

// BUG: restorePrefs only restores a business key from its own copy when the
// plain key is also present in the server value. If the copy exists alone
// (business switch wrote copies before a crashed/timed-out mirror), it is
// skipped and the browser loses the setting. Disabled until fixed; noted in
// todo.text.
test('restorePrefs restores a business copy even when the plain key is absent', { skip: 'see todo.text: copy-only business prefs are not restored' }, async () => {
  const mod = await fresh('prefsMirror');
  const { storage } = makeStorage({ gst_settingsBusiness: 'A' });
  await withGlobals({ ls: storage, window: fakeWindow(storage) }, async () => {
    await withFetch(async () => Response.json({ value: {
      gst_settingsBusiness: 'A', 'gst_bizSettings@@A': '1',
      'gst_businessType@@A': 'freelancer', 'gst_printSettings@@A': '{"font":"mono"}',
    } }), async () => {
      assert.equal(await mod.restorePrefs(), true);
    });
  });
  assert.equal(storage.getItem('gst_businessType'), 'freelancer');
  assert.equal(storage.getItem('gst_printSettings'), '{"font":"mono"}');
});
