'use strict';
// Phnom Penh is UTC+7 all year (no daylight saving).

const PHNOM_PENH_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

// true for a real calendar date in YYYY-MM-DD form (rejects 2026-02-30).
function isValidDate(value) {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// '2026-12-05' (Phnom Penh day) -> { from: 2026-12-04T17:00:00Z, to: 2026-12-05T17:00:00Z }, `to` exclusive.
function phnomPenhDayRange(date) {
  const [year, month, day] = date.split('-').map(Number);
  const from = new Date(Date.UTC(year, month - 1, day) - PHNOM_PENH_OFFSET_MS);
  return { from, to: new Date(from.getTime() + DAY_MS) };
}

// Contract format: 2026-12-05T01:00:00Z (no milliseconds).
function toIsoUtc(value) {
  return new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// Strict ISO 8601 with a timezone: '2026-12-05T01:00:00Z' or '2026-12-05T08:00:00+07:00'.
// A time without a timezone is rejected, because the server can't know which zone it means.
const ISO_DATETIME_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](\d{2}):(\d{2}))$/;

// Returns a Date cut to whole seconds (MySQL DATETIME keeps no milliseconds), or null.
// Impossible values such as 2026-02-30 or 24:00 are rejected instead of rolling over.
function parseIsoDateTime(value) {
  if (typeof value !== 'string') return null;
  const match = ISO_DATETIME_PATTERN.exec(value);
  if (!match) return null;
  const [, datePart, hour, minute, second = '00', offsetHour = '00', offsetMinute = '00'] = match;
  if (!isValidDate(datePart)) return null;
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null;
  if (Number(offsetHour) > 14 || Number(offsetMinute) > 59) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCMilliseconds(0);
  return date;
}

module.exports = { isValidDate, phnomPenhDayRange, toIsoUtc, parseIsoDateTime };
