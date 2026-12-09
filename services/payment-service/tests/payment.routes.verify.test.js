'use strict';
// POST /api/payments/:paymentId/check through the Express app, with Bakong (the only provider).
// Only the network is faked: utils/httpClient (Booking) and fetch (the Bakong Open API, tests/fixtures/bakong.js).
// Payments live in the in-memory table. There is no mock-pay route any more.

jest.mock('../src/models/payment.model');
jest.mock('../src/utils/httpClient');
jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { createPaymentsTable } = require('./fixtures/payments');
const { installBakongStub } = require('./fixtures/bakong');

jest.setTimeout(30_000);

const userId = '3f6c1a52-8d0e-4b7a-9c41-5e2f7d8a9b10';
const otherUserId = '7b1e2d3c-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const bookingId = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';
const unknownId = '00000000-0000-4000-8000-000000000000';

let app, config, callService, provider, table, bakong;

function load() {
  jest.resetModules();
  config = require('../src/config');
  app = require('../src/app');
  ({ callService } = require('../src/utils/httpClient'));
  provider = require('../src/providers');
  table = createPaymentsTable(require('../src/models/payment.model'));
  table.install();
  bakong = installBakongStub();

  // Booking: GET answers a payable booking, POST .../payment-result confirms it.
  callService.mockImplementation(async ({ method = 'GET' }) =>
    method === 'GET'
      ? {
          status: 200,
          body: {
            data: {
              bookingId,
              bookingReference: 'BK-7F3K9Q',
              userId,
              status: 'PENDING_PAYMENT',
              totalAmount: 100_000,
              currency: 'KHR',
              holdExpiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
            },
          },
        }
      : { status: 200, body: { data: { bookingId, status: 'CONFIRMED' } } },
  );
}

const token = (sub = userId, role = 'PASSENGER') => `Bearer ${jwt.sign({ sub, role }, config.jwtSecret)}`;
const post = (path, { auth = token(), body } = {}) => {
  const call = request(app).post(path).set('X-Request-Id', 'route-test-id');
  if (auth) call.set('Authorization', auth);
  return body ? call.send(body) : call;
};
const check = (id, options) => post(`/api/payments/${id}/check`, options);
// The passenger pays the stored QR in their banking app: Bakong now reports it paid.
const payInBank = (id, overrides = {}) =>
  bakong.pay({ md5: row(id).md5, amount: row(id).amount, currency: row(id).currency, ...overrides });
// The passenger's next poll, after the provider-check interval (PAYMENT_PROVIDER_MIN_CHECK_SECONDS).
const nextPoll = () => {
  const later = new Date(Date.now() + 5_000);
  jest.spyOn(require('../src/utils/clock'), 'now').mockImplementation(() => new Date(later));
};
const row = (id) => table.rows.find((r) => r.payment_id === id);
const bookingPosts = () => callService.mock.calls.filter(([options]) => options.method === 'POST');

// A real PENDING payment, made through POST /api/payments.
async function createPayment() {
  const res = await post('/api/payments', { body: { bookingId } });
  expect(res.status).toBe(201);
  return res.body.data;
}

// A stored payment added directly (for statuses or legacy rows the API can't make).
function addPayment({ status = 'PENDING', ...overrides } = {}) {
  const paymentId = '9a8b7c6d-5e4f-4a3b-8c1d-0e9f8a7b6c5d';
  table.add(
    {
      paymentId,
      paymentReference: 'PAY-K7Q2M9XD',
      bookingId,
      bookingReference: 'BK-7F3K9Q',
      userId,
      amount: 100_000,
      currency: 'KHR',
      provider: 'BAKONG',
      qrString: '00020101021229',
      md5: 'a'.repeat(32),
      expiresAt: new Date(Date.now() + 5 * 60_000),
      createdAt: new Date(),
      ...overrides,
    },
    status,
  );
  return paymentId;
}

const expectError = (res, status, code) => {
  expect(res.status).toBe(status);
  expect(res.body.error).toMatchObject({ code, requestId: 'route-test-id' });
};

beforeEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
  load();
});

describe('the Bakong flow over HTTP: create -> pay in the bank app -> check', () => {
  it('ends with a PAID payment and a CONFIRMED booking', async () => {
    const created = await createPayment();
    expect(created.provider).toBe('BAKONG');

    const unpaid = await check(created.paymentId);
    expect(unpaid.body.data).toMatchObject({ status: 'PENDING' });
    payInBank(created.paymentId);
    nextPoll();

    const checked = await check(created.paymentId);
    expect(checked.status).toBe(200);
    expect(checked.body.data).toMatchObject({
      paymentId: created.paymentId,
      status: 'PAID',
      amount: 100_000,
      currency: 'KHR',
      bookingNotified: true,
      bookingStatus: 'CONFIRMED',
    });
    expect(checked.body.data.paidAt).toEqual(expect.any(String));
    expect(bookingPosts()).toHaveLength(1);
    // Bakong was asked with the stored md5 and the Bearer token, at the configured URL.
    expect(bakong.calls.map((call) => call.md5)).toEqual([row(created.paymentId).md5, row(created.paymentId).md5]);
    expect(bakong.calls[0]).toMatchObject({
      url: `${process.env.BAKONG_API_URL}/v1/check_transaction_by_md5`,
      authorization: `Bearer ${process.env.BAKONG_API_TOKEN}`,
    });
  });

  it('no response contains the md5, the transaction hash, the Bakong token or the internal key', async () => {
    const created = await createPayment();
    payInBank(created.paymentId);
    const responses = [await check(created.paymentId)];
    const text = JSON.stringify(responses.map((res) => [res.body, res.headers]));
    const stored = row(created.paymentId);
    expect(stored.status).toBe('PAID');
    expect(text).not.toContain(stored.md5);
    expect(text).not.toContain(stored.transaction_hash);
    expect(text).not.toContain(process.env.BAKONG_API_TOKEN);
    expect(text).not.toContain(process.env.INTERNAL_API_KEY);
  });

  it('Bakong "Transaction failed." (errorCode 3): FAILED, and Booking is not told', async () => {
    const created = await createPayment();
    bakong.fail(row(created.paymentId).md5);
    expect((await check(created.paymentId)).body.data).toMatchObject({ status: 'FAILED', bookingNotified: false });
    expect(bookingPosts()).toHaveLength(0);
  });

  it('a wrong amount reported by Bakong: never PAID, flagged for reconciliation', async () => {
    const created = await createPayment();
    payInBank(created.paymentId, { amount: 1 });
    expect((await check(created.paymentId)).body.data.status).toBe('FAILED');
    expect(row(created.paymentId)).toMatchObject({ needs_reconciliation: 1, transaction_hash: null });
    expect(bookingPosts()).toHaveLength(0);
  });
});

describe('POST /api/payments/:paymentId/check', () => {
  it('200 for the owner: an unpaid payment stays PENDING', async () => {
    const created = await createPayment();
    const res = await check(created.paymentId);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'PENDING', bookingNotified: false, bookingStatus: null });
  });

  it('401 without a token, 403 for an admin', async () => {
    const created = await createPayment();
    expectError(await check(created.paymentId, { auth: null }), 401, 'UNAUTHORIZED');
    expectError(await check(created.paymentId, { auth: token('admin-1', 'ADMIN') }), 403, 'FORBIDDEN');
  });

  it('400 for an invalid payment ID', async () => {
    const res = await check('not-a-uuid');
    expectError(res, 400, 'VALIDATION_ERROR');
    expect(res.body.error.details).toEqual({ paymentId: 'Must be a UUID.' });
  });

  it('404 for an unknown payment and for another passenger’s payment', async () => {
    const created = await createPayment();
    payInBank(created.paymentId);
    expectError(await check(unknownId), 404, 'NOT_FOUND');
    expectError(await check(created.paymentId, { auth: token(otherUserId) }), 404, 'NOT_FOUND');
    expect(row(created.paymentId).status).toBe('PENDING'); // not recorded by someone else's check
    expect(bakong.calls).toHaveLength(0);
  });

  it('503 when the provider fails, and nothing changes', async () => {
    const created = await createPayment();
    jest.spyOn(provider, 'checkStatus').mockRejectedValue(new Error('down'));
    expectError(await check(created.paymentId), 503, 'DEPENDENCY_UNAVAILABLE');
    expect(row(created.paymentId).status).toBe('PENDING');
  });

  it.each([
    ['a timeout', () => Promise.reject(new DOMException('timeout', 'TimeoutError'))],
    ['HTTP 429', () => ({ status: 429 })],
    ['HTTP 401 (expired token)', () => ({ status: 401 })],
    ['HTTP 503', () => ({ status: 503 })],
    ['errorCode 6 (unauthorized)', () => ({ body: { responseCode: 1, errorCode: 6, data: null } })],
  ])('503 when Bakong answers with %s, without the token, and nothing changes', async (_name, answer) => {
    const created = await createPayment();
    bakong.respond(answer);
    const res = await check(created.paymentId);
    expectError(res, 503, 'DEPENDENCY_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toContain(process.env.BAKONG_API_TOKEN);
    expect(row(created.paymentId)).toMatchObject({ status: 'PENDING', needs_reconciliation: 0 });
  });

  it('ignores an amount, currency, status, hash or user sent by the client', async () => {
    const created = await createPayment();
    const body = { amount: 1, currency: 'USD', status: 'PAID', transactionHash: 'fake', userId: otherUserId };

    const unpaid = await check(created.paymentId, { body });
    expect(unpaid.body.data).toMatchObject({ status: 'PENDING', amount: 100_000, currency: 'KHR' });
    expect(row(created.paymentId)).toMatchObject({ status: 'PENDING', transaction_hash: null });

    payInBank(created.paymentId);
    nextPoll();
    const paid = await check(created.paymentId, { body });
    expect(paid.body.data).toMatchObject({ status: 'PAID', amount: 100_000, currency: 'KHR' });
    expect(row(created.paymentId).transaction_hash).not.toBe('fake');
    expect(bookingPosts()[0][0].body).toMatchObject({ amount: 100_000, currency: 'KHR' });
  });
});

// The mock provider and its mock-pay route were removed: a payment is paid only in a real banking app.
describe('POST /api/payments/:paymentId/mock-pay (removed)', () => {
  const mockPay = (id, options) => post(`/api/payments/${id}/mock-pay`, options);

  it('404 like an unknown path, even for the owner of a PENDING payment, and nothing is paid', async () => {
    const created = await createPayment();
    const res = await mockPay(created.paymentId);
    expectError(res, 404, 'NOT_FOUND');
    expect(res.body.error.message).toBe(`No route for POST /api/payments/${created.paymentId}/mock-pay.`);
    expect(row(created.paymentId).status).toBe('PENDING');
    expect(bakong.calls).toHaveLength(0);
  });

  it('404 without a token too: the route does not exist', async () => {
    expectError(await mockPay(addPayment(), { auth: null }), 404, 'NOT_FOUND');
  });

  it('the check route still exists (auth applies)', async () => {
    expectError(await check(addPayment(), { auth: null }), 401, 'UNAUTHORIZED');
  });
});

// A MOCK payment stored before the mock provider was removed was never a real QR.
describe('legacy MOCK payments', () => {
  it('a check answers the stored state and never sends its md5 to Bakong', async () => {
    const paymentId = addPayment({ provider: 'MOCK', qrString: 'MOCK-KHQR|PAY-K7Q2M9XD|100000|KHR' });
    const res = await check(paymentId);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'PENDING', provider: 'MOCK' });
    expect(bakong.calls).toHaveLength(0);
    expect(row(paymentId).status).toBe('PENDING');
  });
});
