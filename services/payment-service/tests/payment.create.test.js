'use strict';

jest.mock('../src/models/payment.model');
jest.mock('../src/clients/booking.client');
jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { BakongKHQR } = require('bakong-khqr');
const { createPaymentsTable, duplicate } = require('./fixtures/payments');

jest.setTimeout(30_000); // KHQR and PNG generation for many requests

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

// Loads the app (Bakong, the only provider) backed by an in-memory table. Creating a payment makes a real KHQR
// locally with the SDK: no network call.
let app, config, bookingClient, model, provider, clock, table;
function load(env = {}) {
  Object.assign(process.env, env);
  jest.resetModules();
  config = require('../src/config');
  app = require('../src/app');
  bookingClient = require('../src/clients/booking.client');
  model = require('../src/models/payment.model');
  provider = require('../src/providers');
  clock = require('../src/utils/clock');
  table = createPaymentsTable(model);
  table.install();
  bookingClient.getBooking.mockResolvedValue(booking);
  jest.spyOn(provider, 'createQr');
}

const existing = (overrides = {}) => ({
  paymentId: '9a8b7c6d-5e4f-4a3b-8c1d-0e9f8a7b6c5d',
  paymentReference: 'PAY-K7Q2M9XD',
  bookingId,
  bookingReference: 'BK-7F3K9Q',
  userId,
  amount: 100_000,
  currency: 'KHR',
  provider: 'BAKONG',
  qrString: '00020101021229180014test_account@test5303116540610000063040000',
  md5: 'a'.repeat(32),
  expiresAt: new Date(holdExpiresAt),
  createdAt: new Date(),
  ...overrides,
});

const token = (role) => `Bearer ${jwt.sign({ sub: userId, role }, config.jwtSecret)}`;
const create = (body = { bookingId }) =>
  request(app)
    .post('/api/payments')
    .set('Authorization', token('PASSENGER'))
    .set('X-Request-Id', 'create-test-id')
    .send(body);

const expectNotPayable = (res) => {
  expect(res.status).toBe(409);
  expect(res.body.error).toMatchObject({ code: 'BOOKING_NOT_PAYABLE', requestId: 'create-test-id' });
};

describe('Bakong provider', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
    load();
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
        provider: 'BAKONG',
        // PAYMENT_QR_HOLD_BUFFER_SECONDS (default 60) before the hold ends.
        expiresAt: new Date(new Date(holdExpiresAt).getTime() - 60_000).toISOString(),
        paidAt: null,
      });
      expect(data.paymentReference).toMatch(/^PAY-[2-9A-HJ-NP-Z]{8}$/);
      expect(data.qrImage).toMatch(/^data:image\/png;base64,/);
      expect(bookingClient.getBooking).toHaveBeenCalledWith(bookingId, 'create-test-id');
      expect(BakongKHQR.verify(data.qrString).isValid).toBe(true);
      expect(BakongKHQR.decode(data.qrString).data).toMatchObject({
        billNumber: data.paymentReference, // the unique payment reference
        transactionAmount: '100000',
        transactionCurrency: '116', // KHR
      });
    });

    it('ignores an amount, currency, user or status sent by the client', async () => {
      const res = await create({ bookingId, amount: 1, totalAmount: 1, currency: 'USD', userId: 'x', status: 'PAID' });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ amount: 100_000, currency: 'KHR', status: 'PENDING' });
      expect(table.rows[0].user_id).toBe(userId);
    });

    it('stores the md5 but never returns it', async () => {
      const res = await create();
      expect(table.rows[0].md5).toMatch(/^[0-9a-f]{32}$/);
      expect(res.body.data).not.toHaveProperty('md5');
      expect(JSON.stringify(res.body)).not.toContain(table.rows[0].md5);
    });
  });

  describe('hold expiry', () => {
    let now;
    beforeEach(() => {
      now = new Date(Date.now());
      jest.spyOn(clock, 'now').mockImplementation(() => new Date(now));
    });
    const afterHold = () => {
      now = new Date(new Date(holdExpiresAt).getTime() + 1);
    };

    it('201 when the hold is valid when fetched and still valid before the QR', async () => {
      expect((await create()).status).toBe(201);
      expect(provider.createQr).toHaveBeenCalledTimes(1);
    });

    it('409 when the hold has expired but Booking still says PENDING_PAYMENT', async () => {
      afterHold();
      expectNotPayable(await create());
      expect(model.withBookingLock).not.toHaveBeenCalled();
    });

    it('409 when the hold ends exactly now (expiresAt must be later than now)', async () => {
      now = new Date(holdExpiresAt);
      expectNotPayable(await create());
    });

    // Issue #9 audit, E1: a QR must leave PAYMENT_QR_HOLD_BUFFER_SECONDS (60) between its deadline and the hold.
    it('409 and no QR when only the buffer (60 s) or less is left on the hold', async () => {
      now = new Date(new Date(holdExpiresAt).getTime() - 60_000);
      expectNotPayable(await create());
      now = new Date(new Date(holdExpiresAt).getTime() - 30_000);
      expectNotPayable(await create());
      expect(provider.createQr).not.toHaveBeenCalled();
      expect(table.rows).toHaveLength(0);
    });

    it('201 with a short QR when just over the buffer is left: it still ends 60 s before the hold', async () => {
      now = new Date(new Date(holdExpiresAt).getTime() - 61_000);
      const res = await create();
      expect(res.status).toBe(201);
      expect(res.body.data.expiresAt).toBe(new Date(new Date(holdExpiresAt).getTime() - 60_000).toISOString());
    });

    it('409, no QR and no payment when the hold expires between the Booking check and the QR', async () => {
      table.hooks.onLock = afterHold; // e.g. while waiting for the lock
      expectNotPayable(await create());
      expect(provider.createQr).not.toHaveBeenCalled();
      expect(table.rows).toHaveLength(0);
    });

    it('409, no QR and nothing changed when the hold expires immediately before the QR', async () => {
      table.add(existing({ expiresAt: new Date(Date.now() - 1000) }));
      table.hooks.onExpire = afterHold; // the last step before the QR
      expectNotPayable(await create());
      expect(provider.createQr).not.toHaveBeenCalled();
      expect(table.rows.map((row) => row.status)).toEqual(['PENDING']); // rolled back
    });
  });

  // NBC: "The QR code time-out shall not exceed 10 mins."
  describe('QR lifetime: at most 10 minutes', () => {
    const TEN_MINUTES = 10 * 60_000;
    let now;
    beforeEach(() => {
      // Starts at the real time: the Bakong SDK refuses an expiry in the past (it reads Date.now() itself).
      now = new Date(Date.now());
      jest.spyOn(clock, 'now').mockImplementation(() => new Date(now));
    });
    const holdFor = (ms) =>
      bookingClient.getBooking.mockResolvedValue({
        ...booking,
        holdExpiresAt: new Date(now.getTime() + ms).toISOString(),
      });
    const qrExpiry = (qrString) => Number(BakongKHQR.decode(qrString).data.expirationTimestamp);

    it('a 5-minute hold: the QR expires 60 seconds before the hold (PAYMENT_QR_HOLD_BUFFER_SECONDS)', async () => {
      holdFor(5 * 60_000);
      const res = await create();
      const deadline = new Date(now.getTime() + 5 * 60_000 - 60_000);
      expect(res.body.data.expiresAt).toBe(deadline.toISOString());
      expect(table.rows[0].expires_at).toEqual(deadline);
      expect(qrExpiry(res.body.data.qrString)).toBe(deadline.getTime());
    });

    it('a 30-minute hold: the QR, the payment and the stored row expire 10 minutes after creation', async () => {
      holdFor(30 * 60_000);
      const res = await create();
      const cap = new Date(now.getTime() + TEN_MINUTES);
      expect(res.status).toBe(201);
      expect(res.body.data.expiresAt).toBe(cap.toISOString());
      expect(new Date(res.body.data.expiresAt) - new Date(res.body.data.createdAt)).toBe(TEN_MINUTES);
      expect(table.rows[0].expires_at).toEqual(cap);
      expect(provider.createQr).toHaveBeenCalledWith(expect.objectContaining({ expiresAt: cap }));
      expect(qrExpiry(res.body.data.qrString)).toBe(cap.getTime());
    });

    it('after 10 minutes, with the hold still running, the expired QR is not reused: a new one is made', async () => {
      holdFor(30 * 60_000);
      const first = await create();
      now = new Date(now.getTime() + TEN_MINUTES); // exactly at the QR deadline: no longer payable
      const second = await create();
      expect(second.status).toBe(201);
      expect(second.body.data.paymentId).not.toBe(first.body.data.paymentId);
      expect(table.rows.map((row) => row.status)).toEqual(['EXPIRED', 'PENDING']);
    });

    it('one millisecond before the QR deadline, the same payment is returned', async () => {
      holdFor(30 * 60_000);
      const first = await create();
      now = new Date(now.getTime() + TEN_MINUTES - 1);
      const second = await create();
      expect(second.status).toBe(200);
      expect(second.body.data.paymentId).toBe(first.body.data.paymentId);
    });
  });

  describe('no duplicates', () => {
    it('200 with the same payment on a repeated request', async () => {
      const first = await create();
      const second = await create();
      expect(second.status).toBe(200);
      expect(second.body.data).toEqual(first.body.data);
      expect(table.rows).toHaveLength(1);
    });

    it('10 simultaneous requests make one payment: one 201, nine 200 with the same payment', async () => {
      const responses = await Promise.all(Array.from({ length: 10 }, () => create()));
      expect(responses.map((res) => res.status).sort()).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);
      expect(new Set(responses.map((res) => res.body.data.paymentId)).size).toBe(1);
      expect(table.rows).toHaveLength(1);
    });

    it('a simultaneous first insert that loses on the unique key returns the winner with 200', async () => {
      // The other request committed after this one's locking read: the insert hits the unique key,
      // and the retry finds the winner's payment.
      table.hooks.onInsert = () => {
        table.hooks.onInsert = undefined;
        table.hooks.onLock = () => {
          table.hooks.onLock = undefined;
          table.add(existing({ provider: provider.name }));
        };
        throw duplicate();
      };
      const res = await create();
      expect(res.status).toBe(200);
      expect(res.body.data.paymentReference).toBe('PAY-K7Q2M9XD');
      expect(table.rows).toHaveLength(1);
    });

    it('retries when MySQL picks the transaction as a deadlock victim', async () => {
      table.hooks.onInsert = () => {
        table.hooks.onInsert = undefined;
        throw Object.assign(new Error('Deadlock'), { code: 'ER_LOCK_DEADLOCK' });
      };
      expect((await create()).status).toBe(201);
      expect(table.rows).toHaveLength(1);
    });

    it('an overdue PENDING payment is expired and replaced', async () => {
      table.add(existing({ provider: provider.name, expiresAt: new Date(Date.now() - 1000) }));
      const res = await create();
      expect(res.status).toBe(201);
      expect(table.rows.map((row) => row.status)).toEqual(['EXPIRED', 'PENDING']);
    });

    it('stops after three duplicate errors', async () => {
      table.hooks.onInsert = () => {
        throw duplicate();
      };
      expect((await create()).status).toBe(500);
      expect(model.withBookingLock).toHaveBeenCalledTimes(3);
      expect(table.rows).toHaveLength(0);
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
      expect(table.rows).toHaveLength(0);
    });

    it.each(['CONFIRMED', 'EXPIRED', 'CANCELLED'])('409 when the booking is %s', async (status) => {
      bookingClient.getBooking.mockResolvedValue({ ...booking, status });
      expectNotPayable(await create());
    });

    it('409 when the booking is already paid, even if Booking was not told yet', async () => {
      table.add(existing(), 'PAID');
      expectNotPayable(await create());
      expect(table.rows).toHaveLength(1);
      expect(provider.createQr).not.toHaveBeenCalled();
    });

    it('503 when Booking is down', async () => {
      const AppError = require('../src/utils/AppError');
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
      expect(table.rows).toHaveLength(0);
    });
  });
});

// MOCK payments stored before the mock provider was removed: never reused, never touched once settled.
describe('legacy MOCK payments', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
    load();
  });

  it('a pending MOCK payment is never returned: it is expired, kept, and a BAKONG one is made', async () => {
    table.add(existing({ provider: 'MOCK', qrString: 'MOCK-KHQR|PAY-K7Q2M9XD|100000|KHR' }));
    const res = await create();
    expect(res.status).toBe(201);
    expect(res.body.data.provider).toBe('BAKONG');
    expect(BakongKHQR.verify(res.body.data.qrString).isValid).toBe(true);
    expect(table.rows.map((row) => [row.provider, row.status])).toEqual([
      ['MOCK', 'EXPIRED'],
      ['BAKONG', 'PENDING'],
    ]);
    expect((await create()).status).toBe(200); // the BAKONG one is reused from now on
  });

  it('a PAID MOCK payment is never expired: 409 and nothing changes', async () => {
    table.add(existing({ provider: 'MOCK' }), 'PAID');
    expectNotPayable(await create());
    expect(table.rows.map((row) => row.status)).toEqual(['PAID']);
  });

  it('an unexpired pending BAKONG payment is kept: it is a real QR that may have been paid', async () => {
    table.add(existing());
    const res = await create();
    expect(res.status).toBe(200);
    expect(res.body.data.provider).toBe('BAKONG');
    expect(table.rows).toHaveLength(1);
  });
});

describe('PAYMENT_QR_EXPIRY_MINUTES', () => {
  afterEach(() => {
    delete process.env.PAYMENT_QR_EXPIRY_MINUTES;
  });

  it('a 5-minute setting caps the QR at 5 minutes even with a longer hold', async () => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
    load({ PAYMENT_QR_EXPIRY_MINUTES: '5' });
    const now = new Date(Date.now());
    jest.spyOn(clock, 'now').mockImplementation(() => new Date(now));
    bookingClient.getBooking.mockResolvedValue({
      ...booking,
      holdExpiresAt: new Date(now.getTime() + 30 * 60_000).toISOString(),
    });
    const res = await create();
    const cap = now.getTime() + 5 * 60_000;
    expect(res.status).toBe(201);
    expect(new Date(res.body.data.expiresAt).getTime()).toBe(cap);
    expect(Number(BakongKHQR.decode(res.body.data.qrString).data.expirationTimestamp)).toBe(cap);
  });
});

describe('PAYMENT_QR_HOLD_BUFFER_SECONDS', () => {
  afterEach(() => {
    delete process.env.PAYMENT_QR_HOLD_BUFFER_SECONDS;
  });

  it.each([
    ['0', 0],
    ['120', 120_000],
  ])('%s: the QR ends that long before a 5-minute hold', async (value, bufferMs) => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
    load({ PAYMENT_QR_HOLD_BUFFER_SECONDS: value });
    const now = new Date(Date.now());
    jest.spyOn(clock, 'now').mockImplementation(() => new Date(now));
    const hold = now.getTime() + 5 * 60_000;
    bookingClient.getBooking.mockResolvedValue({ ...booking, holdExpiresAt: new Date(hold).toISOString() });
    const res = await create();
    expect(res.status).toBe(201);
    expect(new Date(res.body.data.expiresAt).getTime()).toBe(hold - bufferMs);
    expect(Number(BakongKHQR.decode(res.body.data.qrString).data.expirationTimestamp)).toBe(hold - bufferMs);
  });
});

describe('createPayment', () => {
  it('logs no md5, token or QR', async () => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
    load();
    const logger = require('../src/utils/logger');
    const info = jest.spyOn(logger, 'info');
    await create();
    const logged = JSON.stringify(info.mock.calls);
    expect(logged).not.toContain(table.rows[0].md5);
    expect(logged).not.toContain(process.env.BAKONG_API_TOKEN);
    expect(logged).not.toContain(table.rows[0].qr_string);
  });
});
