// Existing bills re-render their seller header from the live business profile.
// Stored bill JSON is untouched; bank details, buyer details, items, totals and
// terms stay frozen in the bill. If the business was deleted, the saved header
// stays as it was issued.
import { copyOfBusiness } from '../utils.js';

export const LIVE_HEADER_FIELDS = [
  'businessName', 'address', 'city', 'state', 'pin', 'gstin', 'pan', 'country',
  'phone', 'email', 'drugLicence', 'logo', 'logoHeight',
];

const normName = (v) => String(v || '').trim().replace(/\s+/g, ' ').toUpperCase();

export function findLiveBusinessProfile(savedProfile, profiles = [], activeProfile = null) {
  const saved = savedProfile || {};
  const list = Array.isArray(profiles) ? profiles : (profiles ? [profiles] : []);
  if (saved.id) {
    const byId = list.find((p) => p?.id && p.id === saved.id);
    if (byId) return byId;
  }
  const byKey = copyOfBusiness(list, saved);
  if (byKey) return byKey;
  // A business saved before it had a GSTIN (or after it was removed) is still
  // the same business by name while neither side disagrees on a GSTIN.
  const name = normName(saved.businessName);
  if (name) {
    const sameName = list.filter((p) => p && normName(p.businessName) === name && (!saved.gstin || !p.gstin));
    if (sameName.length === 1) return sameName[0];
  }
  if (!activeProfile) return null;
  if (saved.id && activeProfile.id && saved.id === activeProfile.id) return activeProfile;
  return copyOfBusiness([activeProfile], saved) ? activeProfile : null;
}

export function applyLiveBusinessHeader(savedProfile, profiles = [], activeProfile = null) {
  const saved = savedProfile || {};
  const live = findLiveBusinessProfile(saved, profiles, activeProfile);
  if (!live) return saved;
  const out = { ...saved };
  for (const key of LIVE_HEADER_FIELDS) {
    if (key === 'logoHeight') {
      const h = Number(live.logoHeight);
      if (Number.isFinite(h) && h > 0) out.logoHeight = h;
      else delete out.logoHeight;
    } else {
      out[key] = live[key] ?? '';
    }
  }
  return out;
}
