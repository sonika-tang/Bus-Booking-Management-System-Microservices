import { api } from './client.js';

// Route & Schedule service (docs/api-contract/02_Schedule_Service.md). These endpoints are public.

export function searchTrips({ origin, destination, date }) {
  const query = new URLSearchParams({ origin: origin ?? '', destination: destination ?? '', date: date ?? '' });
  return api.get(`/api/schedule/trips/search?${query}`);
}

/** GET /api/schedule/locations -> string[]: every city on a route, sorted (for the search dropdowns). */
export function listLocations() {
  return api.get('/api/schedule/locations');
}

/** GET /api/schedule/trips/:tripId -> Trip */
export function getTrip(tripId) {
  return api.get(`/api/schedule/trips/${encodeURIComponent(tripId)}`);
}

/** GET /api/schedule/buses -> Bus[] ({ busId, name, plateNumber, seatCapacity }), sorted by name */
export function listBuses() {
  return api.get('/api/schedule/buses');
}

/** POST /api/schedule/buses -> Bus. seatCapacity is a whole number from 10 to 60; plateNumber is unique. */
export function createBus({ name, plateNumber, seatCapacity }) {
  return api.post('/api/schedule/buses', { name, plateNumber, seatCapacity });
}

/** GET /api/schedule/routes -> Route[] ({ routeId, origin, destination }), sorted by origin then destination */
export function listRoutes() {
  return api.get('/api/schedule/routes');
}

/** POST /api/schedule/routes -> Route. A duplicate route is reported in details.route. */
export function createRoute({ origin, destination }) {
  return api.post('/api/schedule/routes', { origin, destination });
}

/** GET /api/schedule/trips?date=YYYY-MM-DD -> Trip[]: every trip leaving that Phnom Penh day, any status */
export function listTripsByDate(date) {
  return api.get(`/api/schedule/trips?${new URLSearchParams({ date })}`);
}

/**
 * POST /api/schedule/trips -> Trip. departureTime and arrivalTime must be ISO 8601 with a timezone
 * (see features/admin/adminTime.js); arrivalTime is optional; fare is whole riel.
 */
export function createTrip({ busId, routeId, departureTime, arrivalTime = null, fare }) {
  return api.post('/api/schedule/trips', { busId, routeId, departureTime, arrivalTime, fare });
}

/** PATCH /api/schedule/trips/:tripId/status -> Trip (CANCELLED). Only a SCHEDULED trip can be cancelled (else 409). */
export function cancelTrip(tripId) {
  return api.patch(`/api/schedule/trips/${encodeURIComponent(tripId)}/status`, { status: 'CANCELLED' });
}
