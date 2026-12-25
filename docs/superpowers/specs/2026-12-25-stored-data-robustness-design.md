# Stored-data robustness design spec

**Status:** Approved, building
**Target:** unreleased (after v2.0.1)
**Author:** Codegravy Infotech
**Date:** 2026-12-25

## Problem

One damaged record takes down whole screens, and the server accepts payload shapes that make that damage possible. `POST /api/bills` checks only that `bill.id` is a string: `payments: [null]`, a non-array `items`, or an impossible date are written to disk as sent. Every reader downstream trusts those fields. `getBillOverpayment` reads `p.mode` on a null entry (the known `todo.text` bug); `paidOn`, `clientAccount`, `onAccountReceipts`, `moneyIn`, `linkedMoneyLines` and `allocatedByReceipt` crash on the same or a non-array `payments`. A non-array `data.items` crashes `productSales`, `serialTrail` and `topProducts`. A product saved with a numeric name 500s `GET /api/products`, and the clients and recurring list endpoints share that comparator. Impossible dates pass range-only checks on backup delete/restore (`2026-02-31`), client opening-balance dates and bank-statement lines, and roll over in the Aging buckets. Two more `todo.text` bugs are the same class of assumption: `restorePrefs` skips a business's copy-only settings, and `uploadPDF` throws on a non-JSON Drive error.

## Goals

1. Readers tolerate wrong-shape stored data: non-array lists read as empty, non-object entries are skipped, so one damaged record never breaks a screen.
2. The server refuses malformed writes with 4xx and writes nothing, so bad shapes stop entering the books.
3. Date gates are calendar-true, and impossible dates count as absent for Aging buckets without rewriting stored records.
4. The four bugs in `todo.text` are fixed and their already-written skipped tests are un-skipped and passing.
5. Existing stored records keep loading; nothing is migrated or rewritten.

## Non-goals

- No negative-quantity money/stock fix, same-bill concurrent lost-update protection, or backup-copy snapshot consistency (Tier 4 of the backlog).
- No migration of stored records; tolerance is on read, validation on write.
- No changes to the already-hardened cash-book, purchase-payment or stock-adjustment validators beyond reusing their patterns.
- No UI changes, no design-baseline changes, no TypeScript, no new dependencies, no version bump.

## Readers

A shared `listOf(value)` helper in `src/utils.js` returns the array's object entries: anything that is not an array reads as `[]`, and null or non-object entries are skipped. `isPlainObject` in the same file is the shared object check. Every reader in the payment class (`getBillOverpayment`, `planCreditApplication`, `getClientCredit`, `paidOn`, `clientAccount`, `unpaidInvoices`, `clientTotalDue`, `onAccountReceipts`, `clientPaymentHistory`, `latestPaymentDate`, `paidTowards`, `paidByText`, `moneyIn`, `daysToPay`, `billInInr`, `linkedMoneyLines`, `allocatedByReceipt`) and the items class (`productSales`, `serialTrail`, `topProducts`, `notSelling`, `statementItems`, `productHistory`) reads its stored list through it. Shapes that used to work are unchanged; wrong shapes now yield empty lists or skipped entries instead of `TypeError`. `linkedMoneyLines` still falls back to `data.payments` when `bill.payments` is missing, but a non-array `bill.payments` reads as empty.

## Writes

`postBillWrites` (used by `POST /api/bills` and `/api/bills/batch`) rejects, with 400 `bad-request`, a bill whose `payments` is present but not an array, a payment entry that is not a plain object, `data` present but not a plain object, `data.items` or `items` present but not an array, or `invoiceDate` present but not a real calendar day. `POST /api/profile` requires a plain object body. `POST /api/products` requires a plain object body, a string `name` when present, and a finite number, numeric string, or blank `stock` (missing, null, empty or whitespace) when present; the value is stored as sent. `POST /api/clients` requires a plain object body and a string `name` when present. `POST /api/recurring` requires a plain object body and a string `clientName` when present. List sorts for products, clients and recurring coerce names with `String(name ?? "")` through one `compareBy(field)` helper, so legacy non-string names cannot 500 a list.

## Dates

The `isIsoDate` pattern becomes one exported `isCalendarDate(value)` in `src/utils.js` (a real `YYYY-MM-DD` calendar day, valid for any four-digit year, leap years included); the local copies in `purchasePayments.js`, `cashBook.js` and `transfers.js` import it. Backup delete and restore use it while keeping the 2000-2100 year range; client `openingBalanceDate` and bank-statement line `date` validate with it on write. `parseCalendarDate` (next to `parseLocalDate`, which is unchanged) gives an invalid date for an impossible ISO day, so `agingRows` treats such a due date as absent (`daysOverdue` 0, current bucket) instead of rolling it into the next month; the stored value is untouched.

## Bug fixes

- `restorePrefs` restores `BIZ_PREFS` from the live business's own copies (`<key>@@<business>`) even when the plain key is absent from `local-prefs.json`, while still letting the browser's existing value win and never taking another business's copy.
- `uploadPDF` reads a Drive error body with `res.json().catch(() => ({}))` like `uploadJSON`, so a non-JSON gateway error throws the readable `Upload failed` message instead of a `SyntaxError`.

## Verification

- `node --test scripts/client-credit-test.mjs scripts/client-ledger-test.mjs scripts/settings-persistence-test.mjs scripts/storage-server-test.mjs scripts/google-drive-test.mjs scripts/bill-stock-server-test.mjs` exits 0.
- `node scripts/stock-test.mjs` and `node scripts/overview-test.mjs` exit 0.
- `npm run lint` exits 0.
- `npm run test:unit` exits 0.
- `docs/KNOWN_ERRORS.md` has an entry for each fixed bug and `todo.text` moves them to Done.

## Rollback

Revert `isPlainObject`, `listOf`, `isCalendarDate` and `parseCalendarDate` in `src/utils.js`, the reader changes in `clientCredit.js`, `clientLedger.js`, `overview.js`, `cashBook.js`, `receiptAlloc.js`, `stock.js`, `productHistory.js`, `fx.js`, the `isCalendarDate` imports in `purchasePayments.js` and `transfers.js`, the validation and sort changes in `server.js`, the `restorePrefs` change in `prefsMirror.js`, the `uploadPDF` change in `googleDrive.js`, the test changes, the spec file, the `KNOWN_ERRORS.md` entries, the `todo.text` move and the `CHANGELOG.md` Unreleased entry. No stored data to roll back.
