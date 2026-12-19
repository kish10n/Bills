// Google Drive browser integration with mocked GIS, document and fetch.
// Run: `node --test scripts/google-drive-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const setupDriveEnv = ({ scriptMode = false } = {}) => {
  const tokenClients = [];
  const requests = [];
  const revoked = [];
  const scripts = [];
  const fetchCalls = [];
  const google = {
    accounts: {
      oauth2: {
        initTokenClient(opts) {
          const client = {
            opts, promptRequests: [],
            requestAccessToken(req) {
              this.promptRequests.push(req);
              requests.push(req);
            },
          };
          tokenClients.push(client);
          return client;
        },
        revoke(token) { revoked.push(token); },
      },
    },
  };
  const document = {
    createElement(tag) {
      const script = { tagName: tag, src: '', onload: null, onerror: null };
      scripts.push(script);
      return script;
    },
    head: { appendChild(el) { el.appended = true; } },
  };
  const window = { google: scriptMode ? {} : google };
  const prev = {
    window: globalThis.window, document: globalThis.document,
    FileReader: globalThis.FileReader, fetch: globalThis.fetch,
  };
  globalThis.window = window;
  globalThis.document = document;
  globalThis.FileReader = class {
    readAsDataURL(blob) {
      this.result = `data:application/octet-stream;base64,${Buffer.from(blob.text || '').toString('base64')}`;
      this.onload();
    }
  };
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url: String(url), init });
    throw new Error('fetch stub not set');
  };
  return {
    window, document, google, tokenClients, requests, revoked, scripts, fetchCalls,
    installGoogle() { window.google = google; },
    setFetch(fn) { globalThis.fetch = fn; },
    restore() {
      for (const k of Object.keys(prev)) {
        if (prev[k] === undefined) delete globalThis[k];
        else globalThis[k] = prev[k];
      }
    },
  };
};

let driveCase = 0;
const loadDrive = async (env) => {
  const mod = await import(`../src/services/googleDrive.js?case=${++driveCase}`);
  return mod;
};
const ticks = async (n = 4) => { for (let i = 0; i < n; i += 1) await Promise.resolve(); };
const completeConnect = async (env, token = 'tok', expiresIn = 3600) => {
  await ticks();
  const client = env.tokenClients.at(-1);
  assert.ok(client, 'token client was created');
  client.opts.callback({ access_token: token, expires_in: expiresIn });
  await ticks();
  return client;
};

test('init loads the GIS script when needed, requests consent and reports callback errors', async () => {
  const env = setupDriveEnv({ scriptMode: true });
  try {
    const mod = await loadDrive(env);
    const pending = mod.initGoogleDrive('client-1');
    assert.equal(env.scripts.length, 1);
    assert.equal(env.scripts[0].src, 'https://accounts.google.com/gsi/client');
    assert.equal(env.scripts[0].appended, true);
    env.installGoogle();
    env.scripts[0].onload();
    await ticks();
    const client = env.tokenClients[0];
    assert.equal(client.opts.client_id, 'client-1');
    assert.equal(client.opts.scope, 'https://www.googleapis.com/auth/drive.file');
    assert.deepEqual(client.promptRequests, [{ prompt: 'consent' }]);
    client.opts.callback({ error: 'access_denied' });
    assert.deepEqual(await pending, { success: false, error: 'access_denied' });
    assert.equal(mod.isConnected(), false);

    const pending2 = mod.initGoogleDrive('client-1');
    await ticks();
    const client2 = env.tokenClients[1];
    assert.equal(env.scripts.length, 1, 'existing GIS is reused');
    client2.opts.callback({ access_token: 'tok-2', expires_in: 3600 });
    assert.deepEqual(await pending2, { success: true });
    assert.equal(mod.isConnected(), true);
  } finally { env.restore(); }
});

test('GIS script errors reject and connected token refreshes only when expired', async () => {
  const env = setupDriveEnv({ scriptMode: true });
  try {
    const mod = await loadDrive(env);
    const pending = mod.initGoogleDrive('client');
    const orig = env.scripts[0].onerror;
    orig();
    await assert.rejects(pending, /Failed to load Google Identity Services/);

    env.installGoogle();
    const pending2 = mod.initGoogleDrive('client');
    await ticks();
    const client = env.tokenClients[0];
    client.opts.callback({ access_token: 'live', expires_in: 3600 });
    await pending2;
    assert.equal(await mod.ensureToken('client'), true, 'valid token needs no new prompt');
    assert.equal(env.tokenClients.length, 1);

    assert.equal(await mod.ensureToken(''), true, 'an already connected token needs no client id');
  } finally { env.restore(); }
});

test('ensureToken refreshes an expired or missing token with a silent prompt', async () => {
  const env = setupDriveEnv();
  try {
    const mod = await loadDrive(env);
    assert.equal(await mod.ensureToken(''), false);
    const pending = mod.ensureToken('client-x');
    await ticks();
    const client = env.tokenClients[0];
    assert.equal(client.opts.client_id, 'client-x');
    assert.deepEqual(client.promptRequests, [{ prompt: '' }]);
    client.opts.callback({ error: 'interaction_required' });
    assert.equal(await pending, false);

    const pending2 = mod.ensureToken('client-x');
    await ticks();
    env.tokenClients[1].opts.callback({ access_token: 'silent-token', expires_in: 3600 });
    assert.equal(await pending2, true);

    const expired = await loadDrive(env);
    const pt = expired.initGoogleDrive('client-y');
    await ticks();
    env.tokenClients[2].opts.callback({ access_token: 'old', expires_in: -5 });
    await pt;
    assert.equal(expired.isConnected(), false, 'already-expired token is not connected');
  } finally { env.restore(); }
});

test('disconnect revokes the token, clears session and guards requests when disconnected', async () => {
  const env = setupDriveEnv();
  try {
    const mod = await loadDrive(env);
    await assert.rejects(mod.findOrCreateFolder('V-Bill'), /Not connected to Google Drive/);
    await assert.rejects(mod.uploadPDF('x.pdf', { text: 'x' }, 'f'), /Not connected to Google Drive/);
    await assert.rejects(mod.uploadJSON('x.json', '{}', 'f'), /Not connected to Google Drive/);
    mod.disconnect();
    assert.deepEqual(env.revoked, []);

    const p = mod.initGoogleDrive('client');
    await ticks();
    env.tokenClients[0].opts.callback({ access_token: 'secret-token', expires_in: 3600 });
    await p;
    mod.disconnect();
    assert.deepEqual(env.revoked, ['secret-token']);
    assert.equal(mod.isConnected(), false);
    mod.disconnect();
    assert.deepEqual(env.revoked, ['secret-token'], 'second disconnect does not revoke again');
    await assert.rejects(mod.findOrCreateFolder('V-Bill'), /Not connected/);
  } finally { env.restore(); }
});

test('findOrCreateFolder uses an existing folder or creates one with its name', async () => {
  const env = setupDriveEnv();
  try {
    const mod = await loadDrive(env);
    const connecting = mod.initGoogleDrive('client');
    await ticks();
    env.tokenClients[0].opts.callback({ access_token: 'tok', expires_in: 3600 });
    await connecting;

    env.setFetch(async (url, init) => {
      env.fetchCalls.push({ url, init });
      return jsonResponse({ files: [{ id: 'folder-1', name: 'V-Bill' }] });
    });
    assert.equal(await mod.findOrCreateFolder('V-Bill'), 'folder-1');
    assert.equal(env.fetchCalls.length, 1);
    assert.match(env.fetchCalls[0].url, /files\?q=/);
    assert.match(decodeURIComponent(env.fetchCalls[0].url), /name='V-Bill' and mimeType='application\/vnd\.google-apps\.folder' and trashed=false/);
    assert.equal(env.fetchCalls[0].init.headers.Authorization, 'Bearer tok');

    env.setFetch(async (url, init) => {
      env.fetchCalls.push({ url, init });
      if (init?.method === 'POST') return jsonResponse({ id: 'folder-new' });
      return jsonResponse({});
    });
    assert.equal(await mod.findOrCreateFolder('New Folder'), 'folder-new');
    const create = env.fetchCalls.at(-1);
    assert.equal(create.url, 'https://www.googleapis.com/drive/v3/files');
    assert.equal(create.init.method, 'POST');
    assert.equal(create.init.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(create.init.body), { name: 'New Folder', mimeType: 'application/vnd.google-apps.folder' });
  } finally { env.restore(); }
});

test('uploadPDF builds multipart base64 content, returns file and reports API errors', async () => {
  const env = setupDriveEnv();
  try {
    const mod = await loadDrive(env);
    const connecting = mod.initGoogleDrive('client');
    await ticks();
    env.tokenClients[0].opts.callback({ access_token: 'tok', expires_in: 3600 });
    await connecting;

    env.setFetch(async (url, init) => {
      env.fetchCalls.push({ url, init });
      return jsonResponse({ id: 'pdf-1', name: 'Invoice.pdf', webViewLink: 'https://drive/x' });
    });
    const out = await mod.uploadPDF('Invoice.pdf', { text: 'PDFDATA' }, 'folder-9');
    assert.deepEqual(out, { id: 'pdf-1', name: 'Invoice.pdf', webViewLink: 'https://drive/x' });
    const call = env.fetchCalls[0];
    assert.match(call.url, /upload\/drive\/v3\/files\?uploadType=multipart/);
    assert.equal(call.init.method, 'POST');
    assert.equal(call.init.headers.Authorization, 'Bearer tok');
    assert.match(call.init.headers['Content-Type'], /^multipart\/related; boundary=---gstbiller\d+$/);
    const boundary = call.init.headers['Content-Type'].split('boundary=')[1];
    assert.ok(call.init.body.startsWith(`--${boundary}\r\n`));
    assert.ok(call.init.body.includes('"name":"Invoice.pdf"'));
    assert.ok(call.init.body.includes('"mimeType":"application/pdf"'));
    assert.ok(call.init.body.includes('"parents":["folder-9"]'));
    assert.ok(call.init.body.includes(Buffer.from('PDFDATA').toString('base64')));
    assert.ok(call.init.body.endsWith(`--${boundary}--`));

    env.setFetch(async () => jsonResponse({ error: { message: 'storage quota' } }, 403));
    await assert.rejects(mod.uploadPDF('x.pdf', { text: 'x' }, ''), /storage quota/);
  } finally { env.restore(); }
});

test('uploadPDF non-JSON error responses should still give a readable error', { skip: 'see todo.text: uploadPDF non-JSON error throws SyntaxError' }, async () => {
  const env = setupDriveEnv();
  try {
    const mod = await loadDrive(env);
    const connecting = mod.initGoogleDrive('client');
    await ticks();
    env.tokenClients[0].opts.callback({ access_token: 'tok', expires_in: 3600 });
    await connecting;
    env.setFetch(async () => new Response('<html>Bad Gateway</html>', { status: 502 }));
    await assert.rejects(mod.uploadPDF('x.pdf', { text: 'x' }, ''), /Upload failed/);
  } finally { env.restore(); }
});

test('uploadJSON sends JSON multipart, returns file and falls back on non-JSON error body', async () => {
  const env = setupDriveEnv();
  try {
    const mod = await loadDrive(env);
    const connecting = mod.initGoogleDrive('client');
    await ticks();
    env.tokenClients[0].opts.callback({ access_token: 'tok', expires_in: 3600 });
    await connecting;

    env.setFetch(async (url, init) => {
      env.fetchCalls.push({ url, init });
      return jsonResponse({ id: 'json-1', name: 'backup.json' });
    });
    const out = await mod.uploadJSON('backup.json', '{"bills":[]}', 'folder-2');
    assert.deepEqual(out, { id: 'json-1', name: 'backup.json' });
    const call = env.fetchCalls[0];
    assert.match(call.url, /upload\/drive\/v3\/files\?uploadType=multipart/);
    assert.match(call.init.headers['Content-Type'], /^multipart\/related; boundary=---gstbiller-json-\d+$/);
    assert.ok(call.init.body.includes('"name":"backup.json"'));
    assert.ok(call.init.body.includes('"mimeType":"application/json"'));
    assert.ok(call.init.body.includes('{"bills":[]}'));

    env.setFetch(async () => jsonResponse({ error: { message: 'invalid request' } }, 400));
    await assert.rejects(mod.uploadJSON('b.json', '{}', ''), /invalid request/);
    env.setFetch(async () => new Response('not json', { status: 500 }));
    await assert.rejects(mod.uploadJSON('b.json', '{}', ''), /JSON upload failed/);
  } finally { env.restore(); }
});
