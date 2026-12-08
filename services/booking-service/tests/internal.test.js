'use strict';

jest.mock('../src/models/booking.model', () => ({
  findBooking: jest.fn(),
  transaction: jest.fn(),
  currentTime: jest.fn(),
  lockBookingForPayment: jest.fn(),
  confirmAllocations: jest.fn(),
  setConfirmed: jest.fn(),
}));

const request = require('supertest');
const app = require('../src/app');
const config = require('../src/config');
const model = require('../src/models/booking.model');
const { IDS } = require('./fixtures/dependencies');

const bookingId = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';
const now = new Date('2026-12-01T02:15:00.000Z');
const holdExpiresAt = new Date('2026-12-01T02:20:00.123Z');
const bookingUrl = '/internal/bookings/' + bookingId;
const resultUrl = bookingUrl + '/payment-result';
const connection = {};
const payment = {
  paymentId: '9a8b7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d',
  paymentReference: 'PAY-K7Q2M9XD',
  status: 'PAID',
  amount: 100_000,
  currency: 'KHR',
  paidAt: '2026-12-01T02:14:59.500Z',
  transactionHash: 'test-transaction',
};
const pending = {
  status: 'PENDING_PAYMENT',
  hold_expires_at: holdExpiresAt,
  total_amount: 100_000,
  currency: 'KHR',
  payment_id: null,
  seat_count: 2,
};
const confirmed = { ...pending, status: 'CONFIRMED', payment_id: payment.paymentId };

const send = (method, url) => request(app)[method](url).set('X-Internal-Key', config.internalApiKey);

const sendResult = (body = payment) => send('post', resultUrl).send(body);

async function confirmedCount() {
  const { text } = await request(app).get('/metrics').expect(200);
  return Number(text.match(/^booking_status_changes_total\{to="CONFIRMED".* (\d+)$/m)[1]);
}

beforeEach(() => {
  jest.resetAllMocks();
  model.transaction.mockImplementation((work) => work(connection));
  model.currentTime.mockResolvedValue(now);
  model.lockBookingForPayment.mockResolvedValue(pending);
  model.confirmAllocations.mockResolvedValue(2);
});

describe('GET /internal/bookings/:bookingId', () => {
  const stored = {
    bookingId,
    bookingReference: 'BK-7F3K9Q',
    userId: IDS.passengerA,
    tripId: IDS.tripId,
    tripSnapshot: {},
    seatNumbers: [14, 15],
    passengerName: 'Passenger A',
    passengerPhone: '000000000',
    totalAmount: 100_000,
    currency: 'KHR',
    status: 'PENDING_PAYMENT',
    holdExpiresAt,
    createdAt: now,
    confirmedAt: null,
    cancelledAt: null,
  };

  it('returns exactly the seven contract fields with their JSON types', async () => {
    model.findBooking.mockResolvedValue(stored);
    const response = await send('get', bookingUrl);
    expect(response.status).toBe(200);
    expect(response.body).toStrictEqual({
      data: {
        bookingId,
        bookingReference: 'BK-7F3K9Q',
        userId: IDS.passengerA,
        status: 'PENDING_PAYMENT',
        totalAmount: 100_000,
        currency: 'KHR',
        holdExpiresAt: '2026-12-01T02:20:00.123Z',
      },
    });
    expect(model.findBooking).toHaveBeenCalledWith(bookingId);
  });

  it.each(['CONFIRMED', 'CANCELLED', 'EXPIRED'])('returns a %s booking with its stored status', async (status) => {
    model.findBooking.mockResolvedValue({ ...stored, status });
    const response = await send('get', bookingUrl);
    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe(status);
  });

  it('returns 404 for an unknown booking and 400 for a malformed ID', async () => {
    const missing = await send('get', bookingUrl);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
    const malformed = await send('get', '/internal/bookings/no');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.details).toEqual({ bookingId: 'Must be a UUID.' });
  });
});

describe('POST /internal/bookings/:bookingId/payment-result', () => {
  const success = { data: { bookingId, status: 'CONFIRMED' } };

  it('confirms a pending booking and counts it once; a retry changes nothing', async () => {
    const before = await confirmedCount();
    const first = await sendResult();
    expect(first.status).toBe(200);
    expect(first.body).toStrictEqual(success);
    expect(model.confirmAllocations).toHaveBeenCalledWith(connection, bookingId, now);
    expect(model.setConfirmed).toHaveBeenCalledWith(
      connection,
      bookingId,
      expect.objectContaining({
        paymentId: payment.paymentId,
        paymentReference: payment.paymentReference,
        paidAt: new Date(payment.paidAt),
      }),
      now,
    );

    model.lockBookingForPayment.mockResolvedValue(confirmed);
    const retry = await sendResult({ ...payment, paymentId: payment.paymentId.toUpperCase() });
    expect(retry.status).toBe(200);
    expect(retry.body).toStrictEqual(first.body);
    expect(model.confirmAllocations).toHaveBeenCalledTimes(1);
    expect(model.setConfirmed).toHaveBeenCalledTimes(1);
    expect(await confirmedCount()).toBe(before + 1);
  });

  it.each([
    ['an expired booking', { status: 'EXPIRED' }],
    ['a cancelled booking', { status: 'CANCELLED' }],
    ['a cancelled booking that this payment had confirmed', { status: 'CANCELLED', payment_id: payment.paymentId }],
    ['a hold that ends now', { hold_expires_at: now }],
    ['a different amount', { total_amount: 100_001 }],
    ['a different currency', { currency: 'USD' }],
    ['a different payment ID on a confirmed booking', { ...confirmed, payment_id: IDS.tripId }],
  ])('returns 409 for %s', async (_name, changes) => {
    const before = await confirmedCount();
    model.lockBookingForPayment.mockResolvedValue({ ...pending, ...changes });
    const response = await sendResult();
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('BOOKING_NOT_PAYABLE');
    expect(model.confirmAllocations).not.toHaveBeenCalled();
    expect(model.setConfirmed).not.toHaveBeenCalled();
    expect(await confirmedCount()).toBe(before);
  });

  it.each([0, 1])('returns 409 when only %i of 2 seats are still held', async (kept) => {
    model.confirmAllocations.mockResolvedValue(kept);
    const response = await sendResult();
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('BOOKING_NOT_PAYABLE');
    expect(model.setConfirmed).not.toHaveBeenCalled();
  });

  it.each([
    ['ER_DUP_ENTRY', 409, 'BOOKING_NOT_PAYABLE'],
    ['ER_LOCK_DEADLOCK', 503, 'DEPENDENCY_UNAVAILABLE'],
    ['ER_LOCK_WAIT_TIMEOUT', 503, 'DEPENDENCY_UNAVAILABLE'],
  ])('maps %s to %i %s', async (code, status, errorCode) => {
    model.setConfirmed.mockRejectedValue(Object.assign(new Error(code), { code }));
    const response = await sendResult();
    expect(response.status).toBe(status);
    expect(response.body.error.code).toBe(errorCode);
  });

  it('leaves the counter unchanged when commit fails', async () => {
    const before = await confirmedCount();
    model.transaction.mockImplementation(async (work) => {
      await work(connection);
      throw new Error('Commit failed');
    });
    expect((await sendResult()).status).toBe(500);
    expect(model.setConfirmed).toHaveBeenCalledTimes(1);
    expect(await confirmedCount()).toBe(before);
  });

  it.each([
    ['paymentId', 'no'],
    ['paymentReference', 'PAY-TOO-LONG-REFERENCE'],
    ['status', 'PENDING'],
    ['amount', '100000'],
    ['amount', 100.5],
    ['amount', 0],
    ['currency', 'riel'],
    ['paidAt', 'yesterday'],
    ['paidAt', '2026-13-01T00:00:00Z'],
    ['transactionHash', ''],
    ['transactionHash', 'x'.repeat(129)],
  ])('returns 400 for %s = %j', async (field, value) => {
    const response = await sendResult({ ...payment, [field]: value });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(Object.keys(response.body.error.details)).toEqual([field]);
    expect(model.transaction).not.toHaveBeenCalled();
  });

  it('returns 400 without a body, 400 for a malformed ID and 404 for an unknown booking', async () => {
    const empty = await send('post', resultUrl);
    expect(empty.status).toBe(400);
    expect(Object.keys(empty.body.error.details).sort()).toEqual(Object.keys(payment).sort());
    expect((await send('post', '/internal/bookings/no/payment-result').send(payment)).status).toBe(400);
    model.lockBookingForPayment.mockResolvedValue(undefined);
    const missing = await sendResult();
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
  });
});

describe('internal key', () => {
  it.each([
    ['get', bookingUrl],
    ['post', resultUrl],
  ])('%s %s rejects a missing or wrong key', async (method, url) => {
    for (const key of [undefined, 'wrong', 'x'.repeat(config.internalApiKey.length)]) {
      const call = request(app)[method](url);
      if (key) call.set('X-Internal-Key', key);
      const response = await call;
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('FORBIDDEN');
    }
    expect(model.findBooking).not.toHaveBeenCalled();
    expect(model.transaction).not.toHaveBeenCalled();
  });
});
