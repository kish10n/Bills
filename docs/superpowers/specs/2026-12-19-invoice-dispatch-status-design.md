# Invoice and Bill of Supply Dispatch Status — Design Spec

**Status:** Approved, ready for implementation
**Target:** after v2.1.0
**Author:** Codegravy Infotech
**Date:** 2026-12-19

## Problem

The Dashboard invoice list and the per-client invoice list show one Status column, which is the payment status. There is no way to mark a Tax Invoice, Bill of Supply or Composition bill as waiting to be dispatched, ready to go out, or dispatched, and no ready-to-dispatch list for the shop.

## Goals

1. Add a saved Dispatch status to Tax Invoices, Bills of Supply and Composition bills: Not dispatched, Ready to dispatch or Dispatched.
2. Show it as a new Dispatch status column next to the existing payment column on the Dashboard invoice list and the per-client invoice list, renaming the existing column Payment status.
3. Add a separate Dispatch status filter to the Dashboard list; choosing Ready to dispatch shows the ready-to-dispatch list of those bills.
4. Keep the change manual and isolated: it does not change stock, payments, invoice PDFs, GST returns or reports.

## Non-goals

- Server endpoints, API validation, migrations or changing any other saved bill field.
- Dispatch status on the invoice form, invoice PDF, print, share messages, purchase records, purchase bills, GST returns, CSV import or export, Reports or the purchase register.
- Bulk dispatch actions, automatic dispatch changes, filters on the Clients page, or changing payment status rules.
- Changing sales orders' derived dispatch status, refreshing `tests/design-baseline/*.png`, or adding dependencies.

## Saved field and helper

`src/utils/dispatchStatus.js` is pure and Node-safe and exports:

- `DISPATCH_STATUSES = ['not-dispatched', 'ready', 'dispatched']`
- `DISPATCH_STATUS_LABEL = { 'not-dispatched': 'Not dispatched', ready: 'Ready to dispatch', dispatched: 'Dispatched' }`
- `DISPATCH_STATUS_COLORS` using the app's translucent status style: Not dispatched slate (`rgba(100, 116, 139, 0.16)` / `#64748b`), Ready to dispatch amber (`rgba(245, 158, 11, 0.14)` / `#f59e0b`), Dispatched green (`rgba(5, 150, 105, 0.14)` / `#059669`).
- `isDispatchDoc(bill)` true for `SALES_INVOICE_TYPES` (`tax-invoice`, `bill-of-supply`, `composition`), using `bill.invoiceType || 'tax-invoice'`.
- `dispatchStatusOf(bill)` returns `''` for other document types and for in-scope bills returns the saved `dispatchStatus` when it is one of the three values, otherwise `'not-dispatched'`.
- `withDispatchStatus(bill, status)` returns a copy with `dispatchStatus` set for an in-scope bill and a valid status, otherwise returns the bill unchanged.

The bill JSON keeps `dispatchStatus` at the top level. The server already saves the bill object as received (`{ ...bill, createdAt }`). New bills, duplicates, conversions and CSV imports omit the field, so they read as Not dispatched. Editing an existing saved bill preserves its dispatch status from the latest server copy.

## Dashboard list

In `src/components/Dashboard.jsx`, replace the single Status column with two columns in this order:

- `Payment status` (sort key `paymentStatus`): cancelled documents show the Cancelled badge; sales orders show —; quotations, proformas, delivery challans and credit notes keep the existing Open / Converted / Issued badge; Tax Invoice / Bill of Supply / Composition rows keep the existing payment status dropdown and overdue-days text.
- `Dispatch status` (sort key `dispatchStatus`): Tax Invoice / Bill of Supply / Composition rows show a coloured `.status-select` dropdown with Not dispatched, Ready to dispatch and Dispatched; changing it calls `withDispatchStatus`, saves with `saveBill(updated, { overwrite: true })`, shows the toast `Dispatch status: <label>` and reloads the bills. Cancelled in-scope rows show the stored dispatch state in a disabled dropdown with the title `Undo the cancel from the Dashboard to change it.`. Sales orders show the existing derived dispatch badge, `sent of ordered` progress and document list; quotations, proformas, delivery challans and credit notes show —.

The column picker has two entries, Payment status and Dispatch status, both shown by default. A stored `gst_dashboardColumns` object from before this change that has `status` maps that value to both columns and drops `status`. An old saved sort on `status` is ignored because it is no longer a valid sort key.

## Dashboard filter and ready-to-dispatch list

Add a separate All Dispatch Status select beside the payment status select. The existing select's first option becomes All Payment Status and its aria-label is Payment status; the new select's aria-label is Dispatch status and its options are:

- All Dispatch Status (`all`)
- Not dispatched (`not-dispatched`)
- Ready to dispatch (`ready`)
- Dispatched (`dispatched`)

Picking Ready to dispatch shows only Tax Invoice / Bill of Supply / Composition bills whose dispatch status reads Ready to dispatch: the ready-to-dispatch list. The filter is stored in `gst_dashboardFilters` as `dispatch`, defaults to `all` in `showInvoicesList`, joins named saved filters (old saved filters without `dispatch` read as `all`), appears as `Dispatch: <label>` in the Showing only notice, is reset by the clear button, is part of the filter key that clears tick selection, and is a dependency of the filtered bills calculation.

## Per-client list

In `src/components/ClientsView.jsx`, rename the Status column to Payment status and add a Dispatch status column after it. For Tax Invoice / Bill of Supply / Composition rows the new cell has a coloured `.status-select` dropdown with the three dispatch values; changing it saves the updated bill with overwrite and reloads the client data. Cancelled rows show the saved dispatch state disabled; other document types show —. Payment status behaviour on this page is unchanged and there is no dispatch filter here.

## Save, edit and copy rules

`src/components/InvoiceGenerator.jsx` includes `dispatchStatus` in the saved bill object only when editing an existing saved bill whose type is in scope, reading it with `dispatchStatusOf(serverCopy || editingBill)`. Duplicates (`_isDuplicate`), conversions (`_convertToType`) and new bills do not include the field, so they save as Not dispatched. Cancel, undo-cancel, payment changes and editing other fields keep the stored value. No server, report, PDF or print code changes.

## Verification

- `node --test scripts/dispatch-status-test.mjs` exits 0.
- `npm run lint` exits 0.
- `npm run build` exits 0.
- `node tests/design-check.mjs --rules` exits 0.
- `node docs-site/build.mjs` exits 0 and `node scripts/howto-test.mjs` exits 0 after `npm run help:index`.
- `npm run test:unit` exits 0.

## Rollback

Remove `src/utils/dispatchStatus.js`, `scripts/dispatch-status-test.mjs`, the `test:unit` entry, the two-column and filter changes in `Dashboard.jsx` and `listPrefs.js`, the two-column change in `ClientsView.jsx`, the `dispatchStatus` preservation in `InvoiceGenerator.jsx`, the new help sections and refreshed help index, and the backlog entry move. Saved `dispatchStatus` fields on bills are harmless and remain readable by old versions.
