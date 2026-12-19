// Small pure helpers: RBI purpose codes and invoice preview sample data.
// Run: `node --test scripts/utils-misc-test.mjs`
import test from 'node:test';
import assert from 'node:assert/strict';
import { PURPOSE_CODES, PURPOSE_CODE_OPTIONS, purposeCodeText } from '../src/utils/purposeCodes.js';
import { DEFAULT_OPTIONS, sampleLines, sampleBuyer } from '../src/utils/invoiceSample.js';

test('purpose codes are well formed, unique and drive the option list', () => {
  assert.ok(PURPOSE_CODES.length >= 10);
  const codes = new Set();
  for (const item of PURPOSE_CODES) {
    assert.match(item.code, /^P\d{4}$/);
    assert.ok(item.label.trim().length > 3);
    assert.equal(codes.has(item.code), false, `duplicate ${item.code}`);
    codes.add(item.code);
  }
  assert.equal(PURPOSE_CODE_OPTIONS.length, PURPOSE_CODES.length);
  assert.deepEqual(PURPOSE_CODE_OPTIONS[0], { value: PURPOSE_CODES[0].code, label: PURPOSE_CODES[0].label });
});

test('purposeCodeText trims, uppercases, labels known codes and leaves unknown text as typed', () => {
  assert.equal(purposeCodeText(' p0802 '), 'P0802 (Software consultancy and implementation)');
  assert.equal(purposeCodeText('P0103'), 'P0103 (Advance receipts against exports (goods))');
  assert.equal(purposeCodeText('x9999'), 'X9999');
  assert.equal(purposeCodeText(''), '');
  assert.equal(purposeCodeText(null), '');
  assert.equal(purposeCodeText(undefined), '');
  assert.equal(purposeCodeText(123), '123');
});

test('sample invoice lines are fresh each call and sample buyer uses the chosen state', () => {
  const lines = sampleLines(18);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].taxPercent, 18);
  assert.equal(lines[1].taxPercent, 18);
  assert.equal(lines[0].name, 'Sample product');
  assert.equal(lines[1].description, '');
  lines[0].quantity = 99;
  lines.push({});
  const again = sampleLines(12);
  assert.equal(again.length, 2);
  assert.equal(again[0].quantity, 2);
  assert.equal(again[0].taxPercent, 12);

  const buyer = sampleBuyer('Delhi');
  assert.equal(buyer.name, 'Sample customer');
  assert.equal(buyer.address, '12 Sample Road');
  assert.equal(buyer.phone, '98765 43210');
  assert.equal(typeof buyer.email, 'string');
  assert.ok(buyer.email.length > 0);
  assert.equal(buyer.state, 'Delhi');
  assert.equal(sampleBuyer().state, '');
  assert.equal(sampleBuyer(null).state, '');
});

test('default invoice options keep the documented baseline', () => {
  assert.equal(DEFAULT_OPTIONS.currency, 'INR');
  assert.equal(DEFAULT_OPTIONS.paperSize, 'a4');
  assert.equal(DEFAULT_OPTIONS.showGST, true);
  assert.equal(DEFAULT_OPTIONS.showRoundOff, true);
  assert.equal(DEFAULT_OPTIONS.invoiceMode, 'goods');
  assert.equal(DEFAULT_OPTIONS.thermalFontSize, 'medium');
  assert.equal(DEFAULT_OPTIONS.tdsCumulativeThisYear, 0);
  assert.equal(DEFAULT_OPTIONS.tcsCumulativeThisYear, 0);
  assert.equal(DEFAULT_OPTIONS.invoiceDiscountBeforeGst, false);
});
