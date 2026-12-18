# V-Bill Rename — Design Spec

**Status:** Implemented; docs-site folder and URL rename deferred
**Target:** v2.0.0
**Author:** Codegravy Infotech
**Date:** 2026-12-16

## Problem

This fork is now its own product. Every visible string, installer, package name, env var, URL scheme, backup folder and documentation page still says Free GST Billing, credits DiceCodes, points at the upstream GitHub repository, and offers DiceCodes donation links. The Support & About page is mostly a funding and services page for DiceCodes. The in-app update check and the Windows Setup updater fetch the upstream repository, which after a fork would offer users the wrong software.

## Goals

1. The app is V-Bill everywhere a user or an installer can see it, credited to Codegravy Infotech.
2. Technical identifiers use lowercase `vbill` / `v-bill` so paths, env vars, package names and file names stay portable.
3. The Support & About page is a short About page naming the publisher and the upstream project.
4. Update checks and the Windows Setup updater use the fork's releases (kish10n/Bills), never the upstream repository.
5. The repository carries 2.0.0 metadata and a dated CHANGELOG entry with a manual How to update block.
6. The MIT license keeps the original DiceCodes copyright notice and adds the fork's.

## Non-goals

- Fixing `scripts/linux-packaging-test.mjs` on macOS.
- Refreshing `tests/design-baseline/*.png`.
- Removing the Check for Updates UI or the update scripts.
- Publishing releases.
- Changing `docs-site/site.mjs` `folder` or `url`.
- Adding dependencies, or any git write.

## Naming

Human-visible names are `V-Bill` and `Codegravy Infotech`. Technical ids are `vbill`, `v-bill`, `VBILL`.

The replacement map, applied longest token first:

| Old | New |
| --- | --- |
| `Free GST Billing Software` | `V-Bill` |
| `Free GST Billing` | `V-Bill` |
| `Free-GST-Billing` | `V-Bill` |
| `FreeGSTBill Backups` | `V-Bill Backups` |
| `free-gst-billing-software` | `v-bill` |
| `free-gst-billing` | `v-bill` |
| `FREEGSTBILL` | `VBILL` |
| `FreeGSTBilling` | `VBill` |
| `FreeGSTBill` | `VBill` |
| `freegstbill` | `vbill` |
| `FGSB` | `VBILL` |
| `fgsb` | `vbill` |
| `DiceCodes` | `Codegravy Infotech` |

Exceptions: `LICENSE` keeps its DiceCodes copyright line and gains `Copyright (c) 2026 Codegravy Infotech`; the Support page keeps one "based on Free GST Billing by DiceCodes" line; `docs-site/site.mjs` keeps `folder` and `url`; all `IamRamgarhia/Free-GST-Billing-Software` URLs are replaced by `kish10n/Bills` before the name map runs.

Old-brand file paths are renamed with `mv`: `installer/v-bill.iss`, `installer/host/VBill.cs`, `packaging/linux/v-bill`, `packaging/linux/v-bill.desktop`, and the three `release-templates/V-Bill - *` launchers.

No migration layer is added. The new app reads `VBILL_HOME` and `Documents\V-Bill` only. Books are plain JSON with no brand inside, so any folder pointed at still opens.

## Support page

The Support & About page becomes an About page with one card: V-Bill, "Developed by Codegravy Infotech", a "based on Free GST Billing by DiceCodes" line, and a link to the fork repository.

Removed with their components, mounts, scripts, data and tests: the UPI QR card, the supporters card, the "Help without paying" share links, the weekly ask, the Dashboard support nudge, the DiceCodes services card, `supporters.json`, `scripts/add-supporter.mjs`.

## Update checks

`GET /api/check-update` reads the latest release of `kish10n/Bills`, compares its tag with `package.json`, and offers an update only when that release is newer. Offline mode skips the automatic check; the Check for Updates button (`?now=1`) still checks when the user clicks it. `updateWithSetup` downloads `V-Bill-Windows-Setup.exe` from that release and checks it with `src/utils/setupDownload.js` before running it. The Check for Updates button, overlay, notice and settings screens stay unchanged.

Download hints and docs point at `https://github.com/kish10n/Bills/releases` and `https://github.com/kish10n/Bills/releases/latest/download/V-Bill.zip`.

## Release 2.0.0

Version `2.0.0` in `package.json`, `package-lock.json` and `docs-site/site.mjs`. `package.json` name `v-bill`, author `Codegravy Infotech`, repository `https://github.com/kish10n/Bills.git`.

`CHANGELOG.md` gains a top entry `## [2.0.0] - 2026-12-16` with a `### How to update` block carrying `**Current version:** 1.10.89  →  **New version:** 2.0.0`, the `V-Bill.zip` name and the fork releases URL. The existing `## [Unreleased]` section stays below it. Artifact names in release scripts follow the name map: `V-Bill.zip`, `V-Bill-v<version>.zip`, `V-Bill-Mac.dmg`, `V-Bill-Windows-Setup.exe`.

## Follow-up cleanup (2026-12-17)

- The visible fallback app name is `V-Bill` in the sidebar, phone top bar, iOS title, PWA short name, and Linux desktop entry (`GenericName=Billing`).
- Direct credit lines read `Developed by Codegravy Infotech`; the `Based on Free GST Billing by DiceCodes.` attribution and `LICENSE` DiceCodes notice stay.
- New and blank profiles default the Google Drive folder to `V-Bill Invoices`; existing saved folder values and Drive files are not migrated.
- The docs social preview reads `V-Bill` and `GST billing software`; the docs theme storage key is `vbill-docs-theme`.
- `docs-site/site.mjs` `folder` and `url`, `scripts/build-docs-zip.mjs`, `scripts/release-check.mjs`, and `docs/WEEKLY_RELEASES.md` keep `free-gst-software-documentation` and `https://dicecodes.com/free-gst-software-documentation/`; that rename is deferred in `todo.text` under Later.

## Verification

- `npm run lint` reports 0 errors.
- `npm run build` succeeds.
- `node tests/design-check.mjs --rules` exits 0 with every screen marked `✓`.
- Every `test:unit` step exits 0 except `scripts/linux-packaging-test.mjs`, whose macOS-only `/var` vs `/private/var` failure predates this change.
- `grep` for old brand tokens finds only the `LICENSE` line and the Support page's based-on line.
- `node scripts/ci-workflow-test.mjs` and `node docs-site/build.mjs` exit 0.

## Rollback

The name map is invertible: restore the working tree from the base commit (`git checkout` is the user's call), or apply the inverse mapping over the changed files. No data migration exists to undo, and no books were on disk in this checkout.
