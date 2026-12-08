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
