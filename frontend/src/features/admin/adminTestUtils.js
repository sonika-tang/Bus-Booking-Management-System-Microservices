import { http, HttpResponse } from 'msw';
import { server } from '../../mocks/node.js';
import { mockDb } from '../../mocks/db.js';
import { phnomPenhDate } from '../../utils/format.js';

// Helpers shared by the admin tests. They only observe or override the mock backend; the mock's
// own handlers still decide every answer unless a test replaces one on purpose.

export const tripById = (tripId) => mockDb().trips.find((trip) => trip.tripId === tripId);

/** The Phnom Penh day (YYYY-MM-DD) a seeded trip leaves on. */
export const dayOf = (tripId) => phnomPenhDate(tripById(tripId).departureTime);

/** Makes one endpoint answer 503 DEPENDENCY_UNAVAILABLE. */
export function failWith503(method, path) {
  server.use(
    http[method](path, () =>
      HttpResponse.json(
        { error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'schedule-service is not available.', requestId: 'r-1' } },
        { status: 503 },
      ),
    ),
  );
}

// Admin endpoints (public search and trip details are not among them).
const ADMIN_PATH = /^\/api\/(schedule\/(buses|routes|trips)$|schedule\/trips\/[^/]+\/status$|bookings\/trips\/[^/]+$)/;

/** Records "METHOD /path" for every admin request the app sends. Call server.events.removeAllListeners() after. */
export function recordAdminRequests() {
  const requests = [];
  server.events.on('request:start', ({ request }) => {
    const { pathname } = new URL(request.url);
    if (ADMIN_PATH.test(pathname)) requests.push(`${request.method} ${pathname}`);
  });
  return requests;
}

/** Records the JSON body of each `method path` request; the mock handler still answers it. */
export function recordBodies(method, path) {
  const bodies = [];
  server.events.on('request:start', async ({ request }) => {
    if (request.method === method && new URL(request.url).pathname === path) bodies.push(await request.clone().json());
  });
  return bodies;
}

/**
 * Holds every `method path` request until release() is called, then lets the mock handler answer it.
 * Used to check what the page shows (and blocks) while a request is in flight. `only(request)` limits
 * the hold to some requests (the others are answered at once).
 */
export function holdRequests(method, path, { only = () => true } = {}) {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  server.use(
    http[method](path, async ({ request }) => {
      if (only(request)) await gate;
      // Hand over to the normal mock handler (msw tries the next matching handler).
      return undefined;
    }),
  );
  return () => release();
}
