# Billing app

Offline-first GST billing app for small businesses (India-first, multi-country/currency). React 19 + Vite 7 SPA, Express 5 local server, JSON files (no database). Plain JavaScript/ESM + JSX; no TypeScript or typecheck step yet. Keep it local-first: no cloud backend, account, or telemetry; offline mode must stop outbound checks.

Build for small businesses. Wholesale is the first use case. Keep business details, invoice settings, and features configurable.

Target first deployment: a dedicated PC serving one business, one set of books, and 3–4 staff with individual HTTPS logins. Staff logins and the role system below are not built yet; current access control is the app PIN, hidden-business PIN, multi-business profiles, and paired phones over HTTPS on Wi-Fi. Treat the permissions model below as the target, not existing behavior.

Keep React and Node.js in JavaScript through deployment. After launch, try TypeScript in permissions or invoice calculations. Expand it if the trial helps catch errors or makes the code easier to maintain.

## Commands

- `npm run dev` starts Express and Vite (5173) together; Windows uses `npm run dev:win`. Vite reads the Express port from `data/port.txt` at startup; restart Vite if Express moves to another port.
- `npm start` builds (`vite build` into `dist/`) then runs `node server.js`. `npm run build` runs `prebuild` to bundle Tesseract OCR assets into ignored `public/tesseract/` before Vite builds.
- `npm run lint` = `eslint .`.
- CI (`.github/workflows/ci.yml`) runs lint, unit tests, build, and the design rules on push and PR. `node tests/design-check.mjs` without `--rules` also compares pixel baselines, which only match on the machine that created them.
- `npm test` runs `test:unit`, a long chain of Node scripts. Run one directly: `node scripts/tax-test.mjs` (plain assertion scripts) or `node --test scripts/business-settings-test.mjs` (`node:test` scripts).
- `npm run test:design` checks spacing and screenshot baselines for main screens at 1366x768 and 390x844; it needs `dist/` or `APP_URL`. Fix spacing failures in `src/index.css`, not by loosening the check. Use `npm run test:design -- --update` only for intended changes to `tests/design-baseline/`.
- `npm run test:upgrade` checks that books created by the previous release still open; update `OLD_TAG` in `scripts/upgrade-check.mjs` after a release. `npm run test:install` installs Playwright Firefox.
- Tests that write must use empty temp books via `VBILL_HOME`; never point them at repository `data/` or real books (ERR-114). `tests/smoke.mjs` requires `APP_URL` and refuses books with existing records. Server tests spawn their own copy on fixed test ports.
- Server holds a lock per books folder and exits if another copy is running on those books. Run release/build gates one at a time; `release-build/` and temp folders are overwritten.

## Architecture

- `server.js` is the Express API (`/api/*`) and serves `dist/`. Books live in `APP_HOME` (first of `VBILL_HOME`, `home.txt`, repo/app folder) under `data/` as per-record JSON files, plus `Saved Invoices/` and `Trash/`. Use atomic `writeJSON` (tmp + rename) for writes. `data/` is gitignored.
- `src/main.jsx` → `src/App.jsx`. All persistence goes through `src/store.js` (`apiFetch`). Shared invoice, tax, numbering, and business helpers live in `src/utils.js` and `src/utils/*.js`; `server.js` imports several of them directly, so those files must stay Node-safe (no DOM/browser-only imports).
- Vite root is `src/`, so Vite's entry is `src/index.html`; the root `index.html` is the user-facing launcher. `public/` copies to `dist/`.
- Node-only files under `src/utils/` must be added to the Node-globals override in `eslint.config.js` (it explicitly lists `appHome.js`, `phoneAccess.js`, etc.).
- The active business is stored twice: `data/profile.json` and `data/profiles/<id>.json`. `POST /api/profile` keeps both in sync; switch businesses only through `switchBusiness` in `src/store.js`. Per-business browser settings keys are listed in `src/utils/bizKeys.js`.
- Server binds localhost only and has deliberate CORS/Host checks; phone access is opt-in HTTPS on Wi-Fi with paired devices. Do not loosen these checks.
- Help buttons in JSX point to `docs-site/pages/*.mjs` section ids; `node docs-site/build.mjs` fails on missing pages/sections. Treat docs page/section ids as public API. After changing docs pages, run `npm run help:index` to refresh `src/utils/helpIndex.json`.

## Records and PDFs

- Store business records and product images. Keep each issued invoice’s number, date, seller and buyer details, items, prices, and taxes as issued. Issued invoices are snapshots: math changes apply only to newly saved lines, with old lines keeping the previous path (ERR-059); settings/bank changes must not rewrite old invoices (ERR-113).
- Generate PDFs from the stored invoice when someone previews, prints, or downloads it. Keep existing PDF archives accessible when switching to on-demand generation. PDF capture must go through `src/utils/invoiceCanvas.js`, never call `html2canvas` directly.
- Keep live data outside the checkout. Back up the books, product images, and staff accounts off the host. Use sample data in Git and tests: demo business `Codegravy Infotech`, fake GSTIN `29ABCDE1234F1ZW`, fake customer data.
- Keep older stored records loadable. When changing storage formats, verify existing records and backups (including business profile/logo data) still load.
- Before changing launcher scripts, package/release building, or PDF/print code, read `docs/KNOWN_ERRORS.md`. Windows `.ps1`/`.bat`/`.cmd` scripts stay ASCII-only; `.sh`/`.command` stay LF; never build ZIPs with PowerShell `Compress-Archive`.

## Permissions

Enforce roles on the server and record who made each tracked financial change.

- **Owners** manage staff, settings, and corrections to issued invoices. Support more than one owner.
- **Billing staff** issue sales documents and record ordinary payments.
- **Accountants** view records and export reports.

Confirm changes to draft editing or accountant write access with the business. Money rules live in shared helpers (`salesSign`, `computeInvoiceTotals`, etc.), not per-screen filters (ERR-016).

## Checks

- Automate checks for permissions, tax totals, invoice numbers, payments, and stock. Test simultaneous submissions when changing shared writes.
- Use `npm test` for project tests and `npm run build` for UI changes. Automate browser workflows where practical and use repeatable manual steps for printing and deployment checks. Add a regression test that fails without the fix.
- After storage changes, check that older records load and restore a backup that includes product images and staff accounts.

## Release

- Version must match in `package.json`, `package-lock.json`, and `docs-site/site.mjs`. On `main`, `package.json` stays at the last released version until the release commit — do not bump it for ordinary changes (ERR-057).
- Each release entry in `CHANGELOG.md` is dated and carries the `### How to update` block from `docs/RELEASE_CHECKLIST.md`. Current unreleased work sits under `## [Unreleased]`.
- `npm run release:zip` runs lint, unit tests, build, ZIP packaging, and fresh-install smoke verification; `npm run release:check` verifies versions, changelog, artifacts, and ZIP paths; `npm run docs:zip` builds and validates the docs archive. Full gates and manual checks: `docs/PRE_RELEASE_CHECKS.md`.
- `dist/`, `release-build/`, `public/tesseract/`, `docs-site/out/`, and `data/` are generated or local and gitignored.
