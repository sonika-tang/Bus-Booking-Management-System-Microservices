import { MAX_SEATS } from '../../utils/booking.js';

/**
 * Reads the hand-over from seat selection: /checkout?tripId=<uuid>&seats=14,15.
 * Returns { tripId, seatNumbers } or null if the link is incomplete or invalid.
 */
export function parseCheckoutParams(searchParams) {
  const tripId = searchParams.get('tripId')?.trim();
  const raw = searchParams.get('seats');
  if (!tripId || !raw) return null;
  const seatNumbers = raw.split(',').map((part) => Number(part.trim()));
  const valid =
    seatNumbers.length >= 1 &&
    seatNumbers.length <= MAX_SEATS &&
    seatNumbers.every((seat) => Number.isSafeInteger(seat) && seat >= 1) &&
    new Set(seatNumbers).size === seatNumbers.length;
  return valid ? { tripId, seatNumbers: [...seatNumbers].sort((a, b) => a - b) } : null;
}
