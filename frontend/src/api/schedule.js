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
