import { api } from './client.js';

/** GET /api/schedule/trips/:tripId -> Trip */
export function getTrip(tripId) {
  return api.get(`/api/schedule/trips/${encodeURIComponent(tripId)}`);
}
