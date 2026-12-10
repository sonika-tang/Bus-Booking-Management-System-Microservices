import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../mocks/node.js';
import { mockDb } from '../mocks/db.js';
import { MOCK_BUS_IDS, MOCK_ROUTE_IDS, MOCK_TRIP_IDS } from '../mocks/fixtures.js';
import { signInAs } from '../test/auth.js';
import {
  cancelTrip,
  createBus,
  createRoute,
  createTrip,
  listBuses,
  listLocations,
  listRoutes,
  listTripsByDate,
  searchTrips,
} from './schedule.js';
import { createBooking, listTripBookings } from './bookings.js';
import { phnomPenhDate } from '../utils/format.js';

const fail = (promise) =>
  promise.then(
    () => {
      throw new Error('expected the request to fail');
    },
    (error) => error,
  );

const HOUR = 60 * 60 * 1000;
const future = (hours) => new Date(Date.now() + hours * HOUR).toISOString().replace(/\.\d{3}Z$/, 'Z');

describe('admin endpoints: authorization', () => {
  const calls = [
    ['listBuses', () => listBuses()],
    ['createBus', () => createBus({ name: 'X', plateNumber: 'X-1', seatCapacity: 20 })],
    ['listRoutes', () => listRoutes()],
    ['createRoute', () => createRoute({ origin: 'A', destination: 'B' })],
    ['listTripsByDate', () => listTripsByDate('2026-12-10')],
    ['cancelTrip', () => cancelTrip(MOCK_TRIP_IDS.siemReap)],
    ['listTripBookings', () => listTripBookings(MOCK_TRIP_IDS.siemReap)],
  ];

  it.each(calls)('%s: 401 without a token', async (_name, call) => {
    expect(await fail(call())).toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
  });

  it.each(calls)('%s: 403 for a passenger', async (_name, call) => {
    signInAs('passenger');
    expect(await fail(call())).toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  it('sends the admin token as a Bearer header', async () => {
    signInAs('admin');
    let authorization;
    server.use(
      http.get('*/api/schedule/buses', ({ request }) => {
        authorization = request.headers.get('authorization');
        return HttpResponse.json({ data: [] });
      }),
    );
    await listBuses();
    expect(authorization).toMatch(/^Bearer .+/);
  });
});

describe('buses', () => {
  it('lists the seeded buses sorted by name', async () => {
    signInAs('admin');
    const buses = await listBuses();
    expect(buses.map((bus) => bus.name)).toEqual(['Coastal 02', 'Express 01', 'Night Liner']);
    expect(buses[0]).toEqual({
      busId: MOCK_BUS_IDS.coastal,
      name: 'Coastal 02',
      plateNumber: '2B-5678',
      seatCapacity: 30,
    });
  });

  it('creates a bus and trims text', async () => {
    signInAs('admin');
    const bus = await createBus({ name: '  Sky 05 ', plateNumber: '3A-0001', seatCapacity: 45 });
    expect(bus).toEqual({ busId: expect.any(String), name: 'Sky 05', plateNumber: '3A-0001', seatCapacity: 45 });
    expect(await listBuses()).toContainEqual(bus);
  });

  it('reports every bad field and a duplicate plate (any case)', async () => {
    signInAs('admin');
    expect(await fail(createBus({ name: '', plateNumber: '', seatCapacity: 9 }))).toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      details: {
        name: expect.any(String),
        plateNumber: expect.any(String),
        seatCapacity: 'Must be a whole number from 10 to 60.',
      },
    });
    expect(await fail(createBus({ name: 'Copy', plateNumber: '2a-1234', seatCapacity: 40 }))).toMatchObject({
      details: { plateNumber: 'Already in use.' },
    });
  });
});

describe('routes', () => {
  it('creates a route whose cities become search locations', async () => {
    signInAs('admin');
    const route = await createRoute({ origin: 'Phnom Penh', destination: 'Kep' });
    expect(route).toEqual({ routeId: expect.any(String), origin: 'Phnom Penh', destination: 'Kep' });
    expect(await listRoutes()).toContainEqual(route);
    expect(await listLocations()).toContain('Kep');
  });

  it('refuses the same city twice and a duplicate route', async () => {
    signInAs('admin');
    expect(await fail(createRoute({ origin: 'Kampot', destination: 'kampot' }))).toMatchObject({
      details: { destination: 'Must be different from origin.' },
    });
    expect(await fail(createRoute({ origin: 'phnom penh', destination: 'SIEM REAP' }))).toMatchObject({
      status: 400,
      details: { route: 'This route already exists.' },
    });
  });
});

describe('trips', () => {
  it('lists every trip on a Phnom Penh day, cancelled ones included', async () => {
    signInAs('admin');
    const cancelled = mockDb().trips.find((trip) => trip.tripId === MOCK_TRIP_IDS.cancelled);
    const trips = await listTripsByDate(phnomPenhDate(cancelled.departureTime));
    expect(trips.map((trip) => trip.tripId)).toEqual(
      expect.arrayContaining([MOCK_TRIP_IDS.cancelled, MOCK_TRIP_IDS.siemReap]),
    );
    expect(await fail(listTripsByDate('2026-02-30'))).toMatchObject({ details: { date: 'Required, YYYY-MM-DD.' } });
  });

  it('creates a trip that passengers then find in search', async () => {
    signInAs('admin');
    // 07:00 Phnom Penh on 2030-01-15 is 00:00 UTC.
    const trip = await createTrip({
      busId: MOCK_BUS_IDS.express,
      routeId: MOCK_ROUTE_IDS.coast,
      departureTime: '2030-01-15T07:00:00+07:00',
      arrivalTime: '2030-01-15T11:30:00+07:00',
      fare: 42000,
    });
    expect(trip).toMatchObject({
      status: 'SCHEDULED',
      departureTime: '2030-01-15T00:00:00Z',
      arrivalTime: '2030-01-15T04:30:00Z',
      fare: 42000,
      currency: 'KHR',
      route: { routeId: MOCK_ROUTE_IDS.coast, origin: 'Phnom Penh', destination: 'Sihanoukville' },
      bus: { busId: MOCK_BUS_IDS.express },
    });
    const found = await searchTrips({ origin: 'Phnom Penh', destination: 'Sihanoukville', date: '2030-01-15' });
    expect(found.map((item) => item.tripId)).toEqual([trip.tripId]);
  });

  it('validates times, fare and IDs like schedule-service', async () => {
    signInAs('admin');
    const base = { busId: MOCK_BUS_IDS.express, routeId: MOCK_ROUTE_IDS.coast, fare: 1000 };
    expect(await fail(createTrip({ ...base, departureTime: '2030-01-15T07:00:00' }))).toMatchObject({
      details: { departureTime: expect.stringContaining('timezone') },
    });
    expect(await fail(createTrip({ ...base, departureTime: future(-1) }))).toMatchObject({
      details: { departureTime: 'Must be in the future.' },
    });
    expect(
      await fail(createTrip({ ...base, departureTime: future(5), arrivalTime: future(4), fare: 12.5 })),
    ).toMatchObject({ details: { arrivalTime: 'Must be after departureTime.', fare: expect.any(String) } });
    expect(
      await fail(createTrip({ ...base, busId: '00000000-0000-4000-8000-000000000000', departureTime: future(5) })),
    ).toMatchObject({ details: { busId: 'Bus not found.' } });
  });

  it('cancels a scheduled trip once; a passenger can then no longer book it', async () => {
    signInAs('admin');
    const trip = await cancelTrip(MOCK_TRIP_IDS.coast);
    expect(trip).toMatchObject({ tripId: MOCK_TRIP_IDS.coast, status: 'CANCELLED' });
    expect(await fail(cancelTrip(MOCK_TRIP_IDS.coast))).toMatchObject({
      status: 409,
      code: 'INVALID_STATUS_CHANGE',
    });

    signInAs('passenger');
    expect(await fail(createBooking({ tripId: MOCK_TRIP_IDS.coast, seatNumbers: [20] }))).toMatchObject({
      status: 409,
      code: 'TRIP_NOT_BOOKABLE',
    });
  });

  it('answers 404 for an unknown trip', async () => {
    signInAs('admin');
    expect(await fail(cancelTrip('00000000-0000-4000-8000-000000000000'))).toMatchObject({ status: 404 });
  });
});

describe('listTripBookings', () => {
  it('returns every booking on the trip, newest first, with passenger details', async () => {
    signInAs('admin');
    const bookings = await listTripBookings(MOCK_TRIP_IDS.siemReap);
    expect(bookings.map((booking) => booking.status)).toEqual(['EXPIRED', 'CANCELLED', 'CONFIRMED']);
    expect(bookings[2]).toMatchObject({
      passengerName: 'Chan Sophea',
      passengerPhone: '098765432',
      seatNumbers: [1, 2, 3],
    });
  });

  it('returns [] for a trip with no bookings', async () => {
    signInAs('admin');
    expect(await listTripBookings(MOCK_TRIP_IDS.cancelled)).toEqual([]);
  });
});
