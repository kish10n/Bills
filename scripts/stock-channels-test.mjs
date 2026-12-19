// Stock channel posting pure helpers: template, title/date/quantity, in-stock
// selection and sort, per-product post/image rules, schedule validation and
// due-slot math. Run: `node scripts/stock-channels-test.mjs`
import {
  DEFAULT_TEMPLATE,
  MAX_TEXT,
  MAX_CAPTION,
  renderChannelTemplate,
  channelTitle,
  formatChannelDate,
  formatChannelQty,
  inStockProducts,
  productChannelVars,
  buildProductPost,
  normaliseChannelSchedule,
  dueChannelSlot,
} from '../src/utils/channelPosting.js';

let passed = 0;
let failed = 0;
const ok = (cond, label, extra = '') => {
  if (cond) passed += 1;
  else {
    failed += 1;
    console.log(`  FAIL ${label} ${extra}`);
  }
};
const eq = (actual, expected, label) =>
  ok(actual === expected, label, `(got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`);

// ---- template -------------------------------------------------------------
eq(
  DEFAULT_TEMPLATE,
  '{title}\n{date}\n\n{name} — {stock} {unit}',
  'default template text',
);
const vars = { title: 'Acme Stock', date: '19 Dec 2026', name: 'Sugar', stock: '12', unit: 'kg' };
eq(
  renderChannelTemplate('', vars),
  'Acme Stock\n19 Dec 2026\n\nSugar — 12 kg',
  'blank template uses the default',
);
eq(
  renderChannelTemplate('   ', vars),
  'Acme Stock\n19 Dec 2026\n\nSugar — 12 kg',
  'whitespace-only template uses the default',
);
eq(
  renderChannelTemplate('{name}: {stock}{unit} ({title}, {date})', vars),
  'Sugar: 12kg (Acme Stock, 19 Dec 2026)',
  'all placeholders replaced',
);
eq(
  renderChannelTemplate('{title} {unknown} {name}', vars),
  'Acme Stock {unknown} Sugar',
  'unknown braces stay literal',
);
eq(
  renderChannelTemplate('{name} {unit}', { ...vars, name: '{unit} bag' }),
  '{unit} bag kg',
  'single pass: placeholders inside values are not expanded',
);

// ---- title, date, quantity ------------------------------------------------
eq(channelTitle('  Shop Stock  ', 'Acme'), 'Shop Stock', 'custom title trimmed');
eq(channelTitle('', '  Acme Traders  '), 'Acme Traders', 'falls back to business name');
eq(channelTitle('  ', '  '), 'Stock update', 'falls back to Stock update');
eq(formatChannelDate(new Date(2026, 11, 19, 14, 5)), '19 Dec 2026', 'date format');
eq(formatChannelQty(12), '12', 'whole quantity');
eq(formatChannelQty(12.5), '12.5', 'decimal quantity');
eq(formatChannelQty(12.5), '12.5', 'trailing zeros removed');
eq(formatChannelQty(6356.959999999999), '6356.96', 'rounded to 3 places');
eq(formatChannelQty(0.12345), '0.123', 'three decimal places');

// ---- in-stock products ----------------------------------------------------
const products = [
  { id: '1', name: 'Zinc', stock: 2, unit: 'kg' },
  { id: '2', name: 'Apple', stock: 5, unit: 'box' },
  { id: '3', name: 'Service', kind: 'service', stock: 5, unit: 'hr' },
  { id: '4', name: 'Untracked', stock: '', unit: 'pc' },
  { id: '5', name: 'Empty', stock: 0, unit: 'pc' },
  { id: '6', name: 'Negative', stock: -3, unit: 'pc' },
  { id: '7', name: 'Decimal', stock: 1.25, unit: 'kg' },
];
eq(
  inStockProducts(products).map((p) => p.name).join(','),
  'Apple,Decimal,Zinc',
  'in-stock goods only, sorted A-Z',
);

// ---- per-product post and image rules -------------------------------------
const p = { id: '1', name: 'Sugar', stock: 12, unit: 'kg' };
const pv = productChannelVars(p, { title: 'Acme', date: '19 Dec 2026' });
eq(pv.name, 'Sugar', 'product vars name');
eq(pv.stock, '12', 'product vars stock');
eq(pv.unit, 'kg', 'product vars unit');
eq(pv.title, 'Acme', 'product vars title');
eq(pv.date, '19 Dec 2026', 'product vars date');
eq(productChannelVars({ ...p, unit: '  kg  ' }, {}).unit, 'kg', 'unit trimmed');

const postAt = (length, hasImage) =>
  buildProductPost(p, {
    title: 'Acme',
    date: '19 Dec 2026',
    template: 'x'.repeat(length),
    hasImage,
  });
eq(postAt(MAX_CAPTION, true).mode, 'photo', '1024 chars with image sends photo');
eq(postAt(MAX_CAPTION, true).skipped, null, '1024 chars with image not skipped');
eq(postAt(MAX_CAPTION + 1, true).mode, 'text', '1025 chars with image sends text');
eq(postAt(MAX_TEXT, true).mode, 'text', '4096 chars with image sends text');
eq(postAt(MAX_TEXT, true).skipped, null, '4096 chars with image not skipped');
eq(postAt(MAX_TEXT + 1, true).skipped, 'over-4096', '4097 chars with image skipped');
eq(postAt(MAX_TEXT, false).mode, 'text', '4096 chars without image sends text');
eq(postAt(MAX_TEXT, false).skipped, null, '4096 chars without image not skipped');
eq(postAt(MAX_TEXT + 1, false).skipped, 'over-4096', '4097 chars without image skipped');
const defaultPost = buildProductPost(p, { title: 'Acme', date: '19 Dec 2026', template: '', hasImage: true });
eq(defaultPost.mode, 'photo', 'default template with image is photo');
eq(defaultPost.text, 'Acme\n19 Dec 2026\n\nSugar — 12 kg', 'default template text');

// ---- schedule validation --------------------------------------------------
const sched = (over) => normaliseChannelSchedule({
  mode: 'interval', intervalHours: 2, startTime: '09:00', endTime: '18:00', dailyTimes: ['09:00'], ...over,
});
ok(!!sched({ mode: 'off' }).schedule, 'off schedule accepted');
ok(!!sched({}).schedule, 'valid interval schedule accepted');
ok(sched({}).schedule.intervalHours === 2, 'intervalHours kept');
ok(!!sched({ intervalHours: 0 }).error, 'intervalHours 0 rejected');
ok(!!sched({ intervalHours: 25 }).error, 'intervalHours 25 rejected');
ok(!!sched({ intervalHours: 1.5 }).error, 'fractional intervalHours rejected');
ok(!!sched({ startTime: '18:00', endTime: '18:00' }).error, 'equal start/end rejected');
ok(!!sched({ startTime: '18:00', endTime: '09:00' }).error, 'end before start rejected');
ok(!!sched({ startTime: '9:00' }).error, 'single-digit hour rejected');
ok(!!sched({ endTime: '24:00' }).error, '24:00 rejected');
ok(!!sched({ mode: 'weekly' }).error, 'unknown mode rejected');
ok(!!sched({ mode: 'daily', dailyTimes: ['09:00', '17:30'] }).schedule, 'daily times accepted');
ok(sched({ mode: 'daily', dailyTimes: ['17:30', '09:00'] }).schedule.dailyTimes.join(',') === '09:00,17:30', 'daily times sorted');
ok(!!sched({ mode: 'daily', dailyTimes: [] }).error, 'daily with no times rejected');
ok(!!sched({ mode: 'daily', dailyTimes: ['25:00'] }).error, 'daily invalid time rejected');
ok(!!sched({ mode: 'daily', dailyTimes: ['09:00', '09:00'] }).error, 'daily duplicate times rejected');

// ---- due slot -------------------------------------------------------------
const local = (d, h, m, s = 0) => new Date(2026, 11, d, h, m, s);
const iso = (d, h, m, s = 0) => local(d, h, m, s).toISOString();

const interval2 = sched({ intervalHours: 2 }).schedule;
eq(
  dueChannelSlot({ schedule: interval2, lastSlotAt: '', startedAt: iso(19, 8, 59), now: local(19, 9, 0, 5) }),
  iso(19, 9, 0),
  'interval slot due at 09:00',
);
eq(
  dueChannelSlot({ schedule: interval2, lastSlotAt: iso(19, 8, 0), startedAt: iso(19, 8, 0), now: local(19, 9, 0, 5) }),
  iso(19, 9, 0),
  'lastSlotAt before slot does not block it',
);
eq(
  dueChannelSlot({ schedule: interval2, lastSlotAt: iso(19, 9, 0), startedAt: iso(19, 8, 0), now: local(19, 10, 0) }),
  null,
  'slot already recorded is not due again',
);
eq(
  dueChannelSlot({ schedule: interval2, lastSlotAt: iso(19, 9, 0), startedAt: iso(19, 8, 0), now: local(19, 11, 0, 1) }),
  iso(19, 11, 0),
  'next interval slot due at 11:00',
);
eq(
  dueChannelSlot({ schedule: interval2, lastSlotAt: '', startedAt: iso(19, 17, 30), now: local(19, 20, 0) }),
  null,
  'after the last slot of the day nothing is due before tomorrow',
);
const interval3 = sched({ intervalHours: 3 }).schedule;
eq(
  dueChannelSlot({ schedule: interval3, lastSlotAt: iso(19, 15, 0), startedAt: iso(19, 8, 0), now: local(19, 18, 0, 1) }),
  iso(19, 18, 0),
  'end-inclusive slot at 18:00',
);
eq(
  dueChannelSlot({ schedule: interval2, lastSlotAt: '', startedAt: iso(19, 18, 0), now: local(19, 18, 30) }),
  null,
  'outside the window nothing is due',
);
const daily = sched({ mode: 'daily', dailyTimes: ['09:00', '17:30'] }).schedule;
eq(
  dueChannelSlot({ schedule: daily, lastSlotAt: '', startedAt: iso(19, 8, 0), now: local(19, 9, 0, 1) }),
  iso(19, 9, 0),
  'daily first time due',
);
eq(
  dueChannelSlot({ schedule: daily, lastSlotAt: iso(19, 9, 0), startedAt: iso(19, 8, 0), now: local(19, 12, 0) }),
  null,
  'daily second time not due yet',
);
eq(
  dueChannelSlot({ schedule: daily, lastSlotAt: iso(19, 9, 0), startedAt: iso(19, 8, 0), now: local(19, 17, 30, 1) }),
  iso(19, 17, 30),
  'daily second time due',
);
eq(
  dueChannelSlot({ schedule: daily, lastSlotAt: iso(19, 17, 30), startedAt: iso(19, 8, 0), now: local(20, 9, 0, 1) }),
  iso(20, 9, 0),
  'daily slot rolls over to the next day',
);
eq(
  dueChannelSlot({ schedule: daily, lastSlotAt: '', startedAt: iso(19, 10, 0), now: local(19, 12, 0) }),
  null,
  'morning slot missed before start is skipped',
);
eq(
  dueChannelSlot({ schedule: daily, lastSlotAt: '', startedAt: iso(19, 10, 0), now: local(19, 23, 0) }),
  iso(19, 17, 30),
  'later daily slot after start is due',
);
eq(
  dueChannelSlot({ schedule: sched({ mode: 'off' }).schedule, lastSlotAt: '', startedAt: iso(19, 8, 0), now: local(19, 12, 0) }),
  null,
  'off schedule never due',
);

console.log(`stock-channels-test: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
