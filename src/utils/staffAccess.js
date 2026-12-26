// Which mutating /api/* routes each staff role may call. Pure and Node-safe;
// server.js is the only caller that enforces it. The path is the route path
// as Express matches it: %-decoded, lower case, no doubled or trailing slash.
import { STAFF_ROLES } from "./staffRoles.js";

// Writes that need no staff session even when Staff logins are on: signing
// in and out, the app-PIN check before the login screen, pairing a device
// (the device gate handles its own PIN), the browser's help with its own
// errors and its local display preferences.
const OPEN_WRITES = new Set([
  "/api/staff/login",
  "/api/staff/logout",
  "/api/lock/verify",
  "/api/pair",
  "/api/client-errors",
  "/api/local-prefs",
]);

const DISPATCH_ROUTE = /^\/api\/bills\/[^/]+\/dispatch-status$/;

// Cashier: sales documents, payments, customers, counters, terms templates,
// saved PDFs. Non-sales writes stay owner-only.
const CASHIER_WRITES = [
  [/^\/api\/bills$/, "POST"],
  [/^\/api\/bills\/batch$/, "POST"],
  [/^\/api\/bills\/[^/]+$/, "DELETE"],
  [/^\/api\/receipts$/, "POST"],
  [/^\/api\/receipts\/[^/]+$/, "DELETE"],
  [/^\/api\/clients$/, "POST"],
  [/^\/api\/clients\/[^/]+$/, "DELETE"],
  [/^\/api\/debit-notes$/, "POST"],
  [/^\/api\/debit-notes\/[^/]+$/, "DELETE"],
  [/^\/api\/recurring$/, "POST"],
  [/^\/api\/recurring\/[^/]+$/, "DELETE"],
  [/^\/api\/recurring\/[^/]+\/generate$/, "POST"],
  [/^\/api\/templates$/, "POST"],
  [/^\/api\/templates\/[^/]+$/, "DELETE"],
  [/^\/api\/meta\/[^/]+\/increment$/, "POST"],
  [/^\/api\/meta\/[^/]+\/raise$/, "POST"],
  [/^\/api\/save-pdf$/, "POST"],
  [/^\/api\/saved-pdf\/cancel-mark$/, "POST"],
  [/^\/api\/trash-pdf$/, "POST"],
];

export const normalizeStaffPath = (p) => {
  try {
    return decodeURIComponent(String(p || ""))
      .toLowerCase()
      .replace(/\/+/g, "/")
      .replace(/(.)\/$/, "$1");
  } catch {
    return "";
  }
};

export const isOpenStaffWrite = (path) => OPEN_WRITES.has(normalizeStaffPath(path));

// true when `role` may call this mutating route. `path` must already be
// normalized (normalizeStaffPath) and `method` upper case.
export function canStaffWrite(role, method, path) {
  if (!STAFF_ROLES.includes(role)) return false;
  if (role === "owner") return true;
  const m = String(method || "").toUpperCase();
  const p = String(path || "");
  if (isOpenStaffWrite(p)) return true;
  if (
    m === "POST" &&
    (DISPATCH_ROUTE.test(p) ||
      p === "/api/profile/switch" ||
      p === "/api/profiles/unlock")
  )
    return true;
  if (role !== "cashier") return false;
  return CASHIER_WRITES.some(([re, verb]) => verb === m && re.test(p));
}

// A short reason for the refusal, in the screen's words.
export const roleDeniedMessage = (role) =>
  role
    ? "Your role does not allow this action. Ask the owner of this business."
    : "You have no role in this business. Ask the owner to add you to it.";
