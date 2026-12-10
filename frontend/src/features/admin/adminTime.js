import { formatDate, formatTime, isIsoDate } from '../../utils/format.js';

// Admins enter trip times as Phnom Penh wall-clock time (UTC+7 all year, no daylight saving), whatever
// timezone their own computer is in. A <input type="datetime-local"> gives "2026-12-10T07:00" with no
// zone, and schedule-service rejects a time without one, so the offset is added here explicitly.
// The browser's own timezone is never used.

export const PHNOM_PENH_OFFSET = '+07:00';
const OFFSET_MS = 7 * 60 * 60 * 1000;
const INPUT = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

/** "2026-12-10T07:00" (Phnom Penh) -> "2026-12-10T07:00:00+07:00", or null for an empty or impossible value. */
export function phnomPenhInputToIso(value) {
  const match = INPUT.exec(value ?? '');
  if (!match) return null;
  const [, day, hour, minute, second = '00'] = match;
  if (!isIsoDate(day) || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null;
  return `${day}T${hour}:${minute}:${second}${PHNOM_PENH_OFFSET}`;
}

/** A moment as a Phnom Penh datetime-local value, "2026-12-10T07:00" (for the input's min). */
export function toPhnomPenhInput(moment) {
  const ms = typeof moment === 'number' ? moment : Date.parse(moment);
  return new Date(ms + OFFSET_MS).toISOString().slice(0, 16);
}

/** The admin pages' date and time, in Phnom Penh, 24-hour: "Fri, 11 Dec 2026, 08:00". */
export const dayAndTime = (moment) => `${formatDate(moment)}, ${formatTime(moment)}`;

/** One day after or before a YYYY-MM-DD date. */
export function shiftDay(date, days) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}
