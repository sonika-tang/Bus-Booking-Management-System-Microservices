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

const userId = '3f6c1a52-8d0e-4b7a-9c41-5e2f7d8a9b10';
const paymentId = '9a8b7c6d-5e4f-4a3b-8c1d-0e9f8a7b6c5d';
const row = {
  payment_id: paymentId,
  payment_reference: 'PAY-K7Q2M9XD',
  booking_id: 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f',
  booking_reference: 'BK-7F3K9Q',
  user_id: userId,
  amount: 100_000,
  currency: 'KHR',
  status: 'PENDING',
  provider: 'BAKONG',
  qr_string: '00020101021229180014test_account@test5303116540610000063040000',
  md5: 'a'.repeat(32),
  expires_at: new Date('2026-12-01T02:20:00.123Z'),
  paid_at: null,
  created_at: new Date('2026-12-01T02:16:10.456Z'),
};

const get = (id = paymentId, sub = userId, role = 'PASSENGER') =>
  request(app)
    .get(`/api/payments/${id}`)
    .set('Authorization', `Bearer ${jwt.sign({ sub, role }, config.jwtSecret)}`);

beforeEach(() => {
  jest.resetAllMocks();
  model.findById.mockResolvedValue(row);
});

it('200 for the owner, without md5 and without calling Booking', async () => {
  const res = await get();
  expect(res.status).toBe(200);
  expect(res.body.data).toEqual({
    paymentId,
    paymentReference: 'PAY-K7Q2M9XD',
    bookingId: row.booking_id,
    bookingReference: 'BK-7F3K9Q',
    amount: 100_000,
    currency: 'KHR',
    status: 'PENDING',
    provider: 'BAKONG',
    qrString: row.qr_string,
    qrImage: expect.stringMatching(/^data:image\/png;base64,/),
    expiresAt: '2026-12-01T02:20:00.123Z',
    paidAt: null,
    createdAt: '2026-12-01T02:16:10.456Z',
  });
  expect(bookingClient.getBooking).not.toHaveBeenCalled();
});

it('200 for an admin', async () => {
  expect((await get(paymentId, 'admin-1', 'ADMIN')).status).toBe(200);
});

it('404 for another passenger and for a missing payment', async () => {
  expect((await get(paymentId, 'someone-else')).status).toBe(404);
  model.findById.mockResolvedValue(null);
  expect((await get()).body.error.code).toBe('NOT_FOUND');
});

it('400 for an invalid ID, 401 without a token', async () => {
  expect((await get('no')).status).toBe(400);
  expect((await request(app).get(`/api/payments/${paymentId}`)).status).toBe(401);
});

// A screenshot or a frontend "success" is never proof: no endpoint accepts a status from the client.
// Only the verification service (#9) may record a payment as PAID, after the provider confirms it.
it.each([
  ['patch', `/api/payments/${paymentId}`],
  ['put', `/api/payments/${paymentId}`],
  ['post', `/api/payments/${paymentId}/status`],
  ['post', `/api/payments/${paymentId}/confirm`],
])('no client can mark a payment PAID: %s %s answers 404 and changes nothing', async (method, path) => {
  const call = request(app)[method](path);
  const res = await call
    .set('Authorization', `Bearer ${jwt.sign({ sub: userId, role: 'PASSENGER' }, config.jwtSecret)}`)
    .send({ status: 'PAID', transactionHash: 'from-a-screenshot', paidAt: new Date().toISOString() });
  expect(res.status).toBe(404);
  expect(model.withBookingLock).not.toHaveBeenCalled();
});
