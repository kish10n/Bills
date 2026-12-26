// Logo upload and PDF header sync.
// Run: `node --test scripts/logo-header-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keepsAlpha, logoOutputMime, logoHasOpaqueBackground, drawLogoImage } from '../src/utils/logo.js';
import { applyLiveBusinessHeader, LIVE_HEADER_FIELDS, findLiveBusinessProfile } from '../src/utils/billProfile.js';

test('logo formats with transparency stay PNG', () => {
  for (const type of ['image/png', 'image/webp', 'image/gif', 'image/avif', 'image/svg+xml']) {
    assert.equal(keepsAlpha(type), true, type);
    assert.equal(logoOutputMime(type), 'image/png', type);
  }
  assert.equal(logoOutputMime('image/jpeg'), 'image/jpeg');
  assert.equal(logoOutputMime('image/jpg'), 'image/jpeg');
  assert.equal(logoOutputMime(''), 'image/jpeg');
});

test('only flattened JPEG logos show the re-upload hint', () => {
  assert.equal(logoHasOpaqueBackground('data:image/jpeg;base64,AAAA'), true);
  assert.equal(logoHasOpaqueBackground('data:image/jpg;base64,AAAA'), true);
  assert.equal(logoHasOpaqueBackground('data:image/png;base64,AAAA'), false);
  assert.equal(logoHasOpaqueBackground('data:image/webp;base64,AAAA'), false);
  assert.equal(logoHasOpaqueBackground('data:image/svg+xml;base64,AAAA'), false);
  assert.equal(logoHasOpaqueBackground(''), false);
});

test('transparent uploads are drawn without a white backdrop', () => {
  const calls = [];
  const ctx = {
    fillStyle: '',
    fillRect: () => calls.push('fill'),
    drawImage: () => calls.push('draw'),
  };
  assert.equal(drawLogoImage(ctx, {}, 10, 10, 'image/png'), 'image/png');
  assert.deepEqual(calls, ['draw']);
  calls.length = 0;
  assert.equal(drawLogoImage(ctx, {}, 10, 10, 'image/webp'), 'image/png');
  assert.deepEqual(calls, ['draw']);
  calls.length = 0;
  assert.equal(drawLogoImage(ctx, {}, 10, 10, 'image/jpeg'), 'image/jpeg');
  assert.deepEqual(calls, ['fill', 'draw']);
});

const savedHeader = {
  id: 'biz-1', businessName: 'Old Name', address: 'Old Street', city: 'Old City',
  state: 'Old State', pin: '111111', gstin: '29ABCDE1234F1ZW', pan: 'ABCDE1234F',
  country: 'India', phone: '111',
  email: '<PII type="EMAIL" id="6"/>', drugLicence: 'DL-OLD', logo: 'data:image/jpeg;base64,OLD',
  logoHeight: 40, signature: 'data:image/png;base64,SIG', paymentAccounts: [{ id: 'a1' }],
  bankName: 'Frozen Bank',
};
const liveHeader = {
  id: 'biz-1', businessName: 'New Name', address: 'New Street', city: 'New City',
  state: 'New State', pin: '222222', gstin: '29ABCDE1234F2ZV', pan: 'FGHIJ5678K',
  country: 'United Arab Emirates', phone: '222',
  email: '<PII type="EMAIL" id="7"/>', drugLicence: 'DL-NEW', logo: 'data:image/png;base64,NEW',
  logoHeight: 64, signature: 'data:image/png;base64,NEWSIG', paymentAccounts: [{ id: 'a2' }],
  bankName: 'Live Bank',
};

test('existing bills print the live business header, matched by id', () => {
  const out = applyLiveBusinessHeader(savedHeader, [liveHeader]);
  assert.deepEqual(LIVE_HEADER_FIELDS.map((k) => out[k]), LIVE_HEADER_FIELDS.map((k) => liveHeader[k]));
  assert.equal(out.logo, liveHeader.logo);
  assert.equal(out.signature, savedHeader.signature, 'signature stays frozen');
  assert.equal(out.bankName, savedHeader.bankName, 'bank details stay frozen');
  assert.deepEqual(out.paymentAccounts, savedHeader.paymentAccounts);
});

test('existing bills match by GSTIN or name when ids are missing', () => {
  const noId = { ...savedHeader, id: undefined };
  const liveSameGstin = { ...liveHeader, id: undefined, gstin: savedHeader.gstin };
  assert.equal(applyLiveBusinessHeader(noId, [liveSameGstin]).businessName, 'New Name');
  const noGstin = { id: undefined, gstin: '', businessName: 'Old Name' };
  const liveAddedGstin = { ...liveHeader, id: undefined, gstin: '29ABCDE1234F2ZV', businessName: 'Old Name', address: 'Added GSTIN' };
  assert.equal(applyLiveBusinessHeader(noGstin, [liveAddedGstin]).address, 'Added GSTIN');
  const liveByName = { ...liveHeader, id: undefined, gstin: '', businessName: 'Old Name', address: 'By Name' };
  const noGstin2 = { id: undefined, gstin: '', businessName: 'Old Name' };
  assert.equal(applyLiveBusinessHeader(noGstin2, [liveByName]).address, 'By Name');
});

test('a deleted business falls back to the saved bill header', () => {
  const out = applyLiveBusinessHeader(savedHeader, [{ id: 'other', businessName: 'Other' }]);
  assert.equal(out, savedHeader);
  assert.equal(applyLiveBusinessHeader(savedHeader, []), savedHeader);
});

test('a live profile with the logo removed clears the old logo', () => {
  const out = applyLiveBusinessHeader(savedHeader, [{ ...liveHeader, logo: '' }]);
  assert.equal(out.logo, '');
  assert.equal(out.businessName, 'New Name');
});

test('existing bills resolve the live profile for unrelated profile fields, or fall back', () => {
  assert.equal(findLiveBusinessProfile(savedHeader, [liveHeader]), liveHeader);
  assert.equal(findLiveBusinessProfile(savedHeader, []), null);
});

test('invoice templates never recolour the business logo', () => {
  const preview = readFileSync(new URL('../src/components/InvoicePreview.jsx', import.meta.url), 'utf8');
  assert.equal(/<img\s+src=\{profile\.logo\}[^>]*filter\s*:/.test(preview), false);
  assert.equal(preview.includes('brightness(0) invert(1)'), false);
});

test('logo upload keeps alpha and Settings warns about flattened JPEG logos', () => {
  const settings = readFileSync(new URL('../src/components/SettingsView.jsx', import.meta.url), 'utf8');
  assert.equal(settings.includes("field !== 'logo'"), false);
  assert.ok(settings.includes('drawLogoImage'));
  assert.ok(settings.includes('logoHasOpaqueBackground'));
});

test('single-invoice PDFs resolve the live business header', () => {
  const pdf = readFileSync(new URL('../src/utils/billPdf.js', import.meta.url), 'utf8');
  assert.ok(pdf.includes('applyLiveBusinessHeader'));
});

test('invoice PDF page headers and share captions use the live header profile', () => {
  const gen = readFileSync(new URL('../src/components/InvoiceGenerator.jsx', import.meta.url), 'utf8');
  assert.ok(gen.includes('pdf.text(printProfile.businessName, 8, 6)'));
  assert.ok(gen.includes('invoiceShareMessage(bill, printProfile'));
});
