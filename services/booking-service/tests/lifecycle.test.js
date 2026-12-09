'use strict';

jest.mock('../src/models/booking.model', () => ({
  transaction: jest.fn(),
  lockOwnedBooking: jest.fn(),
  currentTime: jest.fn(),
  setCancelled: jest.fn(),
  releaseAllocations: jest.fn(),
  findBooking: jest.fn(),
  findExpiredHoldIds: jest.fn(),
  setExpiredIfDue: jest.fn(),
}));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const config = require('../src/config');
const model = require('../src/models/booking.model');
const jobs = require('../src/jobs');
const { IDS } = require('./fixtures/dependencies');

const bookingId = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';
const now = new Date('2026-12-01T02:15:00.000Z');
const connection = {};

function cancel() {
  const token = jwt.sign({ sub: IDS.passengerA, role: 'PASSENGER' }, config.jwtSecret);
  return request(app)
    .patch('/api/bookings/' + bookingId + '/cancel')
    .set('Authorization', 'Bearer ' + token);
}

async function statusCount(to) {
  const response = await request(app).get('/metrics').expect(200);
  return Number(response.text.match(new RegExp('^booking_status_changes_total[{]to="' + to + '".* ([0-9]+)$', 'm'))[1]);
}

beforeEach(() => {
  jest.resetAllMocks();
  model.transaction.mockImplementation((work) => work(connection));
  model.currentTime.mockResolvedValue(now);
  model.findBooking.mockResolvedValue({ bookingId, status: 'CANCELLED' });
});

it('allows cancellation exactly two hours from departure and increments the committed status', async () => {
  const before = await statusCount('CANCELLED');
  model.lockOwnedBooking.mockResolvedValue({
    status: 'CONFIRMED',
    departure_time: new Date(now.getTime() + 7_200_000),
  });

  const response = await cancel();
  expect(response.status).toBe(200);
  expect(response.body.data.status).toBe('CANCELLED');
  expect(model.setCancelled).toHaveBeenCalledWith(connection, bookingId, now);
  expect(model.releaseAllocations).toHaveBeenCalledWith(connection, bookingId);
  expect(await statusCount('CANCELLED')).toBe(before + 1);
});

it.each([
  { status: 'CONFIRMED', departure_time: new Date(now.getTime() + 7_199_999) },
  { status: 'PENDING_PAYMENT', hold_expires_at: now },
  { status: 'EXPIRED' },
  { status: 'CANCELLED' },
])('rejects ineligible cancellation of $status', async (booking) => {
  model.lockOwnedBooking.mockResolvedValue(booking);
  const response = await cancel();
  expect(response.status).toBe(409);
  expect(response.body.error.code).toBe('BOOKING_NOT_CANCELLABLE');
  expect(model.setCancelled).not.toHaveBeenCalled();
  expect(model.releaseAllocations).not.toHaveBeenCalled();
});

it('leaves the cancellation counter unchanged when commit fails', async () => {
  const before = await statusCount('CANCELLED');
  model.lockOwnedBooking.mockResolvedValue({
    status: 'PENDING_PAYMENT',
    hold_expires_at: new Date(now.getTime() + 1),
  });
  model.transaction.mockImplementation(async (work) => {
    await work(connection);
    throw new Error('Commit failed');
  });
  await cancel().expect(500);
  expect(model.releaseAllocations).toHaveBeenCalledWith(connection, bookingId);
  expect(await statusCount('CANCELLED')).toBe(before);
});

describe('booking ID formats', () => {
  const token = () => 'Bearer ' + jwt.sign({ sub: IDS.passengerA, role: 'PASSENGER' }, config.jwtSecret);

  it.each([
    ['v1', 'f8d372c9-f059-11f1-9bd6-2a6a3d31d8ea'],
    ['v4', bookingId],
  ])('accepts a %s booking ID and normalises case', async (_version, id) => {
    model.findBooking.mockResolvedValue({ bookingId: id });
    const response = await request(app)
      .get('/api/bookings/' + id.toUpperCase())
      .set('Authorization', token());
    expect(response.status).toBe(200);
    expect(model.findBooking).toHaveBeenCalledWith(id, IDS.passengerA);
  });

  it.each(['no', 'c1d2e3f4a5b64c7d8e9f0a1b2c3d4e5f', 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5'])(
    'rejects malformed booking ID %j',
    async (id) => {
      const response = await request(app)
        .patch('/api/bookings/' + id + '/cancel')
        .set('Authorization', token());
      expect(response.status).toBe(400);
      expect(response.body.error.details).toEqual({ bookingId: 'Must be a UUID.' });
      expect(model.transaction).not.toHaveBeenCalled();
    },
  );
});

describe('expiry sweep grace (EXPIRY_SWEEP_GRACE_SECONDS, issue #9 audit E1)', () => {
  const { expireUnpaidBookings } = require('../src/services/booking.service');

  it('defaults to 120 seconds', () => {
    expect(config.expirySweepGraceSeconds).toBe(120);
  });

  it('lists and expires only bookings whose hold ended more than the grace ago, then releases their seats', async () => {
    const before = await statusCount('EXPIRED');
    model.findExpiredHoldIds.mockResolvedValue([bookingId]);
    model.setExpiredIfDue.mockResolvedValue(true);
    await expireUnpaidBookings();
    expect(model.findExpiredHoldIds).toHaveBeenCalledWith(120);
    expect(model.setExpiredIfDue).toHaveBeenCalledWith(connection, bookingId, 120);
    expect(model.releaseAllocations).toHaveBeenCalledWith(connection, bookingId);
    expect(await statusCount('EXPIRED')).toBe(before + 1);
  });

  it('a booking confirmed during the grace is not expired and keeps its seats', async () => {
    model.findExpiredHoldIds.mockResolvedValue([bookingId]);
    model.setExpiredIfDue.mockResolvedValue(false); // no longer PENDING_PAYMENT when locked
    await expireUnpaidBookings();
    expect(model.releaseAllocations).not.toHaveBeenCalled();
  });

  it.each(['-1', '3601', 'soon'])('EXPIRY_SWEEP_GRACE_SECONDS=%s stops the service at startup', (value) => {
    const original = process.env.EXPIRY_SWEEP_GRACE_SECONDS;
    process.env.EXPIRY_SWEEP_GRACE_SECONDS = value;
    try {
      jest.isolateModules(() => expect(() => require('../src/config')).toThrow('EXPIRY_SWEEP_GRACE_SECONDS'));
    } finally {
      if (original === undefined) delete process.env.EXPIRY_SWEEP_GRACE_SECONDS;
      else process.env.EXPIRY_SWEEP_GRACE_SECONDS = original;
    }
  });
});

it('starts a single sweep every 30 seconds, skips overlaps and stops on shutdown', async () => {
  jest.useFakeTimers();
  let finishSweep;
  model.findExpiredHoldIds.mockReturnValueOnce(
    new Promise((resolve) => {
      finishSweep = resolve;
    }),
  );
  model.findExpiredHoldIds.mockResolvedValue([]);
  try {
    jobs.start();
    jobs.start();
    await jest.advanceTimersByTimeAsync(29_999);
    expect(model.findExpiredHoldIds).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(30_001);
    expect(model.findExpiredHoldIds).toHaveBeenCalledTimes(1);
    finishSweep([]);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(model.findExpiredHoldIds).toHaveBeenCalledTimes(2);
    jobs.stop();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(model.findExpiredHoldIds).toHaveBeenCalledTimes(2);
  } finally {
    jobs.stop();
    finishSweep([]);
    jest.useRealTimers();
  }
});
