import { describe, expect, it } from 'vitest';
import { confirmedSeats, countActiveBookings } from './bookingCounts.js';

const NOW = Date.parse('2026-12-10T03:00:00Z');
const booking = (status, seatNumbers, holdExpiresAt) => ({ status, seatNumbers, holdExpiresAt });
const minutes = (count) => new Date(NOW + count * 60_000).toISOString();

describe('countActiveBookings', () => {
  it('counts confirmed bookings and their seats', () => {
    const counts = countActiveBookings(
      [booking('CONFIRMED', [1, 2], minutes(-60)), booking('CONFIRMED', [7], null)],
      NOW,
    );
    expect(counts).toEqual({ confirmed: { bookings: 2, seats: 3 }, unpaid: { bookings: 0, seats: 0 } });
  });

  it('counts an unpaid booking whose hold is still running', () => {
    const counts = countActiveBookings([booking('PENDING_PAYMENT', [4, 5], minutes(3))], NOW);
    expect(counts).toEqual({ confirmed: { bookings: 0, seats: 0 }, unpaid: { bookings: 1, seats: 2 } });
  });

  it('does not count an unpaid booking whose hold is over, even before the backend marks it EXPIRED', () => {
    const lapsed = booking('PENDING_PAYMENT', [4], minutes(-1));
    const endsNow = booking('PENDING_PAYMENT', [5], minutes(0)); // booking-service: active only if expiry > now
    const counts = countActiveBookings([lapsed, endsNow, booking('EXPIRED', [6], minutes(-30))], NOW);
    expect(counts.unpaid).toEqual({ bookings: 0, seats: 0 });
  });

  it('does not count cancelled or expired bookings, nor a hold without a valid expiry', () => {
    const counts = countActiveBookings(
      [
        booking('CANCELLED', [1], minutes(5)),
        booking('EXPIRED', [2], minutes(5)),
        booking('PENDING_PAYMENT', [3], null),
      ],
      NOW,
    );
    expect(counts).toEqual({ confirmed: { bookings: 0, seats: 0 }, unpaid: { bookings: 0, seats: 0 } });
  });

  it('gives zero for a trip with no bookings', () => {
    expect(countActiveBookings([], NOW)).toEqual({
      confirmed: { bookings: 0, seats: 0 },
      unpaid: { bookings: 0, seats: 0 },
    });
  });

  it('gives the seats sold (confirmed bookings only) for the trip page', () => {
    const bookings = [
      booking('CONFIRMED', [1, 2], minutes(-60)),
      booking('PENDING_PAYMENT', [3], minutes(3)),
      booking('EXPIRED', [4], minutes(-9)),
      booking('CONFIRMED', [5], minutes(-30)),
    ];
    expect(confirmedSeats(bookings)).toBe(3);
    expect(confirmedSeats([])).toBe(0);
  });
});
