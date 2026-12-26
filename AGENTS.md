# V-Bill

Offline-first GST billing app for small businesses (India-first, multi-country/currency). React 19 + Vite 7 SPA, Express 5 local server, JSON files (no database). Plain JavaScript/ESM + JSX; no TypeScript toolchain or typecheck step. Stay local-first: no cloud backend, V-Bill account, or telemetry; offline mode stops outbound checks.

Build for small businesses; wholesale is the first use case. Keep business details, invoice settings, and features configurable.

Stay in JavaScript through deployment; a post-launch TypeScript trial is planned only for permissions or invoice calculations.

Access control today is the app PIN, hidden-business PIN, multi-business profiles, and paired devices over HTTPS on Wi-Fi/local network; staff logins and roles are target design (see Permissions).

## Commands

- `npm run dev` starts Express and Vite (5173); Windows uses `npm run dev:win`. Vite reads the Express port from `data/port.txt` at startup, so restart Vite if Express moves.
- `npm run build` runs `prebuild` (`scripts/bundle-tesseract-assets.mjs`, which downloads about 4 MB `eng.traineddata` from jsDelivr if missing) into gitignored `public/tesseract/`, then builds `dist/`. `postinstall` runs the same bundler. `npm start` builds then runs `node server.js`.
- `npm run lint` = `eslint .`.
- CI (`.github/workflows/ci.yml`, Node 22) runs lint, `test:unit`, build, and `node tests/design-check.mjs --rules` on pushes and PRs.
- `npm test` runs `test:unit`, a long chain of Node scripts. Run one directly: `node scripts/tax-test.mjs` (plain assertions) or `node --test scripts/business-settings-test.mjs` (`node:test`).
- `npm run test:design` checks spacing and pixel baselines for main screens at 1366x768 and 390x844. It needs `dist/` or `APP_URL` and Playwright Firefox (`npm run test:install`); without `APP_URL` it starts its own server on fresh books at port 47405. `DESIGN_ONLY=prefix,...` limits screens. Fix spacing failures in `src/index.css`; use `-- --update` only for intended `tests/design-baseline/` changes. `--rules` skips pixel baselines, which only match on the machine that made them.
- `npm run test:upgrade` opens books created by `OLD_TAG` (currently `v1.10.89`) in this checkout via `git archive`, then runs old/new servers on ports 47410/47411. Update `OLD_TAG` in `scripts/upgrade-check.mjs` after each release.
- Tests that write must use empty temp books via `VBILL_HOME`; never point them at repository `data/` or real books (ERR-114). `tests/smoke.mjs` requires `APP_URL` and refuses books with existing records. Server tests spawn their own copy on fixed ports.
- Run build/release gates and server tests one at a time: the server locks each books folder and exits if another copy holds it, fixed test ports collide, and `release-build/` and temp folders are overwritten.

## Architecture

- `server.js` is Express API (`/api/*`) and serves `dist/`. Books live in `APP_HOME`: JSON records under `data/`, with `Saved Invoices/` and `Trash/` beside it. `APP_HOME` resolves from `VBILL_HOME`, then `home.txt` next to `server.js`, then `server.js`'s folder. Use atomic `writeJSON` (tmp + rename) for writes; `data/` is gitignored.
- `src/main.jsx` → `src/App.jsx`; client data access lives in `src/store.js` (`apiFetch`). Shared invoice, tax, numbering, and business helpers live in `src/utils.js` and `src/utils/*.js`; any module reachable from `server.js` must stay Node-safe (no DOM/browser-only imports). The release ZIP copies every relative import reachable from `server.js` automatically; keep new server imports relative under `src/` (no manual packaging list to update).
- Vite root is `src/`, so Vite's entry is `src/index.html`; root `index.html` is the user-facing launcher. `public/` copies to `dist/`.
- Node-only files under `src/utils/` must be added to the explicit Node-globals override list in `eslint.config.js`.
- The active business is stored twice: `data/profile.json` and `data/profiles/<id>.json`. `POST /api/profile` keeps both in sync; switch businesses only through `switchBusiness` in `src/store.js`. Per-business browser settings keys are in `src/utils/bizKeys.js`.
- Server listens on `127.0.0.1` only with custom CORS/Host checks; device access is opt-in HTTPS on Wi-Fi or the local network with paired devices. Preserve these checks.
- Help links and `doc="page#section"` strings point to `docs-site/pages/*.mjs` ids; treat ids as public API. `node docs-site/build.mjs` fails on missing pages/sections. After docs page changes run `npm run help:index` to refresh `src/utils/helpIndex.json` (`howto-test` checks it is current).

## Records and PDFs

- Keep issued invoice number, date, seller/buyer details, items, prices, and taxes as issued. Issued invoices are snapshots: math changes apply only to newly saved lines, with old lines keeping the previous path (ERR-059); settings/bank changes must not rewrite old invoices (ERR-113).
- Build PDFs on demand from the stored invoice for preview/print/download, keeping existing PDF archives accessible. Capture through `src/utils/invoiceCanvas.js`; other modules import that wrapper, never the `html2canvas` package directly (ERR-112).
- Keep live data outside the checkout; back up books, product images, staff accounts, and profile data off the host. Use sample data in Git and tests: demo business `Codegravy Infotech`, fake GSTIN `29ABCDE1234F1ZW`, fake customer data.
- Keep older stored records loadable. After storage-format changes, restore a backup (including product images and profile/logo data) and verify old records still load.
- Read `docs/KNOWN_ERRORS.md` before changing launcher scripts, packaging/release building, or PDF/print code. Windows `.ps1`/`.bat`/`.cmd` stay ASCII-only, `.sh`/`.command` stay LF, and ZIPs must be built with repo scripts, never PowerShell `Compress-Archive`.

## Permissions

Staff logins and roles are opted in per install (Settings → Staff logins, off by default). Accounts live in `data/staff.json`; roles are per business in the business profile: Owner, Cashier, Delivery.

- Owners manage staff, settings, purchases, stock, backups and corrections to issued invoices; multiple owners are allowed.
- Cashiers issue sales documents and record ordinary payments. Editing, cancelling or deleting an issued bill creates a pending proposal the owner approves or rejects; a proposal whose bill changed in the meantime is refused as stale.
- Delivery reads everything and changes only a bill's dispatch status (`POST /api/bills/:id/dispatch-status`).

The server enforces roles on every mutating `/api/*` route for the PC and paired devices alike (`src/utils/staffAccess.js`, middleware in `server.js`), and records `by` / `approvedBy` on financial writes and edit-history lines. Reads stay open to every role. Money rules live in shared helpers (`salesSign`, `computeInvoiceTotals`), not per-screen filters (ERR-016).

## Checks

- Cover permissions, tax totals, invoice numbers, payments, and stock; test simultaneous submissions when changing shared writes.
- Add a regression test that fails without the fix. User-reported bugs also need a `docs/KNOWN_ERRORS.md` entry with symptom, cause, rule, and guard.
- `test:unit` is an explicit file chain in `package.json`; add new `scripts/*-test.mjs` files to it (or their `node --test` list) or CI never runs them.

## Release

- Version must match in `package.json`, `package-lock.json`, and `docs-site/site.mjs`. On `main`, `package.json` stays at the last released version until the release commit — do not bump it for ordinary changes (ERR-057).
- Current work sits under `## [Unreleased]` in `CHANGELOG.md`; each release entry is dated `## [x.y.z] - YYYY-MM-DD` and carries the `### How to update` block from `docs/RELEASE_CHECKLIST.md`.
- `npm run release:zip` runs lint, `test:unit`, build, ZIP packaging, and fresh-install smoke verification; `npm run docs:zip` builds and validates the docs archive; `npm run release:check` verifies versions, changelog, artifacts, ZIP paths, git state, and GitHub release state (`-- --offline` skips GitHub). Full gates and manual checks: `docs/PRE_RELEASE_CHECKS.md`.
- `dist/`, `release-build/`, `public/tesseract/`, `docs-site/out/`, `data/`, `Saved Invoices/`, and `Trash/` are generated or local and gitignored.
