// Display rules for bookings. The Booking service decides every state change; these only decide
// which buttons to offer (the API's answer is always shown if it disagrees).
export const CANCEL_CUTOFF_MS = 2 * 60 * 60 * 1000;

export const MAX_SEATS = 5;

export function isHoldActive(booking, now) {
  return booking.status === 'PENDING_PAYMENT' && Date.parse(booking.holdExpiresAt) > now;
}

/** Pending, and the seats are still held: the passenger can (re)open the KHQR. */
export const canContinuePayment = isHoldActive;

/** Statuses the cancel endpoint may accept; the server checks the hold and the 2-hour cutoff. */
export function canRequestCancel(booking) {
  return booking.status === 'PENDING_PAYMENT' || booking.status === 'CONFIRMED';
}

export function isPastCancelCutoff(booking, now) {
  return booking.status === 'CONFIRMED' && Date.parse(booking.tripSnapshot.departureTime) - now < CANCEL_CUTOFF_MS;
}
