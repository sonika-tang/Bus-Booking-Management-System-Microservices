'use strict';
// verification.service.checkPayment: provider check -> record PAID -> tell Booking.
// Only the network is faked: utils/httpClient (Booking) and fetch (the Bakong Open API, tests/fixtures/bakong.js).
// The real booking client, Bakong provider and payment service run, on the in-memory payments table.

jest.mock('../src/models/payment.model');
jest.mock('../src/utils/httpClient');
jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));

const { createPaymentsTable } = require('./fixtures/payments');
const { installBakongStub } = require('./fixtures/bakong');

jest.setTimeout(30_000); // QR PNG generation for many checks (as in payment.create.test.js)

const userId = '3f6c1a52-8d0e-4b7a-9c41-5e2f7d8a9b10';
const otherUserId = '7b1e2d3c-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const bookingId = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';
const paymentId = '9a8b7c6d-5e4f-4a3b-8c1d-0e9f8a7b6c5d';
const passenger = { userId, role: 'PASSENGER' };

let AppError, callService, logger, model, provider, payments, verification, table, bakong, now, bookingAnswer;

// Loads the service on a fresh in-memory table and a fresh fake Bakong, with the clock at `now`.
function load() {
  jest.resetModules();
  AppError = require('../src/utils/AppError');
  ({ callService } = require('../src/utils/httpClient'));
  logger = require('../src/utils/logger');
  model = require('../src/models/payment.model');
  provider = require('../src/providers');
  payments = require('../src/services/payment.service');
  verification = require('../src/services/verification.service');
  table = createPaymentsTable(model);
  table.install();
  bakong = installBakongStub();

  now = new Date(Date.now());
  jest.spyOn(require('../src/utils/clock'), 'now').mockImplementation(() => new Date(now));

  // Booking: GET /internal/bookings/:id answers a payable booking; POST .../payment-result answers bookingAnswer().
  bookingAnswer = confirmed;
  callService.mockImplementation(async ({ method = 'GET', body }) =>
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
              holdExpiresAt: new Date(now.getTime() + 5 * 60_000).toISOString(),
            },
          },
        }
      : bookingAnswer(body),
  );
}

const confirmed = () => ({ status: 200, body: { data: { bookingId, status: 'CONFIRMED' } } });
const conflict = () => ({ status: 409, body: { error: { code: 'BOOKING_NOT_PAYABLE' } } });
const forbidden = () => ({ status: 403, body: { error: { code: 'FORBIDDEN' } } });
// The real httpClient throws this for a 503, a timeout or a network error.
const unavailable = () => {
  throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'booking-service is not available.');
};

const bookingPosts = () => callService.mock.calls.filter(([options]) => options.method === 'POST');
const row = (id = paymentId) => table.rows.find((r) => r.payment_id === id);
const check = (id = paymentId, user = passenger) =>
  verification.checkPayment({ paymentId: id, user, requestId: 'check-1' });

// A stored payment with a real KHQR and its md5 (made locally by the SDK, no network).
async function addPayment({ status = 'PENDING', extra = {}, ...overrides } = {}) {
  const amount = overrides.amount ?? 100_000;
  const currency = overrides.currency ?? 'KHR';
  const paymentReference = overrides.paymentReference ?? 'PAY-K7Q2M9XD';
  const expiresAt = new Date(now.getTime() + 5 * 60_000);
  const { qrString, md5 } = overrides.md5
    ? overrides
    : await provider.createQr({ amount, currency, billNumber: paymentReference, expiresAt });
  table.add(
    {
      paymentId,
      paymentReference,
      bookingId,
      bookingReference: 'BK-7F3K9Q',
      userId,
      amount,
      currency,
      provider: provider.name,
      qrString,
      md5,
      expiresAt,
      createdAt: new Date(now),
      ...overrides,
    },
    status,
    extra,
  );
  return row(overrides.paymentId ?? paymentId);
}

// The passenger pays the stored QR in their banking app: Bakong then reports this md5 paid (by default with the
// stored amount and currency).
const pay = (payment, overrides = {}) =>
  bakong.pay({ md5: payment.md5, amount: payment.amount, currency: payment.currency, ...overrides });

beforeEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
  load();
});

describe('the Bakong flow: create -> pay in the bank app -> check', () => {
  it('PENDING -> PAID -> Booking CONFIRMED, with the stored data sent to Booking', async () => {
    const { payment } = await payments.createPayment({ bookingId, userId, requestId: 'create-1' });
    const created = row(payment.paymentId);
    expect((await check(payment.paymentId)).status).toBe('PENDING'); // not paid yet

    pay(created);
    now = new Date(now.getTime() + 5_000); // the passenger's next poll, after the provider-check interval
    const result = await check(payment.paymentId);

    expect(result).toMatchObject({
      paymentId: payment.paymentId,
      status: 'PAID',
      amount: 100_000,
      currency: 'KHR',
      provider: 'BAKONG',
      bookingNotified: true,
      bookingStatus: 'CONFIRMED',
    });
    expect(row(payment.paymentId)).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 0 });
    expect(row(payment.paymentId).transaction_hash).toMatch(/^tx\d{6}a{56}$/); // the hash Bakong reported
    expect(bakong.calls.map((call) => call.md5)).toEqual([created.md5, created.md5]); // the stored md5, each time

    const [[request]] = bookingPosts();
    expect(request).toMatchObject({
      method: 'POST',
      path: `/internal/bookings/${bookingId}/payment-result`,
      requestId: 'check-1',
      body: {
        paymentId: payment.paymentId,
        paymentReference: payment.paymentReference,
        status: 'PAID',
        amount: 100_000,
        currency: 'KHR',
        paidAt: row(payment.paymentId).paid_at.toISOString(),
        transactionHash: row(payment.paymentId).transaction_hash,
      },
    });
  });

  it('never returns the md5, and never logs the md5 or the transaction hash', async () => {
    const spies = ['info', 'warn', 'error'].map((level) => jest.spyOn(logger, level));
    const payment = await addPayment();
    pay(payment);
    bookingAnswer = conflict;
    const result = await check();

    const stored = row();
    expect(result).not.toHaveProperty('md5');
    expect(JSON.stringify(result)).not.toContain(stored.md5);
    const logged = JSON.stringify(spies.map((spy) => spy.mock.calls));
    expect(logged).not.toContain(stored.md5);
    expect(logged).not.toContain(stored.transaction_hash);
  });
});

describe('who can check', () => {
  it('404 for another passenger’s payment, without asking the provider or changing anything', async () => {
    const payment = await addPayment();
    pay(payment);
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    await expect(check(paymentId, { userId: otherUserId, role: 'PASSENGER' })).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(checkStatus).not.toHaveBeenCalled();
    expect(row().status).toBe('PENDING');
  });

  it('404 for an unknown payment', async () => {
    await expect(check()).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('client data is never used: only the payment ID is read, and the stored amount is sent', async () => {
    const payment = await addPayment();
    pay(payment);
    const result = await verification.checkPayment({
      paymentId,
      user: passenger,
      requestId: 'check-1',
      amount: 1,
      currency: 'USD',
      status: 'PAID',
      transactionHash: 'from-the-client',
    });
    expect(result).toMatchObject({ amount: 100_000, currency: 'KHR', status: 'PAID' });
    expect(row().transaction_hash).not.toBe('from-the-client');
    expect(bookingPosts()[0][0].body).toMatchObject({ amount: 100_000, currency: 'KHR' });
  });
});

describe('provider identity', () => {
  it('a legacy MOCK payment (from before the mock was removed) is never sent to Bakong: it can never be paid', async () => {
    await addPayment({ provider: 'MOCK', qrString: 'MOCK-KHQR|PAY-K7Q2M9XD|100000|KHR', md5: 'a'.repeat(32) });
    bakong.pay({ md5: 'a'.repeat(32), amount: 100_000 }); // even if Bakong somehow knew that md5
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    expect((await check()).status).toBe('PENDING');
    expect(checkStatus).not.toHaveBeenCalled();
    expect(bakong.calls).toHaveLength(0);
    expect(row().status).toBe('PENDING');
    expect(bookingPosts()).toHaveLength(0);
  });

  it('the verification service has no way to fake a payment any more', () => {
    expect(Object.keys(verification).sort()).toEqual(['checkPayment', 'processPayment', 'recordVerifiedPayment']);
  });
});

describe('not paid yet (NOT_FOUND)', () => {
  it('before expiry: stays PENDING, Booking is not called', async () => {
    await addPayment();
    now = new Date(now.getTime() + 5 * 60_000 - 1);
    const result = await check();
    expect(result).toMatchObject({ status: 'PENDING', bookingNotified: false, bookingStatus: null });
    expect(row().status).toBe('PENDING');
    expect(bookingPosts()).toHaveLength(0);
  });

  it('at or after expiry: PENDING -> EXPIRED (never FAILED)', async () => {
    const payment = await addPayment();
    now = new Date(payment.expires_at);
    expect((await check()).status).toBe('EXPIRED');
    expect(row().status).toBe('EXPIRED');
  });

  it('an EXPIRED payment stays EXPIRED', async () => {
    await addPayment({ status: 'EXPIRED' });
    expect((await check()).status).toBe('EXPIRED');
  });
});

describe('telling Booking', () => {
  it('Booking 409 (late or extra payment): notified, flagged for reconciliation, never sent again', async () => {
    const warn = jest.spyOn(logger, 'warn');
    pay(await addPayment());
    bookingAnswer = conflict;

    const result = await check();
    expect(result).toMatchObject({ status: 'PAID', bookingNotified: true, bookingStatus: null });
    expect(row()).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 1 });
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId, needsReconciliation: true }),
      'Booking refused the payment: refund by hand',
    );

    await check();
    expect(bookingPosts()).toHaveLength(1);
  });

  it('Booking 503 or a timeout: PAID but not notified; the next check retries Booking, not the provider', async () => {
    pay(await addPayment());
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    bookingAnswer = unavailable;

    const first = await check();
    expect(first).toMatchObject({ status: 'PAID', bookingNotified: false, bookingStatus: null });
    expect(row()).toMatchObject({ status: 'PAID', booking_notified: 0 });

    bookingAnswer = confirmed;
    const second = await check();
    expect(second).toMatchObject({ status: 'PAID', bookingNotified: true, bookingStatus: 'CONFIRMED' });
    expect(row().booking_notified).toBe(1);
    expect(bookingPosts()).toHaveLength(2);
    expect(bookingPosts()[1][0].body).toEqual(bookingPosts()[0][0].body); // the same result, sent again
    expect(checkStatus).toHaveBeenCalledTimes(1);
  });

  it('Booking 400/403/404: logged as an error, left not notified', async () => {
    const error = jest.spyOn(logger, 'error');
    pay(await addPayment());
    bookingAnswer = forbidden;
    expect(await check()).toMatchObject({ status: 'PAID', bookingNotified: false });
    expect(row().booking_notified).toBe(0);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId, outcome: 'ERROR' }),
      'Booking not told: check the configuration',
    );
  });

  it('already PAID and notified: neither the provider nor Booking is called', async () => {
    await addPayment({
      status: 'PAID',
      extra: { transaction_hash: 'tx-1', paid_at: new Date(now), booking_notified: 1 },
    });
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    expect(await check()).toMatchObject({ status: 'PAID', bookingStatus: 'CONFIRMED' });
    expect(checkStatus).not.toHaveBeenCalled();
    expect(callService).not.toHaveBeenCalled();
  });

  it('a FAILED payment: nothing is called', async () => {
    await addPayment({ status: 'FAILED' });
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    expect((await check()).status).toBe('FAILED');
    expect(checkStatus).not.toHaveBeenCalled();
    expect(callService).not.toHaveBeenCalled();
  });
});

describe('amount and currency', () => {
  it.each([
    ['amount', { amount: 1 }],
    ['currency', { currency: 'USD' }],
  ])('a PENDING payment paid with the wrong %s: FAILED, not recorded, Booking not told', async (reason, wrong) => {
    const warn = jest.spyOn(logger, 'warn');
    pay(await addPayment(), wrong);
    const result = await check();
    expect(result.status).toBe('FAILED');
    expect(result).toMatchObject({ bookingNotified: false, bookingStatus: null, paidAt: null });
    // The flag is stored, not only logged: staff find the payment with needs_reconciliation = TRUE.
    expect(row()).toMatchObject({ status: 'FAILED', transaction_hash: null, paid_at: null, needs_reconciliation: 1 });
    expect(bookingPosts()).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId, reason, needsReconciliation: true }),
      'Paid amount or currency does not match: refund by hand',
    );
  });

  it('a fractional amount (whole riel only) is a mismatch, never PAID', async () => {
    pay(await addPayment(), { amount: 100_000.5 });
    expect((await check()).status).toBe('FAILED');
    expect(row()).toMatchObject({ status: 'FAILED', needs_reconciliation: 1, transaction_hash: null });
    expect(bookingPosts()).toHaveLength(0);
  });

  it('the mismatched transaction hash is neither stored nor logged', async () => {
    const spies = ['info', 'warn', 'error'].map((level) => jest.spyOn(logger, level));
    await addPayment();
    jest
      .spyOn(provider, 'checkStatus')
      .mockResolvedValue({ result: 'PAID', amount: 1, currency: 'KHR', transactionHash: 'tx-secret-mismatch' });
    await check();
    expect(row().transaction_hash).toBeNull();
    expect(JSON.stringify(spies.map((spy) => spy.mock.calls))).not.toContain('tx-secret-mismatch');
  });

  it('a flagged mismatch is left to staff: later checks call neither the provider nor Booking', async () => {
    pay(await addPayment({ status: 'EXPIRED' }), { amount: 1 });
    await check();
    expect(row()).toMatchObject({ status: 'EXPIRED', needs_reconciliation: 1 });

    const checkStatus = jest.spyOn(provider, 'checkStatus');
    now = new Date(now.getTime() + 60_000);
    expect(await check()).toMatchObject({ status: 'EXPIRED', bookingNotified: false, bookingStatus: null });
    expect(checkStatus).not.toHaveBeenCalled();
    expect(bookingPosts()).toHaveLength(0);
  });
});

// Booking must hear about one valid payment per booking. Every other PAID payment is money to refund by hand.
describe('several payments for one booking: which ones Booking is told about', () => {
  const firstId = '11111111-1111-4111-8111-111111111111';
  const sent = () => bookingPosts().map(([options]) => options.body.paymentId);

  async function addFirst(extra = {}) {
    return addPayment({ paymentId: firstId, paymentReference: 'PAY-AAAAAAAA', extra });
  }

  it('first successful payment: recorded and sent to Booking once; repeated checks never resend it', async () => {
    pay(await addFirst());
    expect(await check(firstId)).toMatchObject({ status: 'PAID', bookingNotified: true, bookingStatus: 'CONFIRMED' });
    now = new Date(now.getTime() + 60_000);
    await check(firstId);
    await check(firstId);
    expect(sent()).toEqual([firstId]);
    expect(row(firstId)).toMatchObject({ booking_notified: 1, needs_reconciliation: 0 });
  });

  it('repeated verification while Booking is down: the same payment is resent (a legitimate retry)', async () => {
    pay(await addFirst());
    bookingAnswer = unavailable;
    expect(await check(firstId)).toMatchObject({ status: 'PAID', bookingNotified: false });
    bookingAnswer = confirmed;
    now = new Date(now.getTime() + 60_000);
    expect(await check(firstId)).toMatchObject({ status: 'PAID', bookingStatus: 'CONFIRMED' });
    expect(sent()).toEqual([firstId, firstId]);
  });

  it('second successful payment for a confirmed booking: recorded and flagged, never sent to Booking', async () => {
    const warn = jest.spyOn(logger, 'warn');
    pay(await addFirst());
    await check(firstId);
    const second = await addPayment({ paymentReference: 'PAY-BBBBBBBB', md5: 'b'.repeat(32), qrString: 'khqr-b' });
    pay(second);

    expect(await check()).toMatchObject({ status: 'PAID', bookingNotified: false, bookingStatus: null });
    expect(row()).toMatchObject({ status: 'PAID', needs_reconciliation: 1, booking_notified: 0 });
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId, needsReconciliation: true }),
      'Payment recorded as paid',
    );
    now = new Date(now.getTime() + 60_000);
    await check(); // checked again: still not sent
    expect(sent()).toEqual([firstId]);
    // The original payment and its booking are untouched.
    expect(row(firstId)).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 0 });
  });

  it('second payment recorded while Booking had not confirmed the first: only the first is ever sent', async () => {
    bookingAnswer = unavailable;
    pay(await addFirst());
    await check(firstId); // PAID, Booking down: not notified yet
    const second = await addPayment({ paymentReference: 'PAY-BBBBBBBB', md5: 'b'.repeat(32), qrString: 'khqr-b' });
    pay(second);
    bookingAnswer = confirmed;
    await check(); // the second is flagged and not sent
    now = new Date(now.getTime() + 60_000);
    await check(firstId); // the first is retried
    expect(sent()).toEqual([firstId, firstId]);
    expect(row(firstId)).toMatchObject({ booking_notified: 1, needs_reconciliation: 0 });
    expect(row()).toMatchObject({ status: 'PAID', booking_notified: 0, needs_reconciliation: 1 });
  });

  it('duplicate transaction hash: not recorded, not sent', async () => {
    pay(await addFirst());
    await check(firstId);
    const firstHash = row(firstId).transaction_hash;
    await addPayment({ paymentReference: 'PAY-BBBBBBBB', md5: 'b'.repeat(32), qrString: 'khqr-b' });
    jest
      .spyOn(provider, 'checkStatus')
      .mockResolvedValue({ result: 'PAID', amount: 100_000, currency: 'KHR', transactionHash: firstHash });
    expect((await check()).status).toBe('PENDING');
    expect(sent()).toEqual([firstId]);
  });

  it('an existing PAID payment flagged for reconciliation is never sent, even if Booking was never told', async () => {
    await addPayment({
      status: 'PAID',
      extra: { transaction_hash: 'tx-flagged', paid_at: new Date(now), needs_reconciliation: 1 },
    });
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    expect(await check()).toMatchObject({ status: 'PAID', bookingNotified: false, bookingStatus: null });
    expect(checkStatus).not.toHaveBeenCalled();
    expect(callService).not.toHaveBeenCalled();
  });
});

describe('late payments (EXPIRED)', () => {
  it('an EXPIRED payment found paid: recorded PAID, and Booking is told (here it refuses: reconciliation)', async () => {
    const payment = await addPayment({ status: 'EXPIRED' });
    now = new Date(payment.expires_at.getTime() + 60_000);
    pay(payment);
    bookingAnswer = conflict;

    expect((await check()).status).toBe('PAID');
    expect(row()).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 1 });
    expect(bookingPosts()).toHaveLength(1);
  });

  it('an EXPIRED payment paid with the wrong amount: stays EXPIRED, logged for reconciliation', async () => {
    const warn = jest.spyOn(logger, 'warn');
    pay(await addPayment({ status: 'EXPIRED' }), { amount: 99_999 });
    expect((await check()).status).toBe('EXPIRED');
    expect(row()).toMatchObject({ status: 'EXPIRED', transaction_hash: null, needs_reconciliation: 1 });
    expect(bookingPosts()).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId, reason: 'amount', status: 'EXPIRED', needsReconciliation: true }),
      'Paid amount or currency does not match: refund by hand',
    );
  });
});

describe('repeated and duplicate verification', () => {
  it('5 checks at once: one provider call, recorded once, Booking confirms; the others answer the stored state', async () => {
    pay(await addPayment());
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    const results = await Promise.all(Array.from({ length: 5 }, () => check()));
    expect(checkStatus).toHaveBeenCalledTimes(1);
    expect(results.every((r) => ['PENDING', 'PAID'].includes(r.status))).toBe(true);
    expect(results.some((r) => r.status === 'PAID')).toBe(true);
    expect(table.rows).toHaveLength(1);
    expect(row()).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 0 });
    // Each send is the same result; Booking answers 200 again for the same payment.
    const bodies = new Set(bookingPosts().map(([options]) => JSON.stringify(options.body)));
    expect(bodies.size).toBe(1);
    expect((await check()).status).toBe('PAID'); // every later check sees PAID
  });

  describe('provider-check interval (PAYMENT_PROVIDER_MIN_CHECK_SECONDS, default 3)', () => {
    it('a second check within 3 seconds answers the stored state without asking the provider', async () => {
      const payment = await addPayment();
      const checkStatus = jest.spyOn(provider, 'checkStatus');
      await check();
      pay(payment);
      now = new Date(now.getTime() + 2_999);
      expect((await check()).status).toBe('PENDING');
      expect(checkStatus).toHaveBeenCalledTimes(1);

      now = new Date(now.getTime() + 1); // exactly 3 seconds after the first check
      expect((await check()).status).toBe('PAID');
      expect(checkStatus).toHaveBeenCalledTimes(2);
    });

    it('records when the provider was asked', async () => {
      await addPayment();
      await check();
      expect(row().provider_checked_at).toEqual(now);
    });

    it('a PAID payment is never sent to the provider again, so Booking retries are not throttled', async () => {
      pay(await addPayment());
      callService.mockImplementationOnce(async () => unavailable());
      await check().catch(() => {}); // records PAID; Booking unavailable
      const checkStatus = jest.spyOn(provider, 'checkStatus');
      expect((await check()).bookingNotified).toBe(true); // at once: Booking is retried
      expect(checkStatus).not.toHaveBeenCalled();
    });
  });

  it('checking again after success changes nothing', async () => {
    pay(await addPayment());
    await check();
    const after = { ...row() };
    await check();
    expect(row()).toEqual(after);
    expect(bookingPosts()).toHaveLength(1);
  });

  it('a transaction hash already recorded on another payment is not recorded again', async () => {
    const warn = jest.spyOn(logger, 'warn');
    const otherId = '11111111-1111-4111-8111-111111111111';
    await addPayment({
      paymentId: otherId,
      paymentReference: 'PAY-AAAAAAAA',
      status: 'PAID',
      extra: { transaction_hash: 'tx-dup', paid_at: new Date(now), booking_notified: 1 },
    });
    await addPayment();
    jest
      .spyOn(provider, 'checkStatus')
      .mockResolvedValue({ result: 'PAID', amount: 100_000, currency: 'KHR', transactionHash: 'tx-dup' });

    expect((await check()).status).toBe('PENDING');
    expect(row()).toMatchObject({ status: 'PENDING', transaction_hash: null });
    expect(bookingPosts()).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId, outcome: 'DUPLICATE_TRANSACTION' }),
      'Verified payment not recorded',
    );
  });

  it('uses the provider’s paid time if it is not in the future, otherwise the time it was first seen', async () => {
    const paidAt = new Date(now.getTime() - 30_000);
    pay(await addPayment(), { paidAt });
    await check();
    expect(row().paid_at).toEqual(paidAt);

    load();
    pay(await addPayment(), { paidAt: new Date(now.getTime() + 60_000) });
    await check();
    expect(row().paid_at).toEqual(now);
  });
});

// Bakong's documented answers (NBC guide samples), set on fetch directly.
describe('Bakong answers (fetch stubbed)', () => {
  const bakongAnswer = (body, status = 200) =>
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
      );
  const failure = (responseMessage) => ({ data: null, errorCode: 1, responseCode: 1, responseMessage });
  const success = (overrides = {}) => ({
    responseCode: 0,
    responseMessage: 'Getting transaction successfully.',
    data: {
      hash: '8465d722d7d5065f2886f0a474a4d34dc6a7855355b611836f7b6111228893e9',
      fromAccountId: 'payer@devb',
      toAccountId: 'bridge_account@devb',
      currency: 'KHR',
      amount: 100000.0,
      ...overrides,
    },
  });
  const addBakongPayment = (options = {}) =>
    addPayment({ provider: 'BAKONG', qrString: 'real-khqr', md5: 'ab'.repeat(16), ...options });

  it('success with the stored amount and currency: PAID with Bakong’s hash, Booking confirmed', async () => {
    await addBakongPayment();
    bakongAnswer(success());
    expect(await check()).toMatchObject({ status: 'PAID', provider: 'BAKONG', bookingStatus: 'CONFIRMED' });
    expect(row()).toMatchObject({ transaction_hash: success().data.hash, paid_at: now, booking_notified: 1 });
  });

  it('success with another amount: FAILED, nothing recorded', async () => {
    await addBakongPayment();
    bakongAnswer(success({ amount: 1.0 }));
    expect((await check()).status).toBe('FAILED');
    expect(bookingPosts()).toHaveLength(0);
  });

  it('"Transaction could not be found..." after expiry: EXPIRED', async () => {
    const payment = await addBakongPayment();
    now = new Date(payment.expires_at);
    bakongAnswer(failure('Transaction could not be found. Please check and try again.'));
    expect((await check()).status).toBe('EXPIRED');
  });

  it('"Transaction failed.": FAILED', async () => {
    await addBakongPayment();
    bakongAnswer(failure('Transaction failed.'));
    expect((await check()).status).toBe('FAILED');
  });

  it('errorCode 3 (failed): FAILED, Booking not told', async () => {
    await addBakongPayment();
    bakongAnswer({ data: null, errorCode: 3, responseCode: 1, responseMessage: 'Transaction failed.' });
    expect((await check()).status).toBe('FAILED');
    expect(bookingPosts()).toHaveLength(0);
  });

  it('success in another currency: never PAID, flagged for reconciliation', async () => {
    await addBakongPayment();
    bakongAnswer(success({ currency: 'USD', amount: 100000.0 }));
    expect((await check()).status).toBe('FAILED');
    expect(row()).toMatchObject({ needs_reconciliation: 1, transaction_hash: null });
  });

  it('success with Bakong’s acknowledged time: that is the paid time', async () => {
    await addBakongPayment();
    const acknowledged = new Date(now.getTime() - 20_000);
    bakongAnswer(success({ createdDateMs: acknowledged.getTime() - 1000, acknowledgedDateMs: acknowledged.getTime() }));
    await check();
    expect(row().paid_at).toEqual(acknowledged);
  });

  it.each([
    ['HTTP 429 (rate limited)', {}, 429, 'BAKONG_RATE_LIMITED'],
    ['errorCode 9 (Bakong cannot connect)', { data: null, errorCode: 9, responseCode: 1 }, 200, 'BAKONG_UNAVAILABLE'],
    ['errorCode 6 (unauthorized)', { data: null, errorCode: 6, responseCode: 1 }, 200, 'BAKONG_UNAUTHORIZED'],
  ])('%s: 503, nothing changes', async (_name, body, status, errorCode) => {
    const error = jest.spyOn(logger, 'error');
    await addBakongPayment();
    bakongAnswer(body, status);
    await expect(check()).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
    expect(row()).toMatchObject({ status: 'PENDING', needs_reconciliation: 0 });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ errorCode }), 'Payment provider check failed');
  });

  it('HTTP 401 (an expired token): 503, nothing changes, logged with its code but not the token', async () => {
    const error = jest.spyOn(logger, 'error');
    await addBakongPayment();
    bakongAnswer({}, 401);
    await expect(check()).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
    expect(row().status).toBe('PENDING');
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: 'BAKONG_HTTP_401', provider: 'BAKONG' }),
      'Payment provider check failed',
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain(process.env.BAKONG_API_TOKEN);
  });
});

describe('provider failures', () => {
  it('the provider reports FAILED: a PENDING payment becomes FAILED; an EXPIRED one stays EXPIRED', async () => {
    const checkStatus = jest.spyOn(provider, 'checkStatus').mockResolvedValue({ result: 'FAILED' });
    await addPayment();
    expect((await check()).status).toBe('FAILED');

    load();
    jest.spyOn(provider, 'checkStatus').mockResolvedValue({ result: 'FAILED' });
    await addPayment({ status: 'EXPIRED' });
    expect((await check()).status).toBe('EXPIRED');
    expect(checkStatus).toHaveBeenCalled();
  });

  it.each([
    ['an error', () => Promise.reject(new Error('socket hang up'))],
    ['a timeout', () => Promise.reject(new DOMException('The operation timed out', 'TimeoutError'))],
    ['an unknown result', () => Promise.resolve({ result: 'MAYBE' })],
    ['PAID without a transaction hash', () => Promise.resolve({ result: 'PAID', amount: 100_000, currency: 'KHR' })],
    [
      'PAID with an over-long hash',
      () => Promise.resolve({ result: 'PAID', amount: 100_000, currency: 'KHR', transactionHash: 'x'.repeat(129) }),
    ],
    [
      'PAID with a text amount',
      () => Promise.resolve({ result: 'PAID', amount: '100000', currency: 'KHR', transactionHash: 'tx-1' }),
    ],
    ['nothing', () => Promise.resolve(undefined)],
  ])('%s: 503 DEPENDENCY_UNAVAILABLE, nothing changes, the md5 is not logged', async (_name, answer) => {
    const error = jest.spyOn(logger, 'error');
    const payment = await addPayment();
    jest.spyOn(provider, 'checkStatus').mockImplementation(answer);

    await expect(check()).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
    expect(row()).toMatchObject({ status: 'PENDING', transaction_hash: null });
    expect(bookingPosts()).toHaveLength(0);
    expect(error).toHaveBeenCalled();
    expect(JSON.stringify(error.mock.calls)).not.toContain(payment.md5);
    expect(JSON.stringify(error.mock.calls)).not.toContain('socket hang up');
  });
});

// Issue #9 audit, E1: a payment made at the end of the hold must reach Booking dated before the hold ended.
// The QR ends PAYMENT_QR_HOLD_BUFFER_SECONDS (60) before the hold (payment.create.test.js). Bakong usually gives no
// payment time, so paidAt is when Payment first sees the payment. This Booking stub applies Booking's rule
// (booking.service.js, tested in booking-service/tests/internal.test.js): confirm if min(now, paidAt) is before the
// hold ended and the seats are still the booking's; otherwise 409.
describe('a payment at the end of the hold (E1)', () => {
  const BUFFER_MS = 60_000;
  let qrDeadline, hold, seatsKept;

  beforeEach(() => {
    qrDeadline = new Date(now.getTime() + 4 * 60_000);
    hold = new Date(qrDeadline.getTime() + BUFFER_MS);
    seatsKept = true;
    bookingAnswer = (body) => {
      const paidAt = new Date(body.paidAt);
      const judgedAt = paidAt < now ? paidAt : now;
      return judgedAt < hold && seatsKept ? confirmed() : conflict();
    };
  });
  const addQr = () => addPayment({ expiresAt: qrDeadline });
  const at = (date, ms) => new Date(date.getTime() + ms);

  it('paid 1 ms before the QR deadline, seen by the next 5-second poll: dated before the hold, CONFIRMED', async () => {
    const payment = await addQr();
    now = at(qrDeadline, -3_000);
    expect((await check()).status).toBe('PENDING'); // last poll before paying
    pay(payment); // the passenger pays at qrDeadline - 1 ms
    now = at(qrDeadline, 2_000); // next poll, after the QR expired but well before the hold

    const result = await check();
    expect(result).toMatchObject({ status: 'PAID', bookingNotified: true, bookingStatus: 'CONFIRMED' });
    expect(new Date(bookingPosts()[0][0].body.paidAt).getTime()).toBeLessThan(hold.getTime());
    expect(row()).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 0 });
  });

  it('the passenger left: the background job (every 30 s) still sees it before the hold ends', async () => {
    pay(await addQr());
    now = at(qrDeadline, 30_000); // a whole job interval later
    const { row: processed, bookingOutcome } = await verification.processPayment({ paymentId, requestId: 'job-1' });
    expect(bookingOutcome).toBe('CONFIRMED');
    expect(processed.paid_at.getTime()).toBeLessThan(hold.getTime());
    expect(processed).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 0 });
  });

  it('Booking unavailable near the deadline, retried after the hold ended: the original paidAt is resent, CONFIRMED', async () => {
    pay(await addQr());
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    const decide = bookingAnswer;
    bookingAnswer = unavailable;
    now = at(hold, -10_000);
    expect(await check()).toMatchObject({ status: 'PAID', bookingNotified: false, bookingStatus: null });
    const firstPaidAt = row().paid_at;
    expect(firstPaidAt).toEqual(at(hold, -10_000));

    bookingAnswer = decide;
    now = at(hold, 45_000); // Booking back, 45 s after the hold ended
    expect(await check()).toMatchObject({ status: 'PAID', bookingNotified: true, bookingStatus: 'CONFIRMED' });
    expect(bookingPosts()).toHaveLength(2);
    expect(bookingPosts()[1][0].body).toEqual(bookingPosts()[0][0].body); // same paidAt, not the retry time
    expect(row()).toMatchObject({ paid_at: firstPaidAt, needs_reconciliation: 0 });
    expect(checkStatus).toHaveBeenCalledTimes(1);
  });

  it('paid in time, but the seats were taken by another booking before Booking heard: refused, flagged, not resent', async () => {
    pay(await addQr());
    seatsKept = false;
    now = at(hold, 20_000);
    expect(await check()).toMatchObject({ status: 'PAID', bookingNotified: true, bookingStatus: null });
    expect(row()).toMatchObject({ needs_reconciliation: 1 });
    await check();
    expect(bookingPosts()).toHaveLength(1);
  });

  it('paid after the hold ended (Bakong time after the hold): refused, flagged, never backdated', async () => {
    const payment = await addPayment({ expiresAt: qrDeadline, status: 'EXPIRED' });
    pay(payment, { paidAt: at(hold, 5_000) });
    now = at(hold, 10_000);
    expect(await check()).toMatchObject({ status: 'PAID', bookingNotified: true, bookingStatus: null });
    expect(bookingPosts()[0][0].body.paidAt).toBe(at(hold, 5_000).toISOString());
    expect(row()).toMatchObject({ needs_reconciliation: 1 });
  });

  it('root cause: with the QR ending exactly at the hold (no buffer), a last-moment payment is dated after it', async () => {
    const payment = await addPayment({ expiresAt: hold }); // the old rule: QR deadline = hold
    pay(payment); // paid at hold - 1 ms; Bakong gives no time
    now = at(hold, 4_000); // the next poll sees it after the hold
    expect(await check()).toMatchObject({ status: 'PAID', bookingStatus: null });
    expect(new Date(bookingPosts()[0][0].body.paidAt).getTime()).toBeGreaterThan(hold.getTime());
    expect(row()).toMatchObject({ needs_reconciliation: 1 }); // a refund by hand: what the buffer prevents
  });

  it('duplicate checks after confirmation send nothing more to Booking', async () => {
    pay(await addQr());
    now = at(qrDeadline, 2_000);
    await check();
    for (let i = 1; i <= 3; i += 1) {
      now = at(qrDeadline, 2_000 + i * 5_000);
      expect(await check()).toMatchObject({ status: 'PAID', bookingStatus: 'CONFIRMED' });
    }
    expect(bookingPosts()).toHaveLength(1);
  });
});
