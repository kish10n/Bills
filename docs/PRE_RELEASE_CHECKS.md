# Before publishing a release: every check

Go through this **every time**, including hotfixes. Each line is here because
that mistake already reached users once; the ERR numbers point to
[KNOWN_ERRORS.md](KNOWN_ERRORS.md). Nothing is "too small to check".

The order is the order to do them in. **Do not publish while any box is
unticked.**

---

## 1. While fixing (Tuesday to Thursday)

- [ ] **Reproduce every reported bug first**, on a copy with fake data, before changing code.
- [ ] **A test that fails without the fix** (`scripts/tax-test.mjs`, `scripts/csv-test.mjs`, or `tests/smoke.mjs` for screens).
- [ ] **A KNOWN_ERRORS entry** for every user-reported bug: the exact message, the cause, the rule, the guard.
- [ ] **Fix the cause in the shared place**, then check every other caller of what you changed (the PR #102 discount fix changed invoices already saved, ERR-059).
- [ ] **Saved data stays as it was saved.** A maths change applies to new documents only (ERR-059).
- [ ] **Never trust a tool by its name**: check versions (`node -v` was 6.10 on two users' PCs, ERR-060).

## 2. Review (Friday)

- [ ] **An independent review of everything since the last release**, by someone (or an agent) that did not write it, given the code, not the conclusion. That includes every merged pull request, whoever wrote it (PR #102 was merged unreviewed and had 2 serious bugs).
- [ ] Every HIGH and MEDIUM finding fixed or written down as a known limit.

## 3. Build and the automated checks

```
npm run release:zip      # lint (0 errors) + unit tests + build + ZIP + fresh install + smoke suite
npm run docs:zip         # the docs site, zipped with "/" paths (never Compress-Archive, ERR-061)
npm run release:check    # everything below marked [auto]
```

GitHub Actions (`.github/workflows/ci.yml`) runs lint, unit tests, build, and the design rules on every push and pull request. It runs the design rules only — the pixel baselines stay local to the machine that rendered them — so the job passes on any OS.

`release:check` must end with **"All automated checks passed"**. It checks:

- [auto] package.json, package-lock.json and docs-site/site.mjs carry the same version
- [auto] CHANGELOG starts with this version, **dated**, with the **How to update** block
- [auto] the release ZIP: `/` paths only (ERR-014, ERR-061), server.js where the launchers look, all four launcher files and READ ME FIRST present
- [auto] **every `.command` and `.sh` executable inside the ZIP** (ERR-062: Macs refused to open the launcher, #120)
- [auto] ensure-node.ps1 and check-node.sh are shipped (#109)
- [auto] `_system/node_modules/express` is inside the ZIP: the packages ship with the app and no user's PC runs npm (v1.10.83)
- [auto] the docs ZIP: `/` paths, index.html and support.html in the right folder (ERR-061)
- [auto] every `.ps1` and READ ME FIRST.txt is plain ASCII (ERR-001); every `.sh` / `.command` uses LF (ERR-014)
- [auto] on `main`, everything committed
- [auto] the version is newer than the latest release, and `main` on GitHub still says the last release (ERR-057: users were offered a version that did not exist)

After the smoke suite, the design check (about 2 minutes; it starts its own copy of the app on fresh demo books, never yours):

```
npm run test:design
```

- [ ] It must end with **"Design check passed"**. It opens every main screen at 1366x768 and 390x844 and fails on: a screen that scrolls sideways, a box (button, field, tab, card, notice) less than 4px from a line or another box, overlapping controls, cut-off button text, and a screen that looks different from its saved picture in `tests/design-baseline/`.
- [ ] A spacing failure is fixed in the app (src/index.css), never by loosening the check. Each one names the screen, the elements and the gap, with a screenshot that outlines them in red.
- [ ] A "changed" failure: open its `-diff.png` (red = what changed). Only when the change was **intended** (this week's work), run `npm run test:design -- --update` and commit the new pictures with the fix. An unexpected change is a bug.

Then the update check (about 3 minutes; it makes books with the last release's code and opens them with this one, on ports 47410 / 47411 in a temp folder, never yours):

```
npm run test:upgrade
```

- [ ] It must end with every line PASS. It catches a release that loses, rewrites or miscounts records made by the version users have now (totals, payments, balances, ledgers, stock, GSTR-1). Before running, check that the tag of the **last release** is the one it exports (`OLD_TAG` in `scripts/upgrade-check.mjs`, now v1.10.89), and move it on after each release.

## 4. Test on real systems (the script cannot do these)

- [ ] **Docker, fresh Ubuntu install** of the exact ZIP + the smoke suite: `npm run test:fresh-linux` (Playwright image; it unpacks the ZIP, starts the app with its own Linux start script and runs tests/smoke.mjs).
- [ ] **`npm run test:update-unix`**: the Linux / NAS updater in Alpine and Debian.
- [ ] **If anything under `release-templates/` changed:** run **Open App** from the extracted ZIP on Windows with a fake old Node.js first on PATH (a `node.cmd` printing `v6.10.1`) and an empty or half-done `node_modules`; it must repair itself and start (ERR-060).
- [ ] **If `install.ps1`, `install.sh` or `start-windows.ps1` changed:** run the one-line install against the built ZIP, never your real install: `VBILL_ZIP=<zip>`, `VBILL_DIR=<short temp folder>`, `VBILL_TEST=<temp folder>` (icons and backups go there, no questions, no window), `VBILL_PORT=47412`. Run it twice (the second run is an update: a marker file in `_system/data` must survive) and once with `-Uninstall` / `--uninstall`. Linux: in `node:20-bookworm-slim` and in plain `debian:bookworm-slim` (no Node: it must fetch it). Mac: the same three runs of `install.sh` on a real Mac, then open the V-Bill app from Launchpad.
- [ ] **Every changed screen opened in a browser**, light and dark and phone width, and **the screenshots looked at**, not only the test results (an underlined button and a duplicate "Welcome" title were only caught that way).
- [ ] Browser tests that click through the changed features pass.
- [ ] **If device access changed (server.js DEVICE ACCESS, src/utils/deviceAccess.js, selfSignedCert.js, pairPage.js):** `npm run test:unit` covers it by script (device-access-test + device-access-server-test), and `SMOKE_PHONE=1` smoke against a server started with `VBILL_DEVICE_LISTEN=127.0.0.1 VBILL_DEVICE_PORT=<test port>`. Then on a **real Android phone (Chrome), a real iPhone (Safari) and a second computer browser** on the same Wi-Fi as a test copy: scan the QR or paste the copied pairing link, the certificate warning, the security code matches the browser's certificate viewer, wrong PIN refused, right PIN opens the app, make an invoice and its PDF, Remove on the PC cuts it off, untick cuts it off. Windows Firewall question answered "Private".
- [ ] **Mac:** we cannot test on a Mac here, so the [auto] executable check above is the guard. The READ ME FIRST, README and docs explain the first-open "Apple cannot check it" message (Control-click → Open).

## 5. Words users read

- [ ] CHANGELOG and release notes: what changed **in the user's words**, the How to update block, reporters credited by @handle, the next Saturday date.
- [ ] If the updater itself was broken: the manual-download warning at the top.
- [ ] Docs pages updated for every changed screen (`docs-site/pages/`), and **READ ME FIRST.txt, README and the docs troubleshooting page say the same** for any new error message.
- [ ] Every button and menu name in the text **checked against the code** (grep the label).
- [ ] No real customer data, GSTIN, bank details or phone numbers in screenshots or text; use the demo business name **Codegravy Infotech** (fake GSTIN 29ABCDE1234F1ZW, hello@codegravy.example), never an invented shop name.

## 6. Publish

- [ ] Run only **one** build or gate at a time (two at once overwrite each other's files).
- [ ] Secrets scan of the diff, then commit and push to `main`.
- [ ] `gh release create v<ver>` with **one** file named **`V-Bill.zip`**, and the notes. Publishing also starts the **Windows Setup** workflow, which attaches `V-Bill-Windows-Setup.exe` (about 30-40 minutes).
- [ ] Swap the v1.10.44 asset to the new ZIP.
- [ ] `npm run release:winget` and `winget validate --manifest ...`, then (with the maintainer's go-ahead) the winget-pkgs pull request: see packaging/winget/README.md.
- [ ] Wait for the **Windows Setup** workflow to finish, then `gh api repos/kish10n/Bills/releases/latest` shows the new tag, `V-Bill.zip` and `V-Bill-Windows-Setup.exe`; the README download link returns 200.
- [ ] Upload the docs ZIP to the docs host, extract it, and **open the live docs** and click three links (it must say the new version).

## 7. After

- [ ] Reply on every issue that shipped, with how to update, then close it. Issues for next week get the `this-saturday` label and the date.
- [ ] Stop only the test servers **you** started (check the command line and start time; other node processes on this PC are the maintainer's tools).
- [ ] Files for the maintainer go in `release-build/`, never a temp folder.

## Never

- Never bump `package.json` on `main` before the release itself (ERR-057).
- Never zip with PowerShell's `Compress-Archive` (ERR-061).
- Never re-upload a ZIP onto an older release tag (ERR-003).
- Never skip a step because "it is only a small change".
