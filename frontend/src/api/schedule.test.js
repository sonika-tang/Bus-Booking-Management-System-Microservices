import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../mocks/node.js';
import { mockDb } from '../mocks/db.js';
import { MOCK_TRIP_IDS } from '../mocks/fixtures.js';
import { ApiError } from './ApiError.js';
import { listLocations, searchTrips } from './schedule.js';
import { phnomPenhDate } from '../utils/format.js';

// The mock trips are seeded relative to now, so read the date from the fixture instead of hard-coding it.
const siemReapTrip = () => mockDb().trips.find((trip) => trip.tripId === MOCK_TRIP_IDS.siemReap);

describe('searchTrips', () => {
  it('sends origin, destination and date as an encoded query', async () => {
    let url;
    server.use(
      http.get('*/api/schedule/trips/search', ({ request }) => {
        url = new URL(request.url);
        return HttpResponse.json({ data: [] });
      }),
    );
    await expect(searchTrips({ origin: 'Phnom Penh', destination: 'Siem Reap', date: '2026-12-09' })).resolves.toEqual(
      [],
    );
    expect(url.searchParams.get('origin')).toBe('Phnom Penh');
    expect(url.searchParams.get('destination')).toBe('Siem Reap');
    expect(url.searchParams.get('date')).toBe('2026-12-09');
    expect(url.search).not.toContain('undefined');
  });

  it('returns Trip objects in the contract shape, earliest first', async () => {
    const date = phnomPenhDate(siemReapTrip().departureTime);
    const trips = await searchTrips({ origin: 'phnom penh', destination: 'SIEM REAP', date }); // any case
    expect(trips).toHaveLength(1);
    expect(trips[0]).toEqual({
      tripId: MOCK_TRIP_IDS.siemReap,
      status: 'SCHEDULED',
      route: { routeId: expect.any(String), origin: 'Phnom Penh', destination: 'Siem Reap' },
      bus: { busId: expect.any(String), name: 'Express 01', plateNumber: '2A-1234', seatCapacity: 40 },
      departureTime: expect.any(String),
      arrivalTime: expect.any(String),
      fare: 50000,
      currency: 'KHR',
    });
  });

  it('returns an empty list when no trip runs that day', async () => {
    const trips = await searchTrips({ origin: 'Phnom Penh', destination: 'Siem Reap', date: '2020-01-01' });
    expect(trips).toEqual([]);
  });

  it('leaves out cancelled trips', async () => {
    const cancelled = mockDb().trips.find((trip) => trip.tripId === MOCK_TRIP_IDS.cancelled);
    const date = phnomPenhDate(cancelled.departureTime);
    await expect(searchTrips({ origin: 'Phnom Penh', destination: 'Battambang', date })).resolves.toEqual([]);
  });

  it('reports missing fields as a VALIDATION_ERROR with field details', async () => {
    const error = await searchTrips({ origin: 'Phnom Penh' }).catch((caught) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      details: { destination: 'Required.', date: 'Required.' },
    });
  });

  it('passes server errors through as ApiError', async () => {
    server.use(
      http.get('*/api/schedule/trips/search', () =>
        HttpResponse.json(
          { error: { code: 'INTERNAL_ERROR', message: 'Unexpected error.', requestId: 'req-9' } },
          { status: 500 },
        ),
      ),
    );
    const error = await searchTrips({ origin: 'A', destination: 'B', date: '2026-12-09' }).catch((caught) => caught);
    expect(error).toMatchObject({ status: 500, code: 'INTERNAL_ERROR', requestId: 'req-9' });
  });
});

describe('listLocations', () => {
  it('returns the city names, sorted', async () => {
    const cities = await listLocations();
    expect(cities).toEqual([...cities].sort());
    expect(cities).toEqual(expect.arrayContaining(['Phnom Penh', 'Siem Reap', 'Sihanoukville']));
    expect(cities.every((city) => typeof city === 'string')).toBe(true);
  });
});
