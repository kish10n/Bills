# Data consistency design spec

**Status:** Approved, building
**Target:** unreleased (after v2.1.0)
**Author:** Codegravy Infotech
**Date:** 2026-12-26

## Problem

Four gaps remain after the stored-data robustness pass
(`docs/superpowers/specs/2026-12-25-stored-data-robustness-design.md`), the
Tier 4 items it deferred plus the readers it did not reach:

- A line with a negative quantity shows ₹0 because `finiteNonNeg`
  (`src/utils.js:94`) clamps it, while stock moves the other way because
  `baseQty` (`src/utils.js:863`) passes it through. The invoice form clamps at
  input (`clampNonNeg`, `src/components/InvoiceGenerator.jsx:1309`) but the
  server accepts anything: `billShapeProblem` (`server.js:1240-1254`) checks
  list shape and dates, never quantity or rate values. A purchase line has the
  same mirrored mismatch through `purchaseStock.js:48,104`.
- Two devices saving the same bill at once: every write is synchronous in one
  Node process (`postBillWrites`, `server.js:1256`), so no file is torn, but
  the second save wins whole and the first device's payment or edit is lost.
  The behaviour is accidental, not recorded.
- The daily snapshot copies the data folder file-by-file with awaited copies
  (`copyDirAsync` `server.js:5387`, loop `server.js:5630-5642`), so a save
  landing between two awaits makes a dated folder mixing pre-save bills with
  post-save products. The extra-folder copy (`copyBackupToExtraFolder`,
  `server.js:5539`) only copies completed dated folders and inherits whatever
  the daily copy produced; the pre-restore snapshot is synchronous
  (`copyDirRecursive`, `server.js:5817`) and cannot interleave; the manual ZIP
  backup (`makeBackupZip`, `server.js:4814`) runs an external control script
  in a separate process, out of reach of an in-process counter.
- The readers outside the robustness pass still treat a stored list as
  `(x || [])` or `Array.isArray`, which tolerates an absent field but not a
  non-array value or a null entry: `Dashboard.jsx`, `ReceiptForm.jsx`,
  `share.js`, `detailFields.js`, `bankMatch.js`, `balanceSheet.js`,
  `supplierStatement.js`.

## Goals

1. A bill or purchase line with a negative or non-finite `quantity` or `rate`
   is refused with 400 `bad-request` and nothing is written.
2. A negative line already stored in older books counts as quantity 0 for
   every stock and quantity consumer, matching the ₹0 money clamp; nothing is
   migrated or rewritten.
3. A daily backup that overlapped a write is discarded and retried, never
   renamed into place half-consistent; three dirty attempts leave today's
   folder to the hourly retry (`server.js:5663`).
4. Same-bill concurrent saves stay last-write-wins, pinned by a test and
   recorded here as a decision.
5. The remaining readers tolerate wrong-shape stored data: non-array lists
   read empty, non-object entries are skipped.

## Non-goals

- No version check for same-bill concurrent saves. A `rev` check would touch
  every programmatic overwrite path (`src/store.js:781-836`,
  `ReceiptForm.jsx:291-310`) for a rare two-device scenario, and Cashier edits
  of issued bills already wait in the owner's approval queue. Lost updates
  remain possible and are accepted.
- No cross-process lock for the control-panel ZIP script: it snapshots while
  the server runs and a mixed ZIP is still possible. Recorded here as a known
  limitation.
- No change to `copyBackupToExtraFolder`, the pre-restore snapshot, or
  `markMonthlyCheckpoint`.
- No migration of stored records; no UI changes; no KNOWN_ERRORS entries
  (none of these were user-reported); no version bump; no new dependencies.

## Decisions

- **Negative quantities, write side.** `negativeLineProblem(items)` in
  `src/utils.js` rejects a line whose `quantity` or `rate` is present (not
  `undefined`, `null` or `""`) and whose `Number(value)` is not finite or is
  below 0. Present numeric strings still pass (`Number()` coercion). It is
  wired into `billShapeProblem` for `bill.items` and `bill.data.items` (all
  three call sites: `server.js:871`, `server.js:1278`, `server.js:1526`) and
  into `POST /api/purchases` (`server.js:2434`) for `purchase.items`. CSV
  import already reports a refusal per invoice (`salesCsvToBills`,
  `src/utils/bulkCsv.js:272`). No flow writes a negative quantity deliberately:
  credit notes use the type sign (`src/utils.js:853-856`), debit notes flip
  the sign themselves (`debitNotes.js:113`).
- **Negative quantities, read side.** `baseQty` (`src/utils.js:863`) clamps to
  non-negative, mirroring `finiteNonNeg` on the money side. Every quantity
  consumer follows: bill stock via `lineStockParts` (`src/utils.js:876`),
  purchases (`purchaseStock.js:48,104`), debit notes (`debitNotes.js:113`),
  GSTR-1 counts (`gstr1Json.js:288`). Only already-invalid lines change, so
  issued-invoice snapshot math (ERR-059) is untouched.
- **Backup consistency.** `writeFileAtomic`, `writeBufferAtomic` and
  `deleteFile` (when it removes a file; `writeJSON` writes through
  `writeFileAtomic`) bump a module-level `dataGeneration` counter; the restore
  route (`server.js:5734`) bumps once at start because it writes through
  `copyDirRecursive`. `runDailyBackup` (`server.js:5614`) reads the counter
  around the whole copy: when it changed, the `.partial` folder is removed and
  the copy retried, at most 3 attempts; all three dirty logs a warning and
  leaves today's folder uncreated. The `.partial` + rename flow is otherwise
  unchanged. The counter is in memory: a restart mid-copy simply cannot put a
  half copy in place because the `.partial` is removed on the next run.
- **Test seam.** `copyDirAsync` reads `VBILL_TEST_COPY_DELAY` (awaited
  milliseconds per file, 0 when unset), so the regression test makes a write
  land mid-copy deterministically and asserts the dated folder never mixes
  pre-save and post-save data.
- **Remaining readers.** Every stored `payments` / `items` read in
  `share.js`, `detailFields.js`, `bankMatch.js` (including
  `withReceiptPayment`), `balanceSheet.js` (including suppliers'
  `openingPayments`), `supplierStatement.js` and `purchasePayments.js`
  (`purchaseTotal`, `purchaseRcmTax`) goes through `listOf` (`src/utils.js:66`).
  Arrays the code itself builds stay as built.
- **Component readers.** `balanceLeft` (`Dashboard.jsx:91`) moves to
  `src/utils/clientLedger.js` as an exported helper built on `listOf` (money
  rules live in shared helpers, ERR-016); the remaining stored-list reads in
  `Dashboard.jsx` and `ReceiptForm.jsx` convert to `listOf` in place.

## Verification

- `node scripts/stock-test.mjs` exits 0.
- `node --test scripts/bill-stock-server-test.mjs scripts/backup-consistency-test.mjs scripts/storage-server-test.mjs` exits 0 (one server test at a time).
- `node scripts/share-test.mjs`, `node scripts/bank-match-test.mjs`,
  `node --test scripts/supplier-statement-test.mjs`,
  `node --test scripts/balance-sheet-test.mjs`,
  `node --test scripts/business-settings-test.mjs`,
  `node --test scripts/client-ledger-test.mjs` exit 0.
- `npm run lint` exits 0, `npm run test:unit` exits 0,
  `node tests/design-check.mjs --rules` exits 0.

## Rollback

Remove `negativeLineProblem` from `src/utils.js` and its calls in
`billShapeProblem` and `POST /api/purchases`; revert the `baseQty` clamp; remove
`dataGeneration` and the retry wrapper in `runDailyBackup` and the
`VBILL_TEST_COPY_DELAY` read in `copyDirAsync`; revert the `listOf` edits in
`share.js`, `detailFields.js`, `bankMatch.js`, `balanceSheet.js`,
`supplierStatement.js`, `purchasePayments.js`, `Dashboard.jsx`,
`ReceiptForm.jsx`, the extracted `balanceLeft` in `clientLedger.js`, the test
changes, the spec file, the `todo.text` move and the `CHANGELOG.md` entry. No
stored data to roll back.
