---
status: accepted
date: 2026-12-26
---

# Protect books at rest with OS disk encryption and encrypted backup copies, not app-level encryption of live files

V-Bill keeps its books as plaintext JSON under `APP_HOME` (`data/`,
`Saved Invoices/`, `Trash/`), and the 30-day backup rotation, the optional
second backup folder, and Google Drive uploads are plaintext too. The app's
PINs lock screens only and are documented as such. We decided that the
operating system's full-disk encryption (BitLocker on Windows, FileVault on
macOS) is the primary protection for live data, and that copies sent to the
second backup folder can be encrypted with a passphrase (scrypt-derived key,
AES-256-GCM, one self-contained `.vbenc` container per date). Live book files,
the local 30-day rotation, and Google Drive uploads are **not** encrypted by
the app now.

## Considered options

| Option | Verdict |
| --- | --- |
| OS disk encryption for live files + optional encrypted copy to the second backup folder | **Chosen.** Covers the real threat (theft or disposal of the PC or the backup drive) without changing the storage path. |
| Encrypt live book files in the app | Rejected for now. Every reader, the atomic `writeJSON` path, restore, the upgrade check and the Drive flow would change at once, and a forgotten passphrase would mean total loss of the books for a non-technical user. Revisit when the Permissions work adds server-side sessions: that is the natural point to hold a key on the server. |
| Documentation only (status quo) | Rejected. The stolen-laptop scenario stays unaddressed while data protection is a stated priority. |

## Consequences

- Live files remain readable by anyone who can sign in to the computer's
  account; the docs keep saying so and tell users to turn on BitLocker or
  FileVault.
- A forgotten backup passphrase means the copy made with it cannot be opened;
  the Settings card says so before the first encrypted copy is made.
- The derived key is stored under `data/` and excluded from every backup,
  restore and extra-folder copy (`NOT_BACKED_UP`), so the backup drive never
  carries the key that opens it.
- Revisit when the Permissions work ships or when users ask for encrypted
  books.
