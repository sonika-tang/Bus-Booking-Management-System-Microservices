'use strict';

jest.mock('../src/models/payment.model');
jest.mock('../src/clients/booking.client');
jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const config = require('../src/config');
const app = require('../src/app');
const bookingClient = require('../src/clients/booking.client');
const model = require('../src/models/payment.model');
const AppError = require('../src/utils/AppError');

const userId = '3f6c1a52-8d0e-4b7a-9c41-5e2f7d8a9b10';
const bookingId = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';
const holdExpiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
const booking = {
  bookingId,
  bookingReference: 'BK-7F3K9Q',
  userId,
  status: 'PENDING_PAYMENT',
  totalAmount: 100_000,
  currency: 'KHR',
  holdExpiresAt,
};

let rows; // in-memory payments table

function addRow(payment, status = 'PENDING') {
  rows.push({
    payment_id: payment.paymentId,
    payment_reference: payment.paymentReference,
    booking_id: payment.bookingId,
    booking_reference: payment.bookingReference,
    user_id: payment.userId,
    amount: payment.amount,
    currency: payment.currency,
    status,
    provider: payment.provider,
    qr_string: payment.qrString,
    md5: payment.md5,
    expires_at: payment.expiresAt,
    paid_at: null,
    created_at: payment.createdAt,
  });
}

const existing = (overrides = {}) => ({
  paymentId: '9a8b7c6d-5e4f-4a3b-8c1d-0e9f8a7b6c5d',
  paymentReference: 'PAY-K7Q2M9XD',
  bookingId,
  bookingReference: 'BK-7F3K9Q',
  userId,
  amount: 100_000,
  currency: 'KHR',
  provider: 'MOCK',
  qrString: 'MOCK-KHQR|PAY-K7Q2M9XD|100000|KHR',
  md5: 'a'.repeat(32),
  expiresAt: new Date(holdExpiresAt),
  createdAt: new Date(),
  ...overrides,
});

const duplicate = () => Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
const token = (role) => `Bearer ${jwt.sign({ sub: userId, role }, config.jwtSecret)}`;
const create = (body = { bookingId }) =>
  request(app)
    .post('/api/payments')
    .set('Authorization', token('PASSENGER'))
    .set('X-Request-Id', 'create-test-id')
    .send(body);

beforeEach(() => {
  jest.resetAllMocks();
  rows = [];
  bookingClient.getBooking.mockResolvedValue(booking);
  model.findById.mockImplementation(async (id) => rows.find((row) => row.payment_id === id) || null);
  model.findActiveByBookingId.mockImplementation(async (id) =>
    rows.filter((row) => row.booking_id === id && ['PENDING', 'PAID'].includes(row.status)),
  );
  model.insert.mockImplementation(async (payment) => {
    if (rows.some((row) => row.booking_id === payment.bookingId && row.status === 'PENDING')) throw duplicate();
    addRow(payment);
  });
  model.expireOverdue.mockImplementation(async (id, now) => {
    for (const row of rows) {
      if (row.booking_id === id && row.status === 'PENDING' && row.expires_at <= now) row.status = 'EXPIRED';
    }
  });
});

describe('success', () => {
  it('201: payment object, with amount, currency and deadline from Booking', async () => {
    const res = await create();
    expect(res.status).toBe(201);
    const { data } = res.body;
    expect(data).toMatchObject({
      bookingId,
      bookingReference: 'BK-7F3K9Q',
      amount: 100_000,
      currency: 'KHR',
      status: 'PENDING',
      provider: 'MOCK',
      expiresAt: holdExpiresAt,
      paidAt: null,
    });
    expect(data.paymentReference).toMatch(/^PAY-[2-9A-HJ-NP-Z]{8}$/);
    expect(data.qrString).toBe(`MOCK-KHQR|${data.paymentReference}|100000|KHR`);
    expect(data.qrImage).toMatch(/^data:image\/png;base64,/);
    expect(bookingClient.getBooking).toHaveBeenCalledWith(bookingId, 'create-test-id');
  });

  it('ignores an amount, currency, user or status sent by the client', async () => {
    const res = await create({ bookingId, amount: 1, totalAmount: 1, currency: 'USD', userId: 'x', status: 'PAID' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ amount: 100_000, currency: 'KHR', status: 'PENDING' });
    expect(rows[0].user_id).toBe(userId);
  });

  it('stores the md5 but never returns it', async () => {
    const res = await create();
    expect(rows[0].md5).toMatch(/^[0-9a-f]{32}$/);
    expect(res.body.data).not.toHaveProperty('md5');
    expect(JSON.stringify(res.body)).not.toContain(rows[0].md5);
  });
});

describe('no duplicates', () => {
  it('200 with the same payment on a repeated request', async () => {
    const first = await create();
    const second = await create();
    expect(second.status).toBe(200);
    expect(second.body.data).toEqual(first.body.data);
    expect(rows).toHaveLength(1);
  });

  it('a simultaneous request that loses the race returns the winner with 200', async () => {
    model.insert.mockImplementationOnce(async () => {
      addRow(existing());
      throw duplicate();
    });
    const res = await create();
    expect(res.status).toBe(200);
    expect(res.body.data.paymentReference).toBe('PAY-K7Q2M9XD');
  });

  it('an overdue PENDING payment is expired and replaced', async () => {
    addRow(existing({ expiresAt: new Date(Date.now() - 1000) }));
    const res = await create();
    expect(res.status).toBe(201);
    expect(rows.map((row) => row.status)).toEqual(['EXPIRED', 'PENDING']);
  });

  it('stops after three duplicate errors', async () => {
    model.insert.mockRejectedValue(duplicate());
    expect((await create()).status).toBe(500);
    expect(model.insert).toHaveBeenCalledTimes(3);
  });
});

describe('rejected', () => {
  it.each([undefined, {}, { bookingId: 'no' }, { bookingId: 5 }])('400 for body %j', async (body) => {
    const call = request(app).post('/api/payments').set('Authorization', token('PASSENGER'));
    const res = await (body ? call.send(body) : call);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'VALIDATION_ERROR', details: { bookingId: 'Must be a UUID.' } });
    expect(bookingClient.getBooking).not.toHaveBeenCalled();
  });

  it('401 without a token, 403 for an admin', async () => {
    expect((await request(app).post('/api/payments').send({ bookingId })).status).toBe(401);
    const admin = await request(app).post('/api/payments').set('Authorization', token('ADMIN')).send({ bookingId });
    expect(admin.status).toBe(403);
  });

  it('404 for a missing booking and for another passenger’s booking', async () => {
    bookingClient.getBooking.mockResolvedValueOnce(null);
    expect((await create()).body.error.code).toBe('NOT_FOUND');
    bookingClient.getBooking.mockResolvedValueOnce({ ...booking, userId: 'someone-else' });
    expect((await create()).status).toBe(404);
  });

  it.each(['CONFIRMED', 'EXPIRED', 'CANCELLED'])('409 when the booking is %s', async (status) => {
    bookingClient.getBooking.mockResolvedValue({ ...booking, status });
    const res = await create();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BOOKING_NOT_PAYABLE');
  });

  it('409 when the hold has expired but Booking still says PENDING_PAYMENT', async () => {
    bookingClient.getBooking.mockResolvedValue({ ...booking, holdExpiresAt: new Date(Date.now() - 1).toISOString() });
    expect((await create()).body.error.code).toBe('BOOKING_NOT_PAYABLE');
  });

  it('409 when the booking is already paid, even if Booking was not told yet', async () => {
    addRow(existing(), 'PAID');
    const res = await create();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('BOOKING_NOT_PAYABLE');
    expect(rows).toHaveLength(1);
  });

  it('503 when Booking is down', async () => {
    bookingClient.getBooking.mockRejectedValue(new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'down'));
    expect((await create()).body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
  });

  it.each([
    { totalAmount: 0 },
    { totalAmount: 1.5 },
    { totalAmount: '100' },
    { currency: 'USD' },
    { holdExpiresAt: 'soon' },
    { holdExpiresAt: null },
  ])('503 for invalid booking data %j', async (bad) => {
    bookingClient.getBooking.mockResolvedValue({ ...booking, ...bad });
    expect((await create()).status).toBe(503);
    expect(rows).toHaveLength(0);
  });
});
