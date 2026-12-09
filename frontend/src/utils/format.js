// All times are shown in Phnom Penh time (the contract stores UTC; trips are local journeys).
export const TIME_ZONE = 'Asia/Phnom_Penh';
const LOCALE = 'en-US';

/** Whole amount with the currency code after it, e.g. "100,000 KHR". */
export function formatMoney(amount, currency = 'KHR') {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—';
  const number = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 }).format(amount);
  return `${number} ${currency}`;
}

/** e.g. "Dec 8, 2026, 8:00 AM" in Phnom Penh time. */
export function formatDateTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(LOCALE, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: TIME_ZONE,
  }).format(date);
}

// --- Trip times (Domnaer design: 24-hour "06:30", "Wed, 9 Dec 2026", "6h 30m", "+1") ---

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Built once: trip lists format many times per render.
const timeFormat = new Intl.DateTimeFormat(LOCALE, {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: TIME_ZONE,
});
const dayFormat = new Intl.DateTimeFormat(LOCALE, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: TIME_ZONE,
});
const isoDayFormat = new Intl.DateTimeFormat(LOCALE, {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: TIME_ZONE,
});

/**
 * A Date from an ISO timestamp, epoch milliseconds or a YYYY-MM-DD calendar day, or null.
 * A calendar day (a search date) means that day in Phnom Penh, so it is read at local noon and
 * never shifts to a neighbouring day in any browser time zone.
 */
function toDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const date =
    typeof value === 'string' && ISO_DATE.test(value) ? new Date(`${value}T12:00:00+07:00`) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parts(format, date) {
  return Object.fromEntries(format.formatToParts(date).map(({ type, value }) => [type, value]));
}

/** Clock time in Phnom Penh, 24-hour: "06:30". */
export function formatTime(value) {
  const date = toDate(value);
  return date ? timeFormat.format(date) : '—';
}

/** Day in Phnom Penh: "Wed, 9 Dec 2026". Accepts a timestamp or a YYYY-MM-DD search date. */
export function formatDate(value) {
  const date = toDate(value);
  if (!date) return '—';
  const { weekday, day, month, year } = parts(dayFormat, date);
  return `${weekday}, ${day} ${month} ${year}`;
}

/** The Phnom Penh calendar day of a moment, as YYYY-MM-DD (the search API's `date`), or null. */
export function phnomPenhDate(value) {
  const date = toDate(value);
  if (!date) return null;
  const { year, month, day } = parts(isoDayFormat, date);
  return `${year}-${month}-${day}`;
}

/** Today in Phnom Penh as YYYY-MM-DD: the earliest date worth searching. */
export function todayInPhnomPenh(now = Date.now()) {
  return phnomPenhDate(now);
}

/** A real calendar day written as YYYY-MM-DD (rejects 2026-02-30 and other formats). */
export function isIsoDate(value) {
  return typeof value === 'string' && ISO_DATE.test(value) && phnomPenhDate(value) === value;
}

/**
 * Journey length: "6h", "6h 30m", "45m". Null when there is no arrival time (it is optional in
 * the contract) or it is not after the departure, so the screen can leave the duration out.
 */
export function formatDuration(departure, arrival) {
  const from = toDate(departure);
  const to = toDate(arrival);
  if (!from || !to) return null;
  const minutes = Math.round((to - from) / 60_000);
  if (minutes <= 0) return null;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest}m`;
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

/** Calendar days between departure and arrival in Phnom Penh: 1 shows as "+1" (overnight trips). */
export function arrivalDayOffset(departure, arrival) {
  const from = phnomPenhDate(departure);
  const to = phnomPenhDate(arrival);
  if (!from || !to) return 0;
  return Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS));
}

/** Milliseconds as m:ss, never negative. */
export function formatCountdown(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatSeats(seatNumbers) {
  return Array.isArray(seatNumbers) ? seatNumbers.join(', ') : '';
}
