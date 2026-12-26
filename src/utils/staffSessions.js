// Staff sessions: an in-memory map of random token -> account. Nothing is
// written to disk, so a server restart signs everyone out and there is no
// stored credential to steal. Idle sessions expire after 12 hours.
// Node-only (imported by server.js); unit tests: scripts/staff-roles-server-test.mjs.
import crypto from "crypto";

export const STAFF_COOKIE = "vbill_staff";
export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;

export function createStaffSessions({ idleMs = SESSION_IDLE_MS, now = Date.now } = {}) {
  const sessions = new Map(); // token -> { accountId, seenAt }
  const prune = () => {
    for (const [token, s] of sessions) if (now() - s.seenAt > idleMs) sessions.delete(token);
  };
  return {
    issue(accountId) {
      prune();
      const token = crypto.randomBytes(32).toString("base64url");
      sessions.set(token, { accountId, seenAt: now() });
      return token;
    },
    get(token) {
      if (!token) return null;
      const s = sessions.get(token);
      if (!s) return null;
      if (now() - s.seenAt > idleMs) {
        sessions.delete(token);
        return null;
      }
      s.seenAt = now();
      return { accountId: s.accountId };
    },
    revoke(token) {
      sessions.delete(token);
    },
    revokeAccount(accountId) {
      for (const [token, s] of sessions) if (s.accountId === accountId) sessions.delete(token);
    },
    clear() {
      sessions.clear();
    },
  };
}

// The cookie is HttpOnly and Strict; Secure rides only on the HTTPS device
// listener (the PC listener is plain http://localhost).
export const staffCookie = (token, secure) =>
  `${STAFF_COOKIE}=${token}; Path=/; Max-Age=${Math.floor(SESSION_IDLE_MS / 1000)}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;

export const clearStaffCookie = (secure) =>
  `${STAFF_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
