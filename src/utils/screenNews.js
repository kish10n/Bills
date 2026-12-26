// v1.10.88 - "New on this screen": after an update, the first time a screen
// that changed is opened, a small window lists what is new there
// (components/ScreenNews.jsx). Once per screen per version in this browser,
// never on the first day the app is used (a new user has nothing "new").
//
// EVERY RELEASE: update this file. Set `version` to the new version and write
// 2-5 short bullets for each screen the release changes (plain shop-owner
// words, at most 90 characters, the most useful first). Leave out screens
// that did not change. Keys are the menu ids in App.jsx. A `version` that is
// not the running version shows nothing, so an old list never shows twice.
// (docs/RELEASE_CHECKLIST.md has this step.)
//
// state (localStorage, mirrored by utils/prefsMirror.js):
//   { version: '1.10.88', seen: ['dashboard', ...], off: bool }
// `off` is Settings -> Appearance -> "Show what's new on each screen".

export const SCREEN_NEWS_KEY = 'vbill_screenNews';

export const SCREEN_NEWS = {
  version: '2.1.0',
  screens: {
    dashboard: [
      'New Dispatch status column and filter: pick Ready to dispatch for that list',
      'Payment status is now separate from Dispatch status',
    ],
    clients: [
      'Client invoice lists now show Payment status and Dispatch status separately',
      "Change a bill's Dispatch status from the client's invoice list",
    ],
    products: [
      "Click a bill number in a product's history to open its print preview",
      'Print the bill or download its PDF from that preview',
    ],
  },
};

// Pure: what to show on `screen` now, and the state to save with it.
// null = nothing to do. On the first day the app is used, this version's
// screens all count as seen (items: null), so a new user never gets them.
export const screenNewsDue = (state, screen, { firstDay, today, appVersion }, news = SCREEN_NEWS) => {
  const s = state && typeof state === 'object' && !Array.isArray(state) ? state : {};
  if (s.off || news.version !== appVersion) return null;
  if (!firstDay || firstDay >= today) {
    return s.version === news.version ? null : { items: null, state: { ...s, version: news.version, seen: Object.keys(news.screens) } };
  }
  const seen = s.version === news.version && Array.isArray(s.seen) ? s.seen : [];
  const items = news.screens[screen];
  if (!items?.length || seen.includes(screen)) return null;
  return { items, state: { ...s, version: news.version, seen: [...seen, screen] } };
};

export const readScreenNews = () => {
  try {
    const v = JSON.parse(localStorage.getItem(SCREEN_NEWS_KEY) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch { return {}; }
};
export const writeScreenNews = (v) => { try { localStorage.setItem(SCREEN_NEWS_KEY, JSON.stringify(v)); } catch { /* private mode */ } };

// First day this browser used the app, kept so a new user never sees
// "new on this screen" windows. The date is local, not UTC.
export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const FIRST_DAY_KEY = 'vbill_firstDay';
export const readFirstDay = (now = new Date()) => {
  try {
    const saved = localStorage.getItem(FIRST_DAY_KEY);
    if (saved) return saved;
    const today = localDay(now);
    localStorage.setItem(FIRST_DAY_KEY, today);
    return today;
  } catch { return localDay(now); }
};
export const screenNewsOn = () => !readScreenNews().off;
export const setScreenNewsOn = (on) => { writeScreenNews({ ...readScreenNews(), off: !on }); return on; };
