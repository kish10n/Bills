# Data protection design spec

**Status:** Approved, built
**Target:** unreleased (after v2.1.0)
**Author:** Codegravy Infotech
**Date:** 2026-12-26

## Problem

Backup copies that leave the computer (the daily copy to the second backup
folder on a USB disk or another drive, and the manual export) are plaintext. A
stolen drive exposes every invoice, client and GSTIN. A silent data problem
noticed more than 30 days after it started has no clean copy to restore from,
because the 30-day rotation has overwritten it. Record writes are renamed into
place atomically but not flushed, so a power cut can lose the last write. And
nothing records the encryption-at-rest decision or tells users that turning on
BitLocker or FileVault is what protects the books themselves.

## Goals

1. Copies of the daily backup sent to the second backup folder are unreadable
   without a passphrase the user sets in Settings → Data & Backups; the
   passphrase is off by default and can be changed or turned off.
2. A restore of a date that exists only as an encrypted copy asks for the
   passphrase and otherwise behaves like any other dated restore.
3. The first daily backup of each month is kept as a checkpoint for 12 months
   and survives both 30-day purges; checkpoints show in the backup list.
4. Record writes (`writeFileAtomic`, `writeBufferAtomic`) are flushed before
   the rename, so they survive power loss, not only a crash.
5. `docs/adr/0001-encryption-at-rest.md` records the decision, and the
   security docs, `SECURITY.md` and the setup guide say plainly that the app
   does not encrypt the live files and how to protect them.

## Non-goals

- No app-level encryption of the live book files, the local 30-day rotation
  inside `data/backups`, the Google Drive JSON upload, or the updater's
  pre-update ZIP.
- No server-side session auth on the API (owned by the Permissions work).
- No runtime detection of BitLocker or FileVault.
- No new dependencies, no version bump, no new docs-site page, no change to
  existing docs section ids.

## Decisions

- **Container.** One `.vbenc` file per date, self-contained: magic `VBENC1`,
  format version 1, 16-byte scrypt salt, scrypt params (`N`, `r`, `p`),
  12-byte GCM nonce, 16-byte auth tag, then AES-256-GCM ciphertext over a
  zlib-deflated length-prefixed stream of the dated folder's files. The header
  is authenticated as AAD. The passphrase alone opens it on any machine.
- **Key storage.** Passphrase → scrypt (N=16384, r=8, p=1) → 32-byte key
  stored in `data/backup-key.json` as `{ salt, params, key }` hex; the
  passphrase itself is never stored. `backup-key.json` is added to
  `NOT_BACKED_UP`, so no backup, extra-folder copy, or restore carries it.
- **Replacement.** With a key file present the extra folder receives only
  `<date>.vbenc` files (never the plaintext folder). Turning encryption on
  replaces today's plaintext extra copy at once, converting that folder on
  the drive directly so the copy is replaced even when the local dated
  folder is gone; older plaintext copies on the drive age out under the
  30-day purge.
- **Passphrase.** Free-form, 8+ characters, off by default. The UI warns
  against reusing the app PIN. Changing it affects future copies only; old
  containers open with the passphrase that made them.
- **Restore.** Prompt for the passphrase only when the date exists only as
  `<date>.vbenc` in the extra folder. Decrypt to a temporary folder under
  `data/backups`, run the existing transactional restore from there, delete
  the temporary folder. A wrong passphrase answers 400 `bad-passphrase`
  (a malformed container answers `bad-container`); the list flags such
  dates `encrypted: true`. The restore prompt skips the pre-restore daily
  backup for an encrypted-only date, so a fresh local copy of today does
  not hide the container.
- **Checkpoints.** A sidecar `<date>.checkpoint` beside the dated folder
  (local and extra), mirroring `<date>.from`. After a daily backup, or a run
  that finds today's backup already made, if no checkpoint exists for the
  current month, today's date is marked. Both 30-day purges skip marked
  dates and do not count them toward the 30. When a 13th checkpoint is
  marked, the oldest checkpoint's local folder and sidecar and its
  extra-folder copy (folder or `.vbenc`, `.from`, `.checkpoint`) are deleted
  in the same code path. The extra folder also keeps only the 12 newest
  marked dates, so a leftover extra marker from an eviction while the drive
  was offline is removed on the next copy.
- **Durability.** `writeFileAtomic` and `writeBufferAtomic` write through an
  open descriptor, `fsync` the file, close, rename, then best-effort `fsync`
  the parent directory (skipped where the platform refuses). Backup copy
  renames stay as they are.
- **UI.** A "Protect backup copies" row inside the Backups card in Settings
  → Data & Backups, styled like the existing rows: status line, passphrase
  entered twice with show/hide, set/change/turn off, and a plain note that a
  copy made with a forgotten passphrase cannot be opened. The backup list
  shows a `checkpoint` badge and marks encrypted-only dates.

## Storage shapes

`data/backup-key.json`:

```json
{ "salt": "<32 hex>", "params": { "N": 16384, "r": 8, "p": 1 }, "key": "<64 hex>" }
```

`.vbenc` layout (all integers big-endian):

| Offset | Bytes | Field |
| --- | --- | --- |
| 0 | 6 | `VBENC1` |
| 6 | 1 | format version (1) |
| 7 | 16 | scrypt salt |
| 23 | 4 | scrypt N |
| 27 | 1 | scrypt r |
| 28 | 1 | scrypt p |
| 29 | 12 | GCM nonce |
| 41 | 16 | GCM auth tag (AAD = bytes 0 to 40) |
| 57 | rest | ciphertext of zlib-deflated records |

Plaintext before deflate: repeated `u32 nameLen, name (UTF-8, `/` separated), u32 dataLen, data`.

## Verification

- `node scripts/backup-encryption-test.mjs` exits 0.
- `node scripts/backup-checkpoint-test.mjs` exits 0.
- `npm run test:unit` exits 0 and `npm run lint` exits 0.
- `npm run build` exits 0 and `node tests/design-check.mjs --rules` exits 0.

## Rollback

Remove `src/utils/backupEncryption.js` and its import in `server.js`, revert
the edits in `server.js` (NOT_BACKED_UP, `writeFileAtomic`,
`writeBufferAtomic`, `copyBackupToExtraFolder`, `runDailyBackup`, backup
list/restore/encryption endpoints), `src/store.js`, `src/components/DailyBackups.jsx`,
new `src/components/BackupEncryptionSettings.jsx`, `src/components/SettingsView.jsx`,
`src/utils/settingsIndex.js`, `eslint.config.js`, the two new test scripts and
their `package.json` entries, the doc updates and the ADR. Copies already
written as `.vbenc` stay on the user's backup drive and can still only be
opened with the passphrase that made them.
