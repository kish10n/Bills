// Pending owner approvals for a Cashier's writes to an already-issued bill.
// Pure and Node-safe: server.js stores the list in data/pending-approvals.json.
export const APPROVAL_ACTIONS = ["edit", "delete"];

// Key-sorted JSON so two stored records compare equal regardless of the order
// their keys were written in.
export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export const sameBillRecord = (a, b) =>
  !!a && !!b && stableStringify(a) === stableStringify(b);

export const validApproval = (a) =>
  !!a &&
  typeof a === "object" &&
  typeof a.id === "string" &&
  a.id !== "" &&
  typeof a.billId === "string" &&
  a.billId !== "" &&
  APPROVAL_ACTIONS.includes(a.action) &&
  !!a.billBefore &&
  typeof a.billBefore === "object" &&
  (a.action === "delete" || (!!a.billAfter && typeof a.billAfter === "object"));
