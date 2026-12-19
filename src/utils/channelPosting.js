// Stock channel posting pure helpers (browser- and Node-safe): template,
// title/date/quantity, in-stock selection, post/image rule, schedule.
import { trackedStock, stockOnHand, roundQty } from '../utils.js';

export const DEFAULT_TEMPLATE = '{title}\n{date}\n\n{name} — {stock} {unit}';
export const MAX_TEXT = 4096;
export const MAX_CAPTION = 1024;
export const DEFAULT_SCHEDULE = {
  mode: 'off',
  intervalHours: 4,
  startTime: '09:00',
  endTime: '18:00',
  dailyTimes: ['09:00'],
};

const PLACEHOLDER = /\{(title|date|name|stock|unit)\}/g;

export const renderChannelTemplate = (template, vars = {}) => {
  const source = String(template ?? '').trim() ? String(template) : DEFAULT_TEMPLATE;
  return source.replace(PLACEHOLDER, (_, key) => {
    const value = vars?.[key];
    return value === null || value === undefined ? '' : String(value);
  });
};

export const channelTitle = (customTitle, businessName) =>
  String(customTitle ?? '').trim() || String(businessName ?? '').trim() || 'Stock update';

export const formatChannelDate = (date = new Date()) => {
  const d = date instanceof Date ? date : new Date(date);
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
};

export const formatChannelQty = (n) => String(roundQty(Number(n) || 0));

export const inStockProducts = (products = []) =>
  (products || [])
    .filter((p) => trackedStock(p) !== null && stockOnHand(p) > 0)
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

export const productChannelVars = (product, { title = '', date = '' } = {}) => ({
  title,
  date,
  name: String(product?.name ?? ''),
  stock: formatChannelQty(stockOnHand(product)),
  unit: String(product?.unit ?? '').trim(),
});

export const buildProductPost = (product, { title = '', date = '', template = '', hasImage = false } = {}) => {
  const text = renderChannelTemplate(template, productChannelVars(product, { title, date }));
  if (text.length > MAX_TEXT) return { mode: 'text', text, skipped: 'over-4096' };
  if (hasImage && text.length <= MAX_CAPTION) return { mode: 'photo', text, skipped: null };
  return { mode: 'text', text, skipped: null };
};

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const timeMinutes = (value) => {
  const m = TIME_RE.exec(String(value ?? ''));
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
};

export const normaliseChannelSchedule = (input = {}) => {
  const value = input && typeof input === 'object' ? input : {};
  const mode = String(value.mode ?? '').trim();
  if (!['off', 'interval', 'daily'].includes(mode)) {
    return { error: 'Schedule mode must be off, interval or daily' };
  }
  const hours = value.intervalHours;
  const startTime = String(value.startTime ?? '').trim();
  const endTime = String(value.endTime ?? '').trim();
  const rawTimes = Array.isArray(value.dailyTimes) ? value.dailyTimes : [];

  const validHours =
    typeof hours === 'number' && Number.isInteger(hours) && hours >= 1 && hours <= 24;
  const validStart = timeMinutes(startTime) !== null;
  const validEnd = timeMinutes(endTime) !== null;

  if (mode === 'interval') {
    if (!validHours) return { error: 'Hours must be a whole number from 1 to 24' };
    if (!validStart || !validEnd) return { error: 'Start and end time must be HH:MM' };
    if (timeMinutes(endTime) <= timeMinutes(startTime)) {
      return { error: 'End time must be after start time' };
    }
  }

  let dailyTimes = rawTimes
    .map((t) => String(t ?? '').trim())
    .filter((t) => timeMinutes(t) !== null);
  if (mode === 'daily') {
    if (!dailyTimes.length) return { error: 'Add at least one time' };
    if (dailyTimes.length !== rawTimes.length) return { error: 'Times must be HH:MM' };
    if (new Set(dailyTimes).size !== dailyTimes.length) {
      return { error: 'Times must be different' };
    }
  }
  dailyTimes = [...new Set(dailyTimes)].sort();

  return {
    schedule: {
      mode,
      intervalHours: validHours ? hours : DEFAULT_SCHEDULE.intervalHours,
      startTime: validStart ? startTime : DEFAULT_SCHEDULE.startTime,
      endTime: validEnd ? endTime : DEFAULT_SCHEDULE.endTime,
      dailyTimes: dailyTimes.length ? dailyTimes : DEFAULT_SCHEDULE.dailyTimes,
    },
  };
};

const toMs = (value) => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (!value) return NaN;
  return new Date(value).getTime();
};

const slotsForDay = (schedule, date) => {
  const slots = [];
  const y = date.getFullYear();
  const m = date.getMonth();
  const d = date.getDate();
  if (schedule.mode === 'daily') {
    for (const t of schedule.dailyTimes || []) {
      const mins = timeMinutes(t);
      if (mins === null) continue;
      slots.push(new Date(y, m, d, Math.floor(mins / 60), mins % 60, 0, 0));
    }
  } else if (schedule.mode === 'interval') {
    const start = timeMinutes(schedule.startTime);
    const end = timeMinutes(schedule.endTime);
    const step =
      typeof schedule.intervalHours === 'number' &&
      Number.isInteger(schedule.intervalHours) &&
      schedule.intervalHours > 0
        ? schedule.intervalHours * 60
        : NaN;
    if (start === null || end === null || !(step > 0) || end < start) return slots;
    for (let mins = start; mins <= end; mins += step) {
      slots.push(new Date(y, m, d, Math.floor(mins / 60), mins % 60, 0, 0));
    }
  }
  return slots.sort((a, b) => a - b);
};

export const dueChannelSlot = ({ schedule, lastSlotAt = '', startedAt = '', now = new Date() } = {}) => {
  if (!schedule || !['interval', 'daily'].includes(schedule.mode)) return null;
  const nowMs = toMs(now);
  if (!Number.isFinite(nowMs)) return null;
  const afterParts = [toMs(lastSlotAt), toMs(startedAt)].filter((n) => Number.isFinite(n));
  if (!afterParts.length) return null;
  const afterMs = Math.max(...afterParts);
  if (afterMs >= nowMs) return null;

  const after = new Date(afterMs);
  const nowDate = new Date(nowMs);
  if (!slotsForDay(schedule, nowDate).length) return null;
  const day = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  const firstDay = new Date(after.getFullYear(), after.getMonth(), after.getDate());
  while (day >= firstDay) {
    const slots = slotsForDay(schedule, day);
    for (let i = slots.length - 1; i >= 0; i -= 1) {
      const ms = slots[i].getTime();
      if (ms <= nowMs && ms > afterMs) return slots[i].toISOString();
      if (ms <= afterMs) break;
    }
    day.setDate(day.getDate() - 1);
  }
  return null;
};
