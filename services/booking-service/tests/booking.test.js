'use strict';

jest.mock('../src/models/booking.model', () => ({
  transaction: jest.fn(),
  currentTime: jest.fn(),
  deleteExpiredAllocations: jest.fn(),
  insertBooking: jest.fn(),
  insertAllocation: jest.fn(),
  findUnavailableSeats: jest.fn(),
}));
jest.mock('../src/clients/identity.client');
jest.mock('../src/clients/schedule.client');

const request = require('supertest');
const jwt = require('jsonwebtoken');
const config = require('../src/config');
const app = require('../src/app');
const identity = require('../src/clients/identity.client');
const schedule = require('../src/clients/schedule.client');
const model = require('../src/models/booking.model');
const { IDS, trip } = require('./fixtures/dependencies');

const { tripId, passengerA } = IDS;
const auth = (role = 'PASSENGER') => 'Bearer ' + jwt.sign({ sub: passengerA, role }, config.jwtSecret);
const url = '/api/bookings';
const availability = url + '/trips/' + tripId + '/availability';
const now = new Date();

function create(body = { tripId, seatNumbers: [14, 15] }) {
  return request(app).post(url).set('Authorization', auth()).set('X-Request-Id', 'create-test-id').send(body);
}

beforeEach(() => {
  jest.resetAllMocks();
  model.transaction.mockImplementation((work) => work({}));
  model.currentTime.mockResolvedValue(now);
  model.findUnavailableSeats.mockResolvedValue([14]);
  schedule.getTrip.mockResolvedValue({ status: 200, body: { data: trip(tripId) } });
  identity.getUser.mockResolvedValue({
    status: 200,
    body: { data: { userId: passengerA, fullName: 'Passenger A', phone: '000000000' } },
  });
});

it('returns public availability and validates the trip ID', async () => {
  const response = await request(app).get(availability).set('X-Request-Id', 'available-test-id');
  expect(response.status).toBe(200);
  expect(response.body.data).toMatchObject({ tripId, seatCapacity: 40, unavailableSeats: [14] });
  expect(response.body.data.availableSeats).toHaveLength(39);
  expect(schedule.getTrip).toHaveBeenCalledWith(tripId, 'available-test-id');
  expect((await request(app).get(url + '/trips/no/availability')).status).toBe(400);
});

it('creates a five-minute hold with snapshots and computes the total from Schedule', async () => {
  const response = await create({ tripId, seatNumbers: [15, 14], totalAmount: 1, userId: IDS.passengerB });
  expect(response.status).toBe(201);
  expect(response.body.data).toMatchObject({
    userId: passengerA,
    status: 'PENDING_PAYMENT',
    totalAmount: 100_000,
    currency: 'KHR',
    seatNumbers: [14, 15],
    passengerName: 'Passenger A',
    tripSnapshot: { busName: 'Express 01' },
  });
  expect(Date.parse(response.body.data.holdExpiresAt) - Date.parse(response.body.data.createdAt)).toBe(300_000);
  expect(schedule.getTrip).toHaveBeenCalledWith(tripId, 'create-test-id');
  expect(identity.getUser).toHaveBeenCalledWith(passengerA, 'create-test-id');
  expect(model.transaction).toHaveBeenCalledTimes(1);
  expect(model.deleteExpiredAllocations).toHaveBeenCalledWith({}, tripId, [14, 15]);
  expect(model.insertAllocation.mock.calls.map(([, , seat]) => seat)).toEqual([14, 15]);
});

it('rejects missing auth, wrong roles, duplicate seats, and seats above capacity', async () => {
  expect((await request(app).post(url)).status).toBe(401);
  expect((await request(app).post(url).set('Authorization', auth('ADMIN'))).status).toBe(403);
  const invalid = await create({ tripId: 'no', seatNumbers: [14, 14] });
  expect(invalid.status).toBe(400);
  expect(Object.keys(invalid.body.error.details).sort()).toEqual(['seatNumbers', 'tripId']);
  expect((await create({ tripId, seatNumbers: [41] })).status).toBe(400);
  expect(model.transaction).not.toHaveBeenCalled();
});

it('rejects cancelled and departed trips', async () => {
  schedule.getTrip.mockResolvedValueOnce({ status: 200, body: { data: { ...trip(tripId), status: 'CANCELLED' } } });
  const cancelled = await create();
  expect(cancelled.status).toBe(409);
  expect(cancelled.body.error.code).toBe('TRIP_NOT_BOOKABLE');
  schedule.getTrip.mockResolvedValueOnce({ status: 200, body: { data: trip(tripId, -1) } });
  expect((await create()).body.error.code).toBe('TRIP_NOT_BOOKABLE');
  expect(model.transaction).not.toHaveBeenCalled();
});

it('maps missing trips and unavailable dependencies to their contract errors', async () => {
  schedule.getTrip.mockResolvedValueOnce({ status: 404, body: { error: { code: 'NOT_FOUND' } } });
  expect((await request(app).get(availability)).status).toBe(404);
  schedule.getTrip.mockResolvedValueOnce({
    status: 404,
    body: { error: { code: 'NOT_FOUND', message: 'No route for GET /internal/trips/fixture.' } },
  });
  expect((await request(app).get(availability)).status).toBe(503);
  identity.getUser.mockResolvedValueOnce({ status: 403, body: {} });
  const response = await create();
  expect(response.status).toBe(503);
  expect(response.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
});

it('reports every conflicting allocation and fails the transaction', async () => {
  model.insertAllocation
    .mockRejectedValueOnce({ code: 'ER_DUP_ENTRY' })
    .mockResolvedValueOnce()
    .mockRejectedValueOnce({ code: 'ER_DUP_ENTRY' });
  const response = await create({ tripId, seatNumbers: [14, 15, 16] });
  expect(response.status).toBe(409);
  expect(response.body.error).toMatchObject({
    code: 'SEAT_CONFLICT',
    details: { unavailableSeats: [14, 16] },
    requestId: 'create-test-id',
  });
});

describe('trip ID formats', () => {
  // MySQL UUID() output (version 1), the format of every trip in Schedule's seed data.
  const v1TripId = 'f8d372c9-f059-11f1-9bd6-2a6a3d31d8ea';
  const malformed = [
    'no',
    '',
    'f8d372c9f05911f19bd62a6a3d31d8ea',
    'f8d372c9-f059-11f1-9bd6-2a6a3d31d8e',
    'f8d372c9-f059-11f1-9bd6-2a6a3d31d8eaa',
    'g8d372c9-f059-11f1-9bd6-2a6a3d31d8ea',
    '{f8d372c9-f059-11f1-9bd6-2a6a3d31d8ea}',
    ' f8d372c9-f059-11f1-9bd6-2a6a3d31d8ea',
    'f8d372c9-f059-11f1-9bd6-2a6a3d31d8ea/x',
  ];

  it.each([
    ['v1', v1TripId],
    ['v4', tripId],
  ])('accepts a %s trip ID for availability and creation', async (_version, id) => {
    schedule.getTrip.mockResolvedValue({ status: 200, body: { data: trip(id) } });
    const available = await request(app).get(url + '/trips/' + id + '/availability');
    expect(available.status).toBe(200);
    expect(available.body.data.tripId).toBe(id);
    const created = await create({ tripId: id, seatNumbers: [3] });
    expect(created.status).toBe(201);
    expect(created.body.data.tripId).toBe(id);
    expect(schedule.getTrip).toHaveBeenCalledWith(id, 'create-test-id');
  });

  it('normalises an upper-case v1 trip ID before calling Schedule', async () => {
    schedule.getTrip.mockResolvedValue({ status: 200, body: { data: trip(v1TripId) } });
    expect((await create({ tripId: v1TripId.toUpperCase(), seatNumbers: [3] })).status).toBe(201);
    expect(schedule.getTrip).toHaveBeenCalledWith(v1TripId, 'create-test-id');
  });

  it.each(malformed)('rejects malformed trip ID %j without calling Schedule', async (id) => {
    const created = await create({ tripId: id, seatNumbers: [3] });
    expect(created.status).toBe(400);
    expect(created.body.error.details).toEqual({ tripId: 'Must be a UUID.' });
    if (id && !/[/\s{}]/.test(id)) {
      const available = await request(app).get(url + '/trips/' + id + '/availability');
      expect(available.status).toBe(400);
      expect(available.body.error.details).toEqual({ tripId: 'Must be a UUID.' });
    }
    expect(schedule.getTrip).not.toHaveBeenCalled();
  });

  it('rejects a trip ID that is not a string', async () => {
    const created = await create({ tripId: 12345, seatNumbers: [3] });
    expect(created.status).toBe(400);
    expect(created.body.error.details).toEqual({ tripId: 'Must be a UUID.' });
  });
});

describe('reservation retries', () => {
  it('retries a deadlocked transaction and creates one booking', async () => {
    model.transaction.mockRejectedValueOnce({ code: 'ER_LOCK_DEADLOCK' });
    const response = await create();
    expect(response.status).toBe(201);
    expect(model.transaction).toHaveBeenCalledTimes(2);
    expect(model.insertBooking).toHaveBeenCalledTimes(1);
  });

  it('answers 503, not a seat conflict, after three deadlocks in a row', async () => {
    model.transaction.mockRejectedValue({ code: 'ER_LOCK_DEADLOCK' });
    const response = await create();
    expect(response.status).toBe(503);
    expect(response.body.error).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      message: 'Booking is temporarily busy. Please try again.',
      requestId: 'create-test-id',
    });
    expect(response.body.error).not.toHaveProperty('details');
    expect(model.transaction).toHaveBeenCalledTimes(3);
  });

  it('still answers 409 with the seats when a retry after a deadlock finds them taken', async () => {
    model.transaction.mockRejectedValueOnce({ code: 'ER_LOCK_DEADLOCK' });
    model.insertAllocation.mockRejectedValueOnce({ code: 'ER_DUP_ENTRY' });
    const response = await create();
    expect(response.status).toBe(409);
    expect(response.body.error).toMatchObject({ code: 'SEAT_CONFLICT', details: { unavailableSeats: [14] } });
    expect(model.transaction).toHaveBeenCalledTimes(2);
  });

  it('answers 503 on a lock wait timeout without retrying', async () => {
    model.transaction.mockRejectedValue({ code: 'ER_LOCK_WAIT_TIMEOUT' });
    const response = await create();
    expect(response.status).toBe(503);
    expect(response.body.error).toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
      message: 'Booking is temporarily busy. Please try again.',
    });
    expect(model.transaction).toHaveBeenCalledTimes(1);
  });

  it('retries a booking ID or reference collision with new values', async () => {
    model.insertBooking.mockRejectedValueOnce({ code: 'ER_DUP_ENTRY' });
    const response = await create();
    expect(response.status).toBe(201);
    expect(model.transaction).toHaveBeenCalledTimes(2);
    const [[, first], [, second]] = model.insertBooking.mock.calls;
    expect(second.bookingId).not.toBe(first.bookingId);
    expect(second.bookingReference).not.toBe(first.bookingReference);
    expect(response.body.data).toMatchObject({
      bookingId: second.bookingId,
      bookingReference: second.bookingReference,
    });
    expect(response.body.data.bookingReference).toMatch(/^BK-[2-9A-HJ-NP-Z]{6}$/);
    expect(model.insertAllocation).toHaveBeenCalledTimes(2);
  });

  it('gives up with a 500, not a seat conflict, after three ID collisions', async () => {
    model.insertBooking.mockRejectedValue({ code: 'ER_DUP_ENTRY' });
    const response = await create();
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(model.transaction).toHaveBeenCalledTimes(3);
    expect(model.insertAllocation).not.toHaveBeenCalled();
  });

  it('does not report an unrelated database error as a seat conflict', async () => {
    model.transaction.mockRejectedValue({ code: 'ER_NO_SUCH_TABLE' });
    const response = await create();
    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_ERROR');
    expect(model.transaction).toHaveBeenCalledTimes(1);
  });

  it('keeps the response free of internal fields such as the request ID', async () => {
    const response = await create();
    expect(response.body.data).not.toHaveProperty('requestId');
  });
});

it('maps a transaction ER_DUP_ENTRY to HTTP 409', async () => {
  model.transaction.mockRejectedValue({ code: 'ER_DUP_ENTRY' });
  const response = await create();
  expect(response.status).toBe(409);
  expect(response.body.error).toMatchObject({ code: 'SEAT_CONFLICT', details: { unavailableSeats: [] } });
});

it('maps a repeated transaction ER_LOCK_DEADLOCK to HTTP 503, never 500', async () => {
  model.transaction.mockRejectedValue({ code: 'ER_LOCK_DEADLOCK' });
  const response = await create();
  expect(response.status).toBe(503);
  expect(response.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
});
