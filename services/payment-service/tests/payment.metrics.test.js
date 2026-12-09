'use strict';
// payments_total, payment_provider_requests_total and payment_provider_request_duration_seconds, read from
// GET /metrics after real flows (in-memory payments table, Booking faked through httpClient, Bakong through fetch).

jest.mock('../src/models/payment.model');
jest.mock('../src/utils/httpClient');
jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const { createPaymentsTable } = require('./fixtures/payments');
const { installBakongStub } = require('./fixtures/bakong');

jest.setTimeout(30_000);

const userId = '3f6c1a52-8d0e-4b7a-9c41-5e2f7d8a9b10';
const bookingId = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';

let app, config, callService, provider, clock, table, bakong, now, holdExpiresAt;

function load() {
  jest.resetModules();
  config = require('../src/config');
  app = require('../src/app');
  ({ callService } = require('../src/utils/httpClient'));
  provider = require('../src/providers');
  clock = require('../src/utils/clock');
  table = createPaymentsTable(require('../src/models/payment.model'));
  table.install();
  bakong = installBakongStub();

  now = new Date(Date.now());
  holdExpiresAt = new Date(now.getTime() + 5 * 60_000);
  jest.spyOn(clock, 'now').mockImplementation(() => new Date(now));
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
              holdExpiresAt: holdExpiresAt.toISOString(),
            },
          },
        }
      : { status: 200, body: { data: { status: 'CONFIRMED' } } },
  );
}

const auth = () => `Bearer ${jwt.sign({ sub: userId, role: 'PASSENGER' }, config.jwtSecret)}`;
const post = (path, body) => {
  const call = request(app).post(path).set('Authorization', auth());
  return body ? call.send(body) : call;
};
const metrics = async () => (await request(app).get('/metrics')).text;
// The value of one series, e.g. value(text, 'payments_total', { status: 'PAID', provider: 'BAKONG' }).
function value(text, name, labels) {
  const line = text
    .split('\n')
    .find(
      (l) => l.startsWith(`${name}{`) && Object.entries(labels).every(([key, val]) => l.includes(`${key}="${val}"`)),
    );
  return line === undefined ? undefined : Number(line.split(' ').at(-1));
}
const advance = (ms) => {
  now = new Date(now.getTime() + ms);
};

beforeEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
  load();
});

// The passenger pays the stored QR in their banking app.
const payInBank = (paymentId, overrides = {}) => {
  const stored = table.rows.find((r) => r.payment_id === paymentId);
  return bakong.pay({ md5: stored.md5, amount: stored.amount, currency: stored.currency, ...overrides });
};

it('every series exists from the start, at 0, for BAKONG only (no MOCK series any more)', async () => {
  const text = await metrics();
  expect(text).not.toContain('provider="MOCK"');
  for (const providerName of ['BAKONG']) {
    for (const status of ['PENDING', 'PAID', 'FAILED', 'EXPIRED']) {
      expect(value(text, 'payments_total', { status, provider: providerName })).toBe(0);
    }
    for (const result of ['PAID', 'NOT_FOUND', 'FAILED', 'error', 'invalid']) {
      expect(value(text, 'payment_provider_requests_total', { provider: providerName, result })).toBe(0);
    }
  }
});

it('create -> check (not found) -> paid in the bank -> check (paid): PENDING 1, PAID 1, two provider checks', async () => {
  const { paymentId } = (await post('/api/payments', { bookingId })).body.data;
  await post(`/api/payments/${paymentId}/check`);
  payInBank(paymentId);
  advance(5_000);
  await post(`/api/payments/${paymentId}/check`);
  await post(`/api/payments/${paymentId}/check`); // PAID already: no provider call, no new count

  const text = await metrics();
  expect(value(text, 'payments_total', { status: 'PENDING', provider: 'BAKONG' })).toBe(1);
  expect(value(text, 'payments_total', { status: 'PAID', provider: 'BAKONG' })).toBe(1);
  expect(value(text, 'payment_provider_requests_total', { provider: 'BAKONG', result: 'NOT_FOUND' })).toBe(1);
  expect(value(text, 'payment_provider_requests_total', { provider: 'BAKONG', result: 'PAID' })).toBe(1);
  expect(value(text, 'payment_provider_request_duration_seconds_count', { provider: 'BAKONG' })).toBe(2);
});

it('a repeated create (same payment returned) is not counted again', async () => {
  await post('/api/payments', { bookingId });
  await post('/api/payments', { bookingId });
  expect(value(await metrics(), 'payments_total', { status: 'PENDING', provider: 'BAKONG' })).toBe(1);
});

it('EXPIRED: an unpaid payment checked after its QR expired', async () => {
  const { paymentId } = (await post('/api/payments', { bookingId })).body.data;
  advance(5 * 60_000);
  await post(`/api/payments/${paymentId}/check`);
  expect(value(await metrics(), 'payments_total', { status: 'EXPIRED', provider: 'BAKONG' })).toBe(1);
});

it('FAILED: paid with the wrong amount', async () => {
  const { paymentId } = (await post('/api/payments', { bookingId })).body.data;
  payInBank(paymentId, { amount: 1 });
  await post(`/api/payments/${paymentId}/check`);
  const text = await metrics();
  expect(value(text, 'payments_total', { status: 'FAILED', provider: 'BAKONG' })).toBe(1);
  expect(value(text, 'payments_total', { status: 'PAID', provider: 'BAKONG' })).toBe(0);
});

it('an EXPIRED payment paid with the wrong amount is flagged but not counted: its status does not change', async () => {
  const { paymentId } = (await post('/api/payments', { bookingId })).body.data;
  const stored = table.rows.find((r) => r.payment_id === paymentId);
  payInBank(paymentId, { amount: 1 });
  advance(5 * 60_000);
  stored.status = 'EXPIRED';
  await post(`/api/payments/${paymentId}/check`);
  expect(stored).toMatchObject({ status: 'EXPIRED', needs_reconciliation: 1 });
  const text = await metrics();
  expect(value(text, 'payments_total', { status: 'FAILED', provider: 'BAKONG' })).toBe(0);
  expect(value(text, 'payments_total', { status: 'PAID', provider: 'BAKONG' })).toBe(0);
});

it('a Bakong timeout and HTTP 429 are counted as errors, "Transaction failed." as FAILED', async () => {
  const { paymentId } = (await post('/api/payments', { bookingId })).body.data;
  bakong.respond(() => Promise.reject(new DOMException('timeout', 'TimeoutError')));
  await post(`/api/payments/${paymentId}/check`);
  advance(5_000);
  bakong.respond(() => ({ status: 429 }));
  await post(`/api/payments/${paymentId}/check`);
  advance(5_000);
  bakong.respond(null);
  bakong.fail(table.rows.find((r) => r.payment_id === paymentId).md5);
  await post(`/api/payments/${paymentId}/check`);

  const text = await metrics();
  expect(value(text, 'payment_provider_requests_total', { provider: 'BAKONG', result: 'error' })).toBe(2);
  expect(value(text, 'payment_provider_requests_total', { provider: 'BAKONG', result: 'FAILED' })).toBe(1);
  expect(value(text, 'payments_total', { status: 'FAILED', provider: 'BAKONG' })).toBe(1);
});

it('provider error and invalid answer are counted, and change no payment count', async () => {
  const { paymentId } = (await post('/api/payments', { bookingId })).body.data;
  jest.spyOn(provider, 'checkStatus').mockRejectedValueOnce(new Error('down'));
  await post(`/api/payments/${paymentId}/check`);
  advance(5_000);
  jest.spyOn(provider, 'checkStatus').mockResolvedValueOnce({ result: 'MAYBE' });
  await post(`/api/payments/${paymentId}/check`);

  const text = await metrics();
  expect(value(text, 'payment_provider_requests_total', { provider: 'BAKONG', result: 'error' })).toBe(1);
  expect(value(text, 'payment_provider_requests_total', { provider: 'BAKONG', result: 'invalid' })).toBe(1);
  expect(value(text, 'payment_provider_request_duration_seconds_count', { provider: 'BAKONG' })).toBe(2);
  for (const status of ['PAID', 'FAILED', 'EXPIRED']) {
    expect(value(text, 'payments_total', { status, provider: 'BAKONG' })).toBe(0);
  }
});

it('a change that is rolled back is not counted (the hold runs out before the QR is made)', async () => {
  const { paymentId } = (await post('/api/payments', { bookingId })).body.data;
  advance(5 * 60_000 + 1); // the QR has expired; a new create would replace it...
  holdExpiresAt = new Date(now.getTime() + 60_000);
  table.hooks.onExpire = () => advance(60_000); // ...but the hold ends just before the new QR: rolled back
  expect((await post('/api/payments', { bookingId })).status).toBe(409);

  const text = await metrics();
  expect(table.rows.find((r) => r.payment_id === paymentId).status).toBe('PENDING');
  expect(value(text, 'payments_total', { status: 'EXPIRED', provider: 'BAKONG' })).toBe(0);
  expect(value(text, 'payments_total', { status: 'PENDING', provider: 'BAKONG' })).toBe(1);
});

it('no payment ID, booking ID, md5, transaction hash or token in the metrics', async () => {
  const { paymentId } = (await post('/api/payments', { bookingId })).body.data;
  payInBank(paymentId);
  await post(`/api/payments/${paymentId}/check`);
  const stored = table.rows.find((r) => r.payment_id === paymentId);
  const text = await metrics();
  for (const secret of [paymentId, bookingId, stored.md5, stored.transaction_hash, process.env.BAKONG_API_TOKEN]) {
    expect(text).not.toContain(secret);
  }
});
