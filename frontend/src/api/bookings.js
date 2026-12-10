import { api } from './client.js';

// Booking & Ticket service (docs/api-contract/03_Booking_Service.md).
const id = (value) => encodeURIComponent(value);

/** GET /api/bookings/trips/:tripId/availability -> { tripId, seatCapacity, availableSeats, unavailableSeats } */
export function getAvailability(tripId) {
  return api.get(`/api/bookings/trips/${id(tripId)}/availability`);
}

/** POST /api/bookings -> Booking (PENDING_PAYMENT). The server calculates the amount. */
export function createBooking({ tripId, seatNumbers }) {
  return api.post('/api/bookings', { tripId, seatNumbers });
}

/** GET /api/bookings -> the signed-in passenger's bookings, newest first */
export function listMyBookings() {
  return api.get('/api/bookings');
}

/** GET /api/bookings/:bookingId -> Booking (404 for someone else's) */
export function getBooking(bookingId) {
  return api.get(`/api/bookings/${id(bookingId)}`);
}

/** PATCH /api/bookings/:bookingId/cancel (no body) -> Booking (CANCELLED) */
export function cancelBooking(bookingId) {
  return api.patch(`/api/bookings/${id(bookingId)}/cancel`);
}

/** GET /api/bookings/trips/:tripId (ADMIN) -> every Booking on the trip, any status, newest first */
export function listTripBookings(tripId) {
  return api.get(`/api/bookings/trips/${id(tripId)}`);
}
