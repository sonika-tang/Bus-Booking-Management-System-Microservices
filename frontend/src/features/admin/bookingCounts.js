import { isHoldActive } from '../../utils/booking.js';

// Which bookings on a trip still hold seats, by booking-service's own rules:
//  - CONFIRMED: paid; the seats are kept.
//  - PENDING_PAYMENT whose hold has not run out (holdExpiresAt > now): it can still be paid. booking-service
//    marks lapsed holds EXPIRED every 30 seconds, so one whose hold is already over is not counted.
//  - EXPIRED and CANCELLED hold nothing.

const summarise = (bookings) => ({
  bookings: bookings.length,
  seats: bookings.reduce((total, booking) => total + booking.seatNumbers.length, 0),
});

const confirmed = (bookings) => bookings.filter((booking) => booking.status === 'CONFIRMED');

/** Seats sold on a trip: the seats of its CONFIRMED bookings. */
export const confirmedSeats = (bookings) => summarise(confirmed(bookings)).seats;

/** { confirmed: { bookings, seats }, unpaid: { bookings, seats } } for a trip's booking list at `now`. */
export function countActiveBookings(bookings, now) {
  return {
    confirmed: summarise(confirmed(bookings)),
    unpaid: summarise(bookings.filter((booking) => isHoldActive(booking, now))),
  };
}
