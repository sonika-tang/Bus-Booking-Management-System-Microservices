'use strict';

jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));
jest.mock('../src/models/bus.model');
jest.mock('../src/models/busRoute.model');
jest.mock('../src/models/trip.model');

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const busModel = require('../src/models/bus.model');
const busRouteModel = require('../src/models/busRoute.model');
const tripModel = require('../src/models/trip.model');

const bearer = (role) => ({
  Authorization: `Bearer ${jwt.sign({ sub: 'user-1', role }, process.env.JWT_SECRET, { algorithm: 'HS256' })}`,
});
const admin = bearer('ADMIN');
const passenger = bearer('PASSENGER');

const BUS_ID = '6e8f2a10-4b7c-4d1e-9f3a-2c5b8d7e1a01';
const ROUTE_ID = '1a9b3c40-5d6e-4f70-8a91-b2c3d4e5f601';
const TRIP_ID = '8d2e4b71-0c5a-4f3e-b6a9-1d7c3e5f9a20';
const busRow = { bus_id: BUS_ID, name: 'Express 01', plate_number: '2A-1234', seat_capacity: 40 };
const routeRow = { route_id: ROUTE_ID, origin: 'Phnom Penh', destination: 'Siem Reap' };
const tripRow = (status = 'SCHEDULED') => ({
  trip_id: TRIP_ID,
  status,
  departure_time: new Date('2026-12-05T01:00:00Z'),
  arrival_time: new Date('2026-12-05T07:00:00Z'),
  fare: 50000,
  route_id: ROUTE_ID,
  origin: 'Phnom Penh',
  destination: 'Siem Reap',
  bus_id: BUS_ID,
  bus_name: 'Express 01',
  plate_number: '2A-1234',
  seat_capacity: 40,
});
const duplicateError = () => Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
const checkError = () =>
  Object.assign(new Error('Check constraint is violated.'), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
const hoursFromNow = (hours) => new Date(Date.now() + hours * 3600e3).toISOString();

beforeEach(() => jest.resetAllMocks());

describe('admin role on every admin endpoint', () => {
  const endpoints = [
    ['post', '/api/schedule/buses'],
    ['get', '/api/schedule/buses'],
    ['post', '/api/schedule/routes'],
    ['get', '/api/schedule/routes'],
    ['post', '/api/schedule/trips'],
    ['get', '/api/schedule/trips?date=2026-12-05'],
    ['patch', `/api/schedule/trips/${TRIP_ID}/status`],
  ];

  it.each(endpoints)('%s %s: 401 without a token, 403 for a passenger', async (method, url) => {
    expect((await request(app)[method](url)).status).toBe(401);
    expect((await request(app)[method](url).set(passenger)).status).toBe(403);
  });
});

describe('buses', () => {
  it('POST 201: creates a bus', async () => {
    const res = await request(app)
      .post('/api/schedule/buses')
      .set(admin)
      .send({ name: ' Express 03 ', plateNumber: '2D-3456', seatCapacity: 30 });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Express 03', plateNumber: '2D-3456', seatCapacity: 30 });
    expect(res.body.data.busId).toMatch(/^[0-9a-f-]{36}$/);
    expect(busModel.insert).toHaveBeenCalledTimes(1);
  });

  it('POST 400: lists every bad field', async () => {
    const res = await request(app).post('/api/schedule/buses').set(admin).send({ seatCapacity: 5 });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.error.details).sort()).toEqual(['name', 'plateNumber', 'seatCapacity']);
    expect(busModel.insert).not.toHaveBeenCalled();
  });

  it('POST 400: duplicate plate number', async () => {
    busModel.insert.mockRejectedValue(duplicateError());
    const res = await request(app)
      .post('/api/schedule/buses')
      .set(admin)
      .send({ name: 'Copy', plateNumber: '2A-1234', seatCapacity: 40 });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ plateNumber: 'Already in use.' });
  });

  it('GET 200: lists buses', async () => {
    busModel.findAll.mockResolvedValue([busRow]);
    const res = await request(app).get('/api/schedule/buses').set(admin);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ busId: BUS_ID, name: 'Express 01', plateNumber: '2A-1234', seatCapacity: 40 }]);
  });
});

describe('routes', () => {
  it('POST 201: creates a route', async () => {
    const res = await request(app)
      .post('/api/schedule/routes')
      .set(admin)
      .send({ origin: 'Siem Reap', destination: 'Phnom Penh' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ origin: 'Siem Reap', destination: 'Phnom Penh' });
  });

  it('POST 400: origin and destination must differ (any case)', async () => {
    const res = await request(app)
      .post('/api/schedule/routes')
      .set(admin)
      .send({ origin: 'Kampot', destination: 'kampot' });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toHaveProperty('destination');
    expect(busRouteModel.insert).not.toHaveBeenCalled();
  });

  it('POST 400: duplicate route', async () => {
    busRouteModel.insert.mockRejectedValue(duplicateError());
    const res = await request(app)
      .post('/api/schedule/routes')
      .set(admin)
      .send({ origin: 'Phnom Penh', destination: 'Siem Reap' });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toHaveProperty('route');
  });

  it('POST 400: same city with an accent, refused by the database', async () => {
    busRouteModel.insert.mockRejectedValue(checkError());
    const res = await request(app)
      .post('/api/schedule/routes')
      .set(admin)
      .send({ origin: 'Kampot', destination: 'Kampöt' });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ destination: 'Origin and destination must be different.' });
  });

  it('GET 200: lists routes', async () => {
    busRouteModel.findAll.mockResolvedValue([routeRow]);
    const res = await request(app).get('/api/schedule/routes').set(admin);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([{ routeId: ROUTE_ID, origin: 'Phnom Penh', destination: 'Siem Reap' }]);
  });
});

describe('POST /api/schedule/trips', () => {
  const validBody = () => ({
    busId: BUS_ID,
    routeId: ROUTE_ID,
    departureTime: hoursFromNow(24),
    arrivalTime: hoursFromNow(30),
    fare: 50000,
  });

  it('201: creates a trip and returns the Trip object', async () => {
    busModel.findById.mockResolvedValue(busRow);
    busRouteModel.findById.mockResolvedValue(routeRow);
    tripModel.findById.mockResolvedValue(tripRow());

    const res = await request(app).post('/api/schedule/trips').set(admin).send(validBody());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'SCHEDULED', fare: 50000, currency: 'KHR' });
    expect(tripModel.insert).toHaveBeenCalledTimes(1);
  });

  it('400: past departure, arrival before departure, bad fare and bad IDs', async () => {
    const res = await request(app)
      .post('/api/schedule/trips')
      .set(admin)
      .send({
        busId: 'x',
        routeId: 'y',
        departureTime: hoursFromNow(-1),
        arrivalTime: hoursFromNow(-2),
        fare: 0,
      });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.error.details).sort()).toEqual([
      'arrivalTime',
      'busId',
      'departureTime',
      'fare',
      'routeId',
    ]);
    expect(tripModel.insert).not.toHaveBeenCalled();
  });

  it('400: a time without a timezone is rejected', async () => {
    const res = await request(app)
      .post('/api/schedule/trips')
      .set(admin)
      .send({ ...validBody(), departureTime: '2030-12-05T08:00:00', arrivalTime: undefined });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toHaveProperty('departureTime');
  });

  it.each([
    ['2030-02-30T01:00:00Z'],
    ['2030-13-01T01:00:00Z'],
    ['2030-12-05T24:00:00Z'],
    ['2030-12-05T01:60:00Z'],
    ['2030-12-05T01:00:60Z'],
    ['2030-12-05T01:00:00+15:00'],
  ])('400: impossible date or time %s is rejected', async (departureTime) => {
    const res = await request(app)
      .post('/api/schedule/trips')
      .set(admin)
      .send({ ...validBody(), departureTime, arrivalTime: undefined });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toHaveProperty('departureTime');
    expect(tripModel.insert).not.toHaveBeenCalled();
  });

  it('400: arrival less than a second after departure', async () => {
    const res = await request(app)
      .post('/api/schedule/trips')
      .set(admin)
      .send({ ...validBody(), departureTime: '2030-12-05T01:00:00.000Z', arrivalTime: '2030-12-05T01:00:00.400Z' });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ arrivalTime: 'Must be after departureTime.' });
    expect(tripModel.insert).not.toHaveBeenCalled();
  });

  it('201: milliseconds are dropped before saving', async () => {
    busModel.findById.mockResolvedValue(busRow);
    busRouteModel.findById.mockResolvedValue(routeRow);
    tripModel.findById.mockResolvedValue(tripRow());
    const res = await request(app)
      .post('/api/schedule/trips')
      .set(admin)
      .send({ ...validBody(), departureTime: '2030-12-05T01:00:00.900Z', arrivalTime: '2030-12-05T07:00:00.900Z' });
    expect(res.status).toBe(201);
    const saved = tripModel.insert.mock.calls[0][0];
    expect(saved.departureTime.toISOString()).toBe('2030-12-05T01:00:00.000Z');
    expect(saved.arrivalTime.toISOString()).toBe('2030-12-05T07:00:00.000Z');
  });

  it('400: database check failure is not a 500', async () => {
    busModel.findById.mockResolvedValue(busRow);
    busRouteModel.findById.mockResolvedValue(routeRow);
    tripModel.insert.mockRejectedValue(checkError());
    const res = await request(app).post('/api/schedule/trips').set(admin).send(validBody());
    expect(res.status).toBe(400);
    expect(res.body.error.details).toHaveProperty('arrivalTime');
  });

  it('400: unknown bus or route', async () => {
    busModel.findById.mockResolvedValue(null);
    busRouteModel.findById.mockResolvedValue(null);
    const res = await request(app).post('/api/schedule/trips').set(admin).send(validBody());
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ busId: 'Bus not found.', routeId: 'Route not found.' });
    expect(tripModel.insert).not.toHaveBeenCalled();
  });
});

describe('GET /api/schedule/trips?date=', () => {
  it('200: all trips on the Phnom Penh day, any status', async () => {
    tripModel.findByDepartureRange.mockResolvedValue([tripRow('CANCELLED')]);
    const res = await request(app).get('/api/schedule/trips?date=2026-12-05').set(admin);
    expect(res.status).toBe(200);
    expect(res.body.data[0].status).toBe('CANCELLED');
    const { from, to } = tripModel.findByDepartureRange.mock.calls[0][0];
    expect(from.toISOString()).toBe('2026-12-04T17:00:00.000Z');
    expect(to.toISOString()).toBe('2026-12-05T17:00:00.000Z');
  });

  it('400: missing or bad date', async () => {
    expect((await request(app).get('/api/schedule/trips').set(admin)).status).toBe(400);
    expect((await request(app).get('/api/schedule/trips?date=2026-02-30').set(admin)).status).toBe(400);
  });
});

describe('PATCH /api/schedule/trips/:tripId/status', () => {
  const url = `/api/schedule/trips/${TRIP_ID}/status`;

  it('200: cancels a SCHEDULED trip', async () => {
    tripModel.cancelScheduled.mockResolvedValue(true);
    tripModel.findById.mockResolvedValue(tripRow('CANCELLED'));
    const res = await request(app).patch(url).set(admin).send({ status: 'CANCELLED' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('CANCELLED');
  });

  it('409: cancelling an already cancelled trip', async () => {
    tripModel.cancelScheduled.mockResolvedValue(false);
    tripModel.findById.mockResolvedValue(tripRow('CANCELLED'));
    const res = await request(app).patch(url).set(admin).send({ status: 'CANCELLED' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATUS_CHANGE');
  });

  it('409: any status other than CANCELLED', async () => {
    tripModel.findById.mockResolvedValue(tripRow('SCHEDULED'));
    const res = await request(app).patch(url).set(admin).send({ status: 'SCHEDULED' });
    expect(res.status).toBe(409);
    expect(tripModel.cancelScheduled).not.toHaveBeenCalled();
  });

  it('404: unknown trip', async () => {
    tripModel.cancelScheduled.mockResolvedValue(false);
    tripModel.findById.mockResolvedValue(null);
    const res = await request(app).patch(url).set(admin).send({ status: 'CANCELLED' });
    expect(res.status).toBe(404);
  });

  it('400: missing status', async () => {
    const res = await request(app).patch(url).set(admin).send({});
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ status: 'Required.' });
  });
});
