// The signed-in staff member as the screens know them: { id, name, role,
// owner } from GET /api/staff/session, or null when Staff logins is off or
// nobody is signed in. The server is the authority; this only drives what
// the screens show.
export const STAFF_CHANGED_EVENT = 'vbill:staff-changed';

let current = null;

export const getStaffAccount = () => current;

export const setStaffAccount = (account) => {
  const next = account || null;
  if ((current?.id || '') === (next?.id || '') && (current?.role || '') === (next?.role || '') && !!current?.owner === !!next?.owner && (current?.name || '') === (next?.name || '')) return;
  current = next;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STAFF_CHANGED_EVENT, { detail: current }));
  }
};
