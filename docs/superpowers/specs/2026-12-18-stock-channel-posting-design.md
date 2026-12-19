# Stock Channel Posting (Telegram and WhatsApp Community) — Design Spec

**Status:** Approved, in implementation
**Target:** after v2.0.0
**Author:** Codegravy Infotech
**Date:** 2026-12-18

## Goal

Add one global Settings > Features > Stock channels card that posts the current stock product by product to one Telegram channel through the Bot API and to one WhatsApp Community announcement group through a self-hosted `whatsapp-web.js` browser worker on the user's PC. Each in-stock product becomes one message rendered from an editable template, with the product image as the photo and the template as its caption when it fits. A shared schedule posts all in-stock products at clock times while the app runs, and a single Send test post button sends the first in-stock product once to check the setup. The feature works from the Windows Setup install because its bundled Node.js 22 server makes the outbound HTTPS calls; the linked WhatsApp profile and Telegram token stay outside `data/` so backups never carry them.

## Scope and non-goals

In scope:

- Global channel configuration in `APP_HOME/channels.json`, outside `data/`, outside backups and exports.
- Telegram Bot API connection check and posting to one channel, text or photo with caption.
- WhatsApp Community announcement group linking by QR once, target picker from the linked account's admin announcement groups, posting by one message per product, and unlinking.
- Shared schedule with three modes: off, every N hours inside a window, and daily at one or more times; slots follow the PC's local clock and missed slots are skipped.
- Editable plain-text template with `{title}`, `{date}`, `{name}`, `{stock}`, `{unit}` and product images.
- One manual Send test post button that sends the first in-stock product to every configured destination.
- Last-run status, skipped-product notice in the card and `errors.log`, no automatic retries, required WhatsApp risk acknowledgement.
- PC-only channel routes, offline-mode skip for scheduled cycles, Settings search/tab entry, help docs, privacy/security docs, tests.

Non-goals:

- Per-business channel settings, multiple Telegram channels, multiple WhatsApp targets, or per-destination schedules.
- One combined stock digest message; posting is one message per in-stock product.
- Catching up slots missed while the app or PC was off; resuming an interrupted cycle; automatic retry on failure.
- Prices, categories, brands, HSN, or alt units in the template.
- Role-based admin notifications; these wait for the `todo.text` Later item `Staff logins and roles: owner, billing, purchase entry, dispatch; enforced on the server.` The card status and `errors.log` are the notice for now.
- WhatsApp Cloud API, WhatsApp Channels API, hosted workers, separate cloud servers, or bundling Chromium in the installer or ZIP.
- Changing stock save paths, product records, bill posting, or reports.
- Touching `data/` or real books in tests or development, refreshing `tests/design-baseline/*.png`, bumping versions, or any git write.

## Architecture

- `src/utils/channelPosting.js` — pure, browser- and Node-safe helpers: template rendering, title fallback, date and quantity formatting, in-stock filter and sort, per-product post/image rule, schedule validation and due-slot math.
- `src/utils/telegramClient.js` — Node-only Telegram Bot API client: `getMe`, `getChat`, `sendMessage`, `sendPhoto`.
- `src/utils/whatsappWorker.js` — Node-only lazy `whatsapp-web.js` browser worker: QR link, announcement-group target listing, photo/text send, unlink.
- `src/utils/channelServer.js` — Node-only `installChannelPosting(app, ctx)` routes, cycle runner, and `startChannelScheduler(ctx, options)`.
- `src/components/StockChannelsSettings.jsx` — Settings > Features card; API calls go through `src/store.js` helpers.
- `APP_HOME/channels.json` — all channel config, acknowledgement, targets and last status, outside `data/`.
- `APP_HOME/whatsapp-profile` — `LocalAuth` browser session. `APP_HOME/whatsapp-browser` — Puppeteer's Chrome for Testing cache when the PC has neither Edge nor Chrome.

The server keeps one WhatsApp worker per process. `server.js` builds `channelCtx` from existing helpers and passes it to `installChannelPosting` and `startChannelScheduler`.

## Data shape for `channels.json`

```json
{
  "version": 1,
  "title": "",
  "template": "{title}\n{date}\n\n{name} — {stock} {unit}",
  "telegramToken": "",
  "telegramChannelId": "",
  "telegramEnabled": false,
  "whatsappEnabled": false,
  "whatsappRiskAccepted": false,
  "whatsappTarget": null,
  "whatsappTargets": [],
  "whatsappLinked": false,
  "schedule": {
    "mode": "off",
    "intervalHours": 4,
    "startTime": "09:00",
    "endTime": "18:00",
    "dailyTimes": ["09:00"]
  },
  "lastSlotAt": "",
  "status": {
    "running": false,
    "trigger": null,
    "startedAt": "",
    "finishedAt": "",
    "total": 0,
    "processed": 0,
    "sent": { "telegram": 0, "whatsapp": 0 },
    "failed": { "telegram": 0, "whatsapp": 0 },
    "skipped": [],
    "skippedEmpty": false,
    "lastError": "",
    "skippedOfflineAt": ""
  }
}
```

- `whatsappTarget` is `{ id, name }`; `whatsappTargets` is the list from the linked account.
- `GET /api/channels` never returns `telegramToken`; it returns `telegramTokenSet` instead. A blank token on save keeps the saved token; `clearTelegramToken: true` removes it.
- The bot token is stored only in `channels.json` and is never written to `errors.log` or an error message.
- The file is written atomically with the server's `writeJSON`.

## Message and image rules

- One separate message per in-stock product sorted A-Z: products where `trackedStock` is not null and `stockOnHand > 0`. Content is the product name, rounded quantity and unit; no prices. No in-stock product skips the cycle with a skipped status.
- One shared plain-text template for both destinations. Placeholders: `{title}`, `{date}`, `{name}`, `{stock}`, `{unit}`. Default: `{title}\n{date}\n\n{name} — {stock} {unit}`. Unknown braces stay literal. A blank template uses the default. Replacement is single-pass so a product name containing `{unit}` is not expanded again.
- `{title}`: saved custom title trimmed, else the active profile's `businessName` trimmed, else `Stock update`.
- `{date}`: local date formatted `19 Dec 2026` (`en-GB`, day numeric, month short, year numeric).
- `{stock}`: `roundQty(stockOnHand)` with trailing zeros removed.
- `{unit}`: `product.unit` trimmed.
- If the product has a readable stored image, render the template:
  - text up to 1024 characters sends as a photo with the rendered text as caption;
  - text from 1025 to 4096 characters sends as text only;
  - text over 4096 characters skips the product.
- A product with no image sends as text when up to 4096 characters; otherwise it is skipped.
- Each skipped product is recorded in `status.skipped` and in `errors.log` through `logFatal(..., "channels")`.

## Telegram setup and limits

- Bot API HTTPS methods: `getMe`, `getChat`, `sendMessage`, `sendPhoto` against `https://api.telegram.org/bot<token>/<method>` with a 15 s timeout.
- A saved token and one `@username` or numeric channel id identify the target. `getChat` must report `type === "channel"`; otherwise the error is `That chat is not a Telegram channel. Use the channel's @username or numeric id.`
- `Check Telegram` returns `{ ok: true, title, username }` or `{ ok: false, error }`; errors never include the token or request URL.
- Telegram text limit is 4096 characters and photo caption limit is 1024 characters. Telegram rate guidance is about one message per second per chat; the 3-6 second gap between product messages is within it.

## WhatsApp worker, browser source, acknowledgement and rate safeguards

- Self-hosted browser worker using the production dependency `whatsapp-web.js` (Puppeteer) with `LocalAuth` data at `APP_HOME/whatsapp-profile`.
- A headless browser starts only for linking or posting and is destroyed afterwards. It uses the installed system Edge or Chrome via `executablePath` when present; when none is found, Puppeteer downloads Chrome for Testing into `APP_HOME/whatsapp-browser`, never into `data/` or the installer.
- Linking requires a saved acknowledgement (`whatsappRiskAccepted: true`) explaining that WhatsApp may log the linked account out or ban the number and recommending a business or dedicated number.
- `Link WhatsApp` shows a QR code to scan once. After `ready`, the worker lists groups where `chat.isGroup`, `chat.groupMetadata.announce === true`, and the linked account is an admin, mapped to `{ id, name }`. The saved target is `{ id, name }`. `Unlink WhatsApp` removes the saved profile directory and clears the target.
- Posting verifies the linked session and sends through `client.sendMessage(id, ...)` (or a `MessageMedia.fromFilePath` with `{ caption }` for photos). It uses one target, one message per product, a random 3-6 second gap between products, and one attempt per destination with no automatic retry.
- WhatsApp browser automation is unofficial: WhatsApp can log the linked account out or ban the number, and can change WhatsApp Web so a library update is needed. The acknowledgement states this before linking.

## Schedule rules with slot examples

- One shared schedule controls both destinations. `mode` is `off`, `interval` or `daily`.
- `interval`: whole number `intervalHours` from 1 to 24 (non-number values such as `true`, `[2]` or `"2"` are rejected), same-day `startTime` and `endTime` with end after start. Slots are `startTime + k * intervalHours` inside the window, inclusive of a slot at `endTime`.
  - Example: `09:00`-`18:00`, N=2 gives `09:00, 11:00, 13:00, 15:00, 17:00`.
  - Example: `09:00`-`18:00`, N=3 gives `09:00, 12:00, 15:00, 18:00`.
- `daily`: one or more valid, distinct `HH:MM` times, sorted.
- All slots use the PC local clock and anchor to clock times independent of app start. Slots at or before server start or `lastSlotAt` are skipped; times missed while the app or PC was off are not caught up. When a gap spans several slots, only the latest slot at or before now is due and older missed slots are skipped.
- A scheduled cycle runs every in-stock product once. Telegram and WhatsApp are attempted independently per product. A failed product is counted and the cycle continues. If the app stops mid-cycle, remaining products wait for the next slot. No automatic retry.
- A cycle with no in-stock product records `status.skippedEmpty: true` and sends nothing.
- A slot that comes due while Offline mode is on advances `lastSlotAt`, records `Skipped scheduled post: Offline mode is on` in `status.lastError` and the slot in `status.skippedOfflineAt`, and sends nothing.

## API routes

| Method | Path | Behaviour |
| --- | --- | --- |
| GET | `/api/channels` | `{ config, status, whatsapp }`; config omits the token and adds `telegramTokenSet`; syncs a finished link. |
| POST | `/api/channels` | Saves title, template, Telegram fields, enabled flags, WhatsApp target/acknowledgement, schedule; 400 `{ error }` for an invalid schedule; blank token keeps the saved token; returns public config. |
| POST | `/api/channels/telegram/check` | Uses the saved token when the body token is absent; returns `{ ok: true, title, username }` or 400/502 `{ ok: false, error }`. |
| POST | `/api/channels/whatsapp/link` | Requires saved or body `riskAccepted`; otherwise 400 `Tick the acknowledgement first`; starts the worker and returns 202 `{ state }`. |
| POST | `/api/channels/whatsapp/unlink` | Removes the profile, clears target/targets/linked, returns public config. |
| POST | `/api/channels/test` | Send test post: first in-stock product to every configured destination; 400 `No destination configured`, 400 `Nothing in stock to post`, 409 `A post cycle is already running`, else 202 `{ started: true }`; does not change `lastSlotAt`. |
| GET | `/api/channels/status` | `{ status, whatsapp }`; syncs a finished link. |

## PC-only and offline-mode behaviour

- Every `/api/channels` path is PC-only: `isPcOnly` returns true for paths starting `/api/channels`, so a paired phone gets 403 `pc-only`.
- Offline mode skips scheduled cycles and advances that slot without posting; the status records the offline skip.
- The clicked Send test post still runs under Offline mode, matching the app rule that clicked actions still work.

## Filing rules

- `channels.json` and `whatsapp-profile` live in `APP_HOME`, outside `data/`, so daily backups and exports never include the Telegram token or channel setup. Restoring books on another PC leaves channels unconfigured.
- Tests that write use temp books through `VBILL_HOME`, never repository `data/` or real books.

## Tests and verification

- `scripts/stock-channels-test.mjs`: template and fallback rules, image/text boundaries, schedule validation, slot math, missed slots.
- `scripts/stock-channels-server-test.mjs`: Telegram client with stubbed fetch, WhatsApp worker with a temp fake module through `VBILL_WHATSAPP_MODULE`, spawned-server routes and cycle with a temp `VBILL_HOME`, scheduler ticks with injected time.
- `npm run lint`, `npm run test:unit`, `npm run build`, `node tests/design-check.mjs --rules`, `node docs-site/build.mjs`, `npm run help:index`, `node scripts/howto-test.mjs`.

## Decisions

| # | Decision | Evidence | Kind | Confidence | Task |
| --- | --- | --- | --- | --- | --- |
| D1 | A cycle posts one separate message per in-stock product sorted A-Z: products where `trackedStock` is not null and `stockOnHand > 0`; content is product name, rounded quantity and unit; no prices. No in-stock product skips the cycle with a skipped status. | plan interview 2026-12-19 Q1, Q2, Q7; `src/utils.js:894`, `src/utils.js:897`, `src/utils.js:901`, `server.js:1266` | fact | high | T1, T5 |
| D2 | One shared plain-text template is used for Telegram and WhatsApp; placeholders are `{title}`, `{date}`, `{name}`, `{stock}`, `{unit}`; default is `{title}\n{date}\n\n{name} — {stock} {unit}`; unknown braces stay literal; a blank template uses the default. | plan interview 2026-12-19 Q6 | fact | high | T1, T5 |
| D3 | `{title}` is the saved custom title trimmed, else the active profile's `businessName` trimmed, else `Stock update`; `{date}` is the local date formatted `19 Dec 2026`; `{stock}` is `roundQty(stockOnHand)` with trailing zeros removed; `{unit}` is `product.unit` trimmed. | plan interview 2026-12-19 Q3, Q5; `server.js:1106`, `src/utils.js:901`, `src/utils.js:2741` | fact | high | T1 |
| D4 | If the product has a readable stored image, render the template; text up to 1024 characters sends as a photo with caption, text from 1025 to 4096 characters sends as text only, text over 4096 characters skips the product. A product with no image sends as text when up to 4096 characters, otherwise it is skipped. Each skipped product is recorded in status and `errors.log`. | plan interview 2026-12-19 Q1, Q5; `server.js:1275`, `server.js:1360`, `https://core.telegram.org/bots/api` | fact | high | T1, T3, T4, T5 |
| D5 | Telegram uses Bot API HTTPS methods `getMe`, `getChat`, `sendMessage`, and `sendPhoto`; a saved token and one `@username` or numeric channel id identify the target; `getChat` must report `type === "channel"`; the token is stored only in `channels.json` and is never returned by GET or written to `errors.log` or an error message. | plan interview 2026-12-19 Q4, Q9; `https://core.telegram.org/bots/api` | fact | high | T3, T5 |
| D6 | WhatsApp uses the production dependency `whatsapp-web.js` (Puppeteer) with `LocalAuth` data at `APP_HOME/whatsapp-profile`, a headless browser started only for linking or posting and destroyed afterwards, and the installed system Edge or Chrome via `executablePath`; when none is found Puppeteer downloads Chrome for Testing into `APP_HOME/whatsapp-browser`, never into `data/` or the installer. | plan interview 2026-12-19 Q4, Q6; `npm view whatsapp-web.js version dependencies` (1.34.8, puppeteer 24.38.0); `https://docs.wwebjs.dev/authStrategies_LocalAuth.js.html`; `scripts/build-release-zip.mjs:198`; `docs/WINDOWS_SETUP.md:78` | fact | high | T2, T4 |
| D7 | The WhatsApp target is one Community announcement group picked from groups in the linked account where `chat.isGroup`, `chat.groupMetadata.announce` is true and the linked account is an admin; the saved target is `{ id, name }`; posting verifies the linked session and sends through `client.sendMessage(id, ...)`. | plan interview 2026-12-19 Q7, Q8; `https://docs.wwebjs.dev/GroupChat.html`; `https://docs.wwebjs.dev/Client.html` | fact | high | T4, T5, T7 |
| D8 | WhatsApp linking requires a saved acknowledgement (`whatsappRiskAccepted: true`) explaining WhatsApp may ban the linked number and recommending a business or dedicated number; posting uses one target, one message per product, a random 3-6 second gap between products, and one attempt per destination with no retry. | plan interview 2026-12-19 Q4, Q10 | assumption | high | T4, T5, T7 |
| D9 | One shared schedule controls both destinations: `mode` is `off`, `interval` or `daily`; `interval` has whole `intervalHours` at least 1 and same-day `startTime`/`endTime`; slots are `startTime + k*intervalHours` inside the window inclusive; `daily` has one or more distinct `HH:MM` times; all slots use the PC local clock, anchor to clock times independent of app start, and slots at or before server start or `lastSlotAt` are skipped. | plan interview 2026-12-19 Q2, Q8, Q9 | fact | high | T1, T6 |
| D10 | A scheduled cycle runs every in-stock product once; a random 3-6 second pause separates product messages; Telegram and WhatsApp are attempted independently per product; a failed product is counted and the cycle continues; if the app stops mid-cycle remaining products wait for the next slot; no automatic retry. | plan interview 2026-12-19 Q7, Q8 | fact | high | T5 |
| D11 | The card has one manual Send test post button; it sends the first in-stock product A-Z to every configured destination as real messages, does not change schedule slot tracking, and returns 400 when nothing is in stock or no destination is configured, and 409 when a cycle is already running. | plan interview 2026-12-19 Q4, Q9 | fact | high | T5, T7 |
| D12 | All channel settings, targets, acknowledgement and last status live in `APP_HOME/channels.json`; the file is outside `data/` so daily backups and exports never include the Telegram token or channel setup; restoring books on another PC leaves channels unconfigured. | plan interview 2026-12-19 Q13; `server.js:119`, `src/utils/appHome.js:19` | fact | high | T5 |
| D13 | Every `/api/channels` path is PC-only: `isPcOnly` returns true for paths starting `/api/channels`, so a paired phone gets 403 `pc-only`. | `src/utils/phoneAccess.js:177`, `src/utils/phoneAccess.js:245`; plan interview 2026-12-19 Q12 | inference | high | T5 |
| D14 | The UI is a `section-channels` card under Settings > Features after Reminders, with a Settings search entry and help link `settings#stock-channels`; it contains title, template, Telegram fields, WhatsApp acknowledgement/QR/target/unlink controls, schedule controls, Save, Send test post and status. | plan interview 2026-12-19 Q11; `src/utils/settingsIndex.js:21`, `src/components/SettingsView.jsx:56`, `src/components/SettingsView.jsx:1176` | fact | high | T7 |
| D15 | Offline mode skips scheduled cycles and advances that slot without posting; the status records the offline skip; the clicked Send test post still runs, matching the app rule that clicked actions still work. | `src/utils/offlineMode.js:1`, `src/utils/offlineMode.js:12`, `server.js:3723` | inference | high | T5, T6 |
| D16 | The complete internet-use lists are updated together: `docs-site/pages/security.mjs` `#offline-mode` and `#what-it-connects-to`, `docs-site/pages/setup.mjs` Features table and new `#stock-channels` section, and `PrivacyInternet` `USES` rows; `npm run help:index` refreshes `src/utils/helpIndex.json`. | `docs-site/pages/security.mjs:4`, `docs-site/pages/security.mjs:37`, `docs-site/pages/security.mjs:47`, `docs-site/pages/setup.mjs:18`, `src/components/PrivacyInternet.jsx:10`, `AGENTS.md:31` | fact | high | DOC2, DOC3, T8 |
| D17 | `whatsapp-web.js` is a production dependency in `package.json`; the existing lockfile install and release staging install production packages, and no Chromium binary is added to the repo or installer. | plan interview 2026-12-19 Q4; `package.json:113`, `scripts/build-release-zip.mjs:198` | fact | high | T2 |
| D18 | Skipped-product notice now is `status.skipped` in the Settings card plus an `errors.log` line through `logFatal(..., "channels")`; role-based notices are deferred to the existing roles backlog item. | plan interview 2026-12-19 Q1, Q5; `server.js:5187`; `todo.text:31` | fact | high | T5, T7 |
