# Spare PC host and another-device access

## Goal

A shop can leave a spare Windows 10/11 PC as the always-on V-Bill host with the books kept locally on it, and open the same books from phones, tablets and other computers on the same Wi-Fi or local network over the app's existing encrypted, paired-only HTTPS access. The "Use on phone or tablet" feature becomes "Use on another device": its card walks the host PC through a numbered setup checklist, any device pairs with a one-time QR code or a copyable pairing link, and the docs explain running the spare PC (moving books, firewall, sign-in after a power cut, sleep, updates, backups, Ubuntu/Docker link). Internal names move from `phone` to `device`/`device-access` with compatibility shims for existing Docker configs, paired devices, certificates, API paths and old docs links.

## Scope and non-goals

In scope:

- Rename the user-visible feature to "Use on another device" / "Pair a device" across the Settings card, gear-menu button, pairing pages, help search, settings index, guide pages, README and docs, allowing computers as paired devices under the existing security model.
- Add an inline numbered host setup checklist inside the Settings card on the host PC: Set PIN, turn device access on, show pairing code/link, pair a device, with live done state.
- Add "Copy pairing link" that copies the same one-time link the QR encodes (`http(s)://<host>:<port>/.../#code=<code>` or `/pair#code=<code>`), valid once for 10 minutes.
- Update the pairing panel steps for both a phone scanning the QR code and a computer browser opening the copied link or typing the address.
- Internal rename: env vars, API routes, data folder, util/component/test files, docs page slug `phone` -> `devices`; keep full compatibility shims (old env fallback, old API aliases, data-folder migration, old docs URL redirect, backup exclusion for both folder names).
- Public docs: rename the `phone` page to `devices`, fix statements that say computers are not supported, add a `#host` section on the Windows install page and link it from related pages, update README and repo docs.
- Move the `todo.text` Later item to Done.

Non-goals:

- No Windows headless/server mode, no auto sign-in, no boot-time Task Scheduler entry or Windows service: the host runs the existing tray app with the existing optional Startup shortcut (`installer/v-bill.iss:97`, `installer/v-bill.iss:119`) and someone signs in after a power cut.
- No change to the security model: same WiFi/LAN private-address checks, Host/Origin checks, one-time pairing code, PIN, per-device cookie, self-signed certificate, ports 47443/47444, never exposed to the internet. Computers are treated as any other paired browser.
- No device cap, no merging or de-duplicating device entries, no per-device permissions, no change to `settings.json` schema.
- No separate host PIN; the existing app lock PIN keeps both jobs.
- No renamed phone-number feature files (`src/utils/phoneClients.js`, `scripts/phone-test.mjs`), CSS classes (`phone-pair*`, `phone-access-body`, `phone-devices`, `phone-address`, `phone-fingerprint`), DOM ids (`section-phone`, `phone-access-switch`), menu module id `phone`/`phoneButton`, cookie name `__Host-vbill_device`, pairing routes `/pair`, `/api/pair`, `/api/pair/info`, or existing section ids on the `devices` docs page.
- No Ubuntu desktop host guide in this pass; the code stays OS-neutral and the guide links the existing Linux/Docker docs.
- No code enforcement of host care (sleep, updates, backups): guide text only.
- No changes to docs-site folder/URL, version numbers, dependencies, `tests/design-baseline/`, historical `docs/KNOWN_ERRORS.md` entries, `CHANGELOG` release entries other than adding an Unreleased entry, or any git write.
- Do not revert or overwrite the uncommitted `stock-channel-posting` changes present in the tree.

## Decisions

| # | Decision | Evidence | Kind | Confidence | Task |
| --- | --- | --- | --- | --- | --- |
| D1 | Generalize the existing opt-in HTTPS paired access to phones, tablets and computers using the same listener, port, certificate, pairing code and PIN; no second server or separate mode. | plan interview 2026-12-19 round 2 Q1; `server.js:2486-2524`; `src/utils/phoneAccess.js:213-236` | fact | high | T1, T2, T3, T6, T7 |
| D2 | The host is a Windows 10/11 PC running the existing tray app and local books; manual sign-in after a power cut, no boot task or auto sign-in; code stays OS-neutral and links Ubuntu/Docker docs. | plan interview 2026-12-19 round 1 Q2, Q4, round 2 Q4; `installer/v-bill.iss:97`, `installer/v-bill.iss:119`, `installer/host/VBill.cs:23-27` | fact | high | T7, T8 |
| D3 | User-facing name is "Use on another device" with button "Pair a device"; docs page slug becomes `devices` and old `phone.html` redirects preserving the hash; page section ids stay. | plan interview 2026-12-19 round 2 Q2, round 4 Q2; `src/components/PhoneAccessSettings.jsx:144`, `docs-site/pages/security.mjs:202-205`, `docs-site/site.mjs:54` | fact | high | T3, T5, T6 |
| D4 | Internal names move to the `device access` bundle: `VBILL_DEVICE_ACCESS`, `VBILL_DEVICE_PORT`, `VBILL_DEVICE_LISTEN`, `VBILL_DEVICE_HOSTS`; `/api/device-access`, `/api/device-access/pairing-code`, `/api/device-access/devices/:id`; `data/device-access`; `src/utils/deviceAccess.js`; `DeviceAccessSettings.jsx`; `DevicePairButton.jsx`; test files `device-access-test.mjs` and `device-access-server-test.mjs`. | plan interview 2026-12-19 round 4 Q2; `server.js:216`, `server.js:2504-2518`, `server.js:2843-2895`, `scripts/build-release-zip.mjs:169` | fact | high | T1, T2, T3 |
| D5 | Compatibility shims: old `VBILL_PHONE_*` env vars accepted as fallback when the new name is empty, old `/api/phone-access*` routes alias the new handlers, `data/phone-access` is renamed to `data/device-access` on first start keeping paired devices and certificate, backup/restore scripts exclude both folder names, old `phone.html` redirects. | plan interview 2026-12-19 round 4 Q3; `server.js:2504`, `server.js:2843-2895`, `release-templates/_system-scripts/backup-unix.sh:22`, `docs-site/build.mjs:69` | inference | high | T2, T6 |
| D6 | The host setup flow is an inline numbered checklist in the renamed Settings card on the host PC (step 1 Set PIN, step 2 Turn on, step 3 Show/copy pairing link, step 4 Pair a device) with live done state; paired devices keep the existing refused message and do not see the checklist. | plan interview 2026-12-19 round 3 Q1; `src/components/PhoneAccessSettings.jsx:144-186` | fact | high | T3 |
| D7 | "Copy pairing link" copies the URL the QR encodes (guide URL when present else HTTPS URL, including `#code=`), with an error toast when the clipboard is unavailable. | plan interview 2026-12-19 round 3 Q2; `server.js:2868-2880`; `src/components/PhoneAccessSettings.jsx:64-72` | inference | high | T3 |
| D8 | Pairing panel steps cover both scanning on a phone and opening the copied link or typing the address on a computer browser. | plan interview 2026-12-19 round 2 Q3; `src/components/PhoneAccessSettings.jsx:90-96` | fact | high | T3, T4 |
| D9 | Pairing rules stay unchanged: unlimited separate device entries, one code at a time, code works once for 10 minutes, per-device token hash, remove cuts one device at once. | plan interview 2026-12-19 round 1 Q3, round 4 Q1; `server.js:2537-2554`; `src/utils/phoneAccess.js:135-170` | fact | high | T2 |
| D10 | One existing app PIN authorizes pairing and locks the app; security model unchanged (same network only, private-address and Host/Origin checks, self-signed certificate warning once, never internet); docs state computers pair the same way. | plan interview 2026-12-19 round 3 Q4, Q5; `src/utils/phoneAccess.js:33-67`; `docs-site/pages/security.mjs:277-280` | fact | high | T4, T6, T7 |
| D11 | Host guide lives in a new `#host` section on the Windows install page and is linked from the devices page, backup move section, help and README; covers moving books, firewall, fixed address, power-cut sign-in, sleep, updates, off-host backups and Ubuntu/Docker link. | plan interview 2026-12-19 round 2 Q5, round 1 Q5; `docs-site/pages/install.mjs:33-39`, `docs-site/pages/install.mjs:177` | fact | high | T7, T8 |
| D12 | Pairing pages (`/pair` and the plain-HTTP guide page) use device wording and mention computer browsers' warning buttons; existing CSP and URL shapes stay. | plan interview 2026-12-19 round 2 Q2, Q3; `src/utils/pairPage.js:16-26`, `src/utils/pairPage.js:74-97`, `src/utils/pairPage.js:139-160` | inference | high | T4 |
| D13 | Help search, settings index, gear menu label and smoke checks move to device wording and `doc="devices"`; `src/utils/helpIndex.json` is regenerated with `npm run help:index`. | plan interview 2026-12-19 round 2 Q2; `src/utils/howTo.js:146`, `src/utils/settingsIndex.js:65`, `src/App.jsx:835`, `scripts/howto-test.mjs:48` | inference | high | T5 |
| D14 | Host care is documentation only; no runtime checks for sleep, update age or backup age. | plan interview 2026-12-19 round 1 Q5; `docs-site/pages/backup.mjs` absent, guide scope in D11 | fact | high | T7 |
| D15 | `todo.text` moves the host item from Later to Done; CHANGELOG gains an `## [Unreleased]` `### Changed` entry; no version bump. | `AGENTS.md` release rules; `todo.text:1-3`, `todo.text:35`, `CHANGELOG.md:10` | inference | medium | DOC2, DOC3 |

## Behavior

The Settings card is titled "Use on another device" and its primary button "Pair a device". On the host PC the card starts with a numbered checklist that reflects live state:

1. **Set the app PIN.** Done when a PIN is set; shows **Set a PIN** when not done.
2. **Turn on device access.** Done when the listener is on.
3. **Show or copy the pairing link.** Done when a one-time pairing code exists; shows **Show pairing code** while on and no code is shown.
4. **Pair a device.** Done when at least one device is paired; explains the phone QR scan and the computer steps (open the copied link, accept the certificate warning once, compare the security code, type the PIN).

A paired device sees the existing refusal message and no checklist. Servers with no screen (`VBILL_DEVICE_ACCESS=1`) hide the checklist and show the always-on notice.

The pairing panel shows the QR code, a **Copy pairing link** button beside **Show a new QR code**, and three steps covering phone and computer browsers. Copy sends the same URL the QR encodes (`guideUrl || httpsUrl`, including `#code=`) with `navigator.clipboard.writeText`. Success shows `Pairing link copied`; failure shows `Could not copy. Select the address and copy it.` The steps name the certificate warning buttons for phone and computer browsers and ask for the app PIN.

Wording map:

- "Use on phone or tablet" -> "Use on another device".
- "Pair a phone or tablet" -> "Pair a device".
- "Open phone settings" -> "Open device settings".
- Phone-only sentences name phones, tablets and computers; connection rules say the same Wi-Fi or local network.
- Pair/guide pages say "Connect this device to your PC" and describe computer warning buttons.
- Settings gear menu label becomes "Pair a device" and its help text covers another device on the same Wi-Fi or network.

## Compatibility

- Env vars: `VBILL_DEVICE_ACCESS`, `VBILL_DEVICE_PORT`, `VBILL_DEVICE_LISTEN`, `VBILL_DEVICE_HOSTS` win when set to non-empty values; otherwise `VBILL_PHONE_ACCESS`, `VBILL_PHONE_PORT`, `VBILL_PHONE_LISTEN`, `VBILL_PHONE_HOSTS` are accepted. Docker compose sets the new keys; the image healthcheck accepts both new and legacy access and port names.
- Routes: `/api/device-access`, `/api/device-access/pairing-code`, `/api/device-access/devices/:id` are canonical; `/api/phone-access` and `/api/phone-access/pairing-code`, `/api/phone-access/devices/:id` call the same handlers. `isPcOnly` treats both path families the same. `/pair`, `/api/pair`, `/api/pair/info` are unchanged.
- Data folder: `data/device-access` is canonical. On start, if it does not exist and `data/phone-access` does, the old folder is renamed to `data/device-access`, keeping paired devices, certificate and key. If both exist, `device-access` is used and the old folder is left untouched. If the rename fails, the server logs a warning and uses `data/phone-access` for that run.
- Backups/restores: both `device-access` and `phone-access` stay excluded from backup ZIPs and restore keep-lists, in `server.js`, the Unix and Windows scripts, and move/update pre-backup scripts.
- Docs: page slug `phone` becomes `devices`; the build writes `phone.html` as a meta-refresh, canonical and hash-preserving JS redirect to `devices.html`, not in page lists, search or sitemap. Existing section ids on the devices page stay so old hashes resolve.

## Verification

Run:

- `npm run lint`
- `npm run build`
- `node scripts/device-access-test.mjs`
- `node scripts/device-access-server-test.mjs`
- `node --test scripts/backup-script-test.mjs`
- `node scripts/howto-test.mjs`
- `node docs-site/build.mjs`
- `npm run help:index`
- `node tests/design-check.mjs --rules`
- `npm run test:unit` before closing

Acceptance checks:

- Utility tests cover both route families in `isPcOnly`, `device-access-off`, and a desktop device label; server tests cover new and legacy env vars and routes, data-folder migration, and backup exclusion.
- Backups and restores keep both folder names out.
- Pair-page assertions cover the new strings and reject old phone-only wording.
- Help index is current and the docs build emits both `devices.html` and the `phone.html` redirect, with no `phone.html` links in docs pages.
- The install page has one `id="host"` section and the built page contains `Run on a spare PC as the always-on host`.
- Design rules pass for all screens.
