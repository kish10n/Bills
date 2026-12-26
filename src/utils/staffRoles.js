// Staff logins and roles: shared by the server and the screens (Node-safe).
// Accounts live in data/staff.json; a role map per business lives in that
// business's profile (`roles: { [accountId]: role }`).
export const STAFF_ROLES = ["owner", "cashier", "delivery"];

export const ROLE_LABELS = {
  owner: "Owner",
  cashier: "Cashier",
  delivery: "Delivery",
};

export const ROLE_HELP = {
  owner: "Everything, including settings, purchases, stock and approvals",
  cashier: "Bills, payments and customers. Changes to an issued bill wait for the owner",
  delivery: "Reads everything. Marks bills as ready to dispatch or dispatched",
};

// A name typed on the staff screen: plain text, one line, 40 characters.
export const cleanStaffName = (name) =>
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  String(name || "").replace(/[\x00-\x1f\x7f<>]/g, "").trim().replace(/\s+/g, " ").slice(0, 40);

export const roleOf = (roles, accountId) => {
  const r = roles && typeof roles === "object" ? roles[accountId] : "";
  return STAFF_ROLES.includes(r) ? r : "";
};
