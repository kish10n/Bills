# Staff logins and roles design spec

**Status:** Building
**Target:** unreleased (after v2.1.0)
**Author:** Codegravy Infotech
**Date:** 2026-12-26

## Problem

One shared app PIN and one shared key to the books folder means every person
at the counter can change anything: settings, backups, purchases, prices and
already-issued invoices. There is no record of who saved or changed a bill.
Businesses with a cashier and a delivery person need each person to sign in
with their own PIN and only be allowed the work they do.

## Goals

1. A book can turn on **Staff logins** (install-wide, off by default). Before
   it is on, nothing changes.
2. Staff accounts live in one `data/staff.json` (name and hashed PIN); roles
   are set per business in that business's profile.
3. The server enforces the role on every mutating `/api/*` route, on the PC
   and on paired devices alike. Reads stay open.
4. Roles: **Owner**, **Cashier**, **Delivery**. Owners do everything. A
   Cashier issues sales documents, records payments and keeps customers;
   every edit, cancel or delete of a saved (issued) bill becomes a pending
   approval the owner approves or rejects. Delivery can only change a bill's
   dispatch status.
5. Every logged-in financial write records who did it (`by`, `approvedBy`),
   both on the record and in the edit history.
6. The login screen sits after the app PIN (both gates stay); the business
   switcher lists only businesses where the person has a role.

## Non-goals

- No dispatcher screen (the Delivery role plus the dispatch-status route are
  the base for it) and no price-change permission yet.
- No read restrictions: every role may open every screen and report.
- No per-business accounts; the account list is install-wide, roles are per
  business.
- No TypeScript trial; no cloud account, no telemetry.
- No change to the app PIN, pairing, hidden-business PIN or period lock.

## Decisions

- **Roles and capabilities.** Owner: everything. Cashier: bills, receipts,
  clients, debit notes, recurring, number counters, terms templates, saved
  PDFs; non-sales writes (purchases, suppliers, products, stock adjustments,
  productions, expenses, cash book, transfers, bank statements, profiles,
  settings, backups, trash, period lock, device access, staff) are owner-only.
  Delivery: reads everything and may call only the dispatch-status route.
- **Approval queue.** A non-owner (Cashier) write to a bill that already
  exists on disk (an issued bill; drafts live in the browser only) is not
  applied. It is stored in `data/pending-approvals.json` as a proposal
  (`edit` or `delete`) with the stored bill at proposal time. An owner
  approves or rejects from the notification bell (count on the badge). On
  approval the server re-reads the bill; if it no longer matches the stored
  snapshot the proposal is answered `409 approval-stale` and removed, and the
  Cashier proposes again. Reject removes the proposal.
- **Dispatch route.** `POST /api/bills/:id/dispatch-status` changes only
  `dispatchStatus` (one of `not-dispatched`, `ready`, `dispatched`) on a
  saved bill and records `by`. Callable by Owner, Cashier and Delivery.
- **Sessions.** Login is name (picker) + 6 or 8 digit PIN, hashed with the
  same scrypt + timing-safe compare as the app PIN, with its own wrong-try
  limiter (PC and network apart). Sessions are an in-memory map keyed by a
  random token, sent as an HttpOnly `vbill_staff` cookie (`Secure` on the
  HTTPS listener), idle expiry 12 hours; a server restart signs everyone out.
- **Gate order.** The app PIN screen first (when set), then the staff login
  when Staff logins are on and no session is held.
- **Business visibility.** With a session, `GET /api/profiles` returns only
  businesses where that account has a role (hidden ones stay stubs until
  their hide PIN is typed). A user with no role in the active business can
  read but every write is refused with `403 role-denied`.
- **Owner rights and switching.** A person who is Owner in any business is
  treated as Owner everywhere: they see every business, can open any business
  (including one with no roles yet) and manage accounts and roles. Cashier and
  Delivery stay per business and see only businesses where they have a role;
  `POST /api/profile/switch` (`{ id }`) lets them switch between those without
  the right to edit business details.
- **Contract.** Enabling needs at least one account. The first account is
  created as Owner of the active business. Any Owner of the active business
  manages the install-wide account list and that business's role map.
- **Attribution.** Bills, receipts and stock adjustments written by a signed
  in person carry `by: <name>`; approved bills carry `approvedBy`;
  edit-history lines carry `by`; settings meta changes write an edit-history
  line with `by`.
- **Docs.** This spec, `AGENTS.md` Permissions, `todo.text` Later, and the
  changelog are updated with the feature.

## Route roles

Mutating `/api/*` routes when Staff logins is on (`src/utils/staffAccess.js`):

- Open (no session): `/api/staff/login`, `/api/staff/logout`, `/api/lock/verify`, `/api/pair`, `/api/client-errors`, `/api/local-prefs`.
- Any signed-in role: `POST /api/bills/:id/dispatch-status`, `POST /api/profile/switch`, `POST /api/profiles/unlock`; every `GET`.
- Cashier and Owner: bills (`POST /api/bills`, `POST /api/bills/batch`, `DELETE /api/bills/:id`, with edits of saved bills waiting for approval), receipts, clients, debit notes, recurring, counter meta (`increment`/`raise`), terms templates, saved PDFs (`save-pdf`, `saved-pdf/cancel-mark`, `trash-pdf`).
- Owner only: everything else. Products (including the CSV price update), purchases, purchase orders, suppliers, productions, stock adjustments, expenses, cash book, transfers, bank statements, profiles and profile saves, settings meta, number-series rename, period lock, lock set, device access, backups/export/import, trash, channels, control panel, staff accounts and roles.

## Rejected alternatives

- Owner-PIN override at the counter for a Cashier's edit: rejected for a pending-approval queue the owner reviews in the bell (works when the owner is away).
- Whole-bill saves for Delivery: rejected for the narrow dispatch-status route (delivery must not alter amounts or items).
- Per-business accounts or roles inside `staff.json`: rejected for one `staff.json` and roles in each business profile (hidden businesses stay protected).
- Always-on login: rejected for an opt-in install-wide switch.
- Persisting session tokens like device pairings: rejected for in-memory sessions (re-login on restart).

## Storage shapes

`data/staff.json`:

```json
{
  "enabled": true,
  "accounts": [
    { "id": "stf_...", "name": "Asha", "salt": "hex", "hash": "hex", "length": 6 }
  ]
}
```

Role map inside the active business's profile (`data/profile.json`) and its
copy in `data/profiles/<id>.json`:

```json
{ "roles": { "stf_owner": "owner", "stf_cashier": "cashier" } }
```

`data/pending-approvals.json`:

```json
{
  "approvals": [
    {
      "id": "apr_...",
      "billId": "INV-2026-0007",
      "billNumber": "INV-2026-0007",
      "action": "edit",
      "proposedBy": "stf_cashier",
      "proposedByName": "Asha",
      "proposedAt": "2026-12-26T10:00:00.000Z",
      "billBefore": { },
      "billAfter": { }
    }
  ]
}
```

For `delete`, `billAfter` is `null` and `permanent` / `force` record the
delete flags.

## Verification

- `node scripts/staff-roles-server-test.mjs`: accounts, login limiter,
  enablement, per-business roles, role enforcement on writes, dispatch route,
  switcher filtering.
- `node scripts/approval-queue-test.mjs`: Cashier edits/deletes of issued
  bills become pending; approve applies with `approvedBy`; reject leaves the
  bill alone; a bill changed between proposal and approval answers stale.
- `npm run lint`, `npm run build`, `node tests/design-check.mjs --rules`.

## Rollback

Turning Staff logins off keeps the accounts and role maps on file and makes
every route open again, as before the feature. Deleting `data/staff.json`
has the same effect.
