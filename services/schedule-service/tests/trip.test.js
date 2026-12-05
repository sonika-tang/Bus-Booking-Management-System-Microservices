'use strict';

jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));
jest.mock('../src/models/trip.model');
jest.mock('../src/models/busRoute.model');

const request = require('supertest');
const app = require('../src/app');
const tripModel = require('../src/models/trip.model');
const busRouteModel = require('../src/models/busRoute.model');
const { phnomPenhDayRange, isValidDate } = require('../src/utils/time');

const TRIP_ID = '8d2e4b71-0c5a-4f3e-b6a9-1d7c3e5f9a20';
const row = {
  trip_id: TRIP_ID,
  status: 'SCHEDULED',
  departure_time: new Date('2026-12-05T01:00:00Z'),
  arrival_time: new Date('2026-12-05T07:00:00Z'),
  fare: 50000,
  route_id: '1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f601',
  origin: 'Phnom Penh',
  destination: 'Siem Reap',
  bus_id: '6e8f2a10-4b7c-4d1e-9f3a-2c5b8d7e1a01',
  bus_name: 'Express 01',
  plate_number: '2A-1234',
  seat_capacity: 40,
};
const internalKey = { 'X-Internal-Key': process.env.INTERNAL_API_KEY };

beforeEach(() => jest.resetAllMocks());

describe('Phnom Penh date helpers', () => {
  it('maps a Phnom Penh day to the UTC range', () => {
    const { from, to } = phnomPenhDayRange('2026-12-05');
    expect(from.toISOString()).toBe('2026-12-04T17:00:00.000Z');
    expect(to.toISOString()).toBe('2026-12-05T17:00:00.000Z');
  });

  it('rejects impossible dates', () => {
    expect(isValidDate('2026-12-05')).toBe(true);
    expect(isValidDate('2026-02-30')).toBe(false);
    expect(isValidDate('05-12-2026')).toBe(false);
  });
});

describe('GET /api/schedule/trips/search', () => {
  const url = '/api/schedule/trips/search';

  it('200: returns Trip objects and searches the Phnom Penh day, not the UTC day', async () => {
    tripModel.searchScheduled.mockResolvedValue([row]);
    const res = await request(app)
      .get(url)
      .query({ origin: 'phnom penh', destination: 'Siem Reap', date: '2026-12-05' });

    expect(res.status).toBe(200);
    expect(res.body.data[0]).toEqual({
      tripId: TRIP_ID,
      status: 'SCHEDULED',
      route: { routeId: row.route_id, origin: 'Phnom Penh', destination: 'Siem Reap' },
      bus: { busId: row.bus_id, name: 'Express 01', plateNumber: '2A-1234', seatCapacity: 40 },
      departureTime: '2026-12-05T01:00:00Z',
      arrivalTime: '2026-12-05T07:00:00Z',
      fare: 50000,
      currency: 'KHR',
    });
    const args = tripModel.searchScheduled.mock.calls[0][0];
    expect(args.from.toISOString()).toBe('2026-12-04T17:00:00.000Z');
    expect(args.to.toISOString()).toBe('2026-12-05T17:00:00.000Z');
  });

  it('400 VALIDATION_ERROR listing every missing field', async () => {
    const res = await request(app).get(url).query({ origin: 'Phnom Penh' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual({ destination: 'Required.', date: 'Required.' });
    expect(tripModel.searchScheduled).not.toHaveBeenCalled();
  });

  it('400 for a badly formatted date', async () => {
    const res = await request(app).get(url).query({ origin: 'A', destination: 'B', date: '2026-13-01' });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toHaveProperty('date');
  });

  it('is public: works without a token', async () => {
    tripModel.searchScheduled.mockResolvedValue([]);
    const res = await request(app).get(url).query({ origin: 'A', destination: 'B', date: '2026-12-05' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });
});

describe('GET /api/schedule/trips/:tripId', () => {
  it('200 with the Trip object (public)', async () => {
    tripModel.findById.mockResolvedValue({ ...row, status: 'CANCELLED' });
    const res = await request(app).get(`/api/schedule/trips/${TRIP_ID}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ tripId: TRIP_ID, status: 'CANCELLED' });
  });

  it('404 for an unknown trip or a non-UUID ID', async () => {
    tripModel.findById.mockResolvedValue(null);
    expect((await request(app).get(`/api/schedule/trips/${TRIP_ID}`)).status).toBe(404);
    expect((await request(app).get('/api/schedule/trips/not-a-uuid')).status).toBe(404);
  });
});

describe('GET /internal/trips/:tripId', () => {
  it('403 without or with a wrong internal key', async () => {
    expect((await request(app).get(`/internal/trips/${TRIP_ID}`)).status).toBe(403);
    expect((await request(app).get(`/internal/trips/${TRIP_ID}`).set('X-Internal-Key', 'wrong')).status).toBe(403);
    expect(tripModel.findById).not.toHaveBeenCalled();
  });

  it('404 for an unknown trip', async () => {
    tripModel.findById.mockResolvedValue(null);
    const res = await request(app).get(`/internal/trips/${TRIP_ID}`).set(internalKey);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('200 with the Trip object', async () => {
    tripModel.findById.mockResolvedValue(row);
    const res = await request(app).get(`/internal/trips/${TRIP_ID}`).set(internalKey);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ tripId: TRIP_ID, fare: 50000, bus: { seatCapacity: 40 } });
  });
});

describe('GET /api/schedule/locations', () => {
  it('200 with a sorted list of city names', async () => {
    busRouteModel.findCities.mockResolvedValue([{ city: 'Battambang' }, { city: 'Phnom Penh' }]);
    const res = await request(app).get('/api/schedule/locations');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(['Battambang', 'Phnom Penh']);
  });
});
