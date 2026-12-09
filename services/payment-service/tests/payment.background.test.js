'use strict';
// background.service.runOnce: payment checks and Booking retries nobody is polling for any more.
// Real services and the Bakong provider on the in-memory payments table; only Booking (httpClient) and fetch (the
// Bakong Open API, tests/fixtures/bakong.js) are faked.

jest.mock('../src/models/payment.model');
jest.mock('../src/utils/httpClient');
jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));

const { randomUUID } = require('node:crypto');
const { createPaymentsTable } = require('./fixtures/payments');
const { installBakongStub } = require('./fixtures/bakong');

jest.setTimeout(30_000);

const userId = '3f6c1a52-8d0e-4b7a-9c41-5e2f7d8a9b10';
const MINUTE = 60_000;

let AppError, background, callService, logger, model, provider, clock, verification, table, bakong, now, bookingAnswer;

function load() {
  jest.resetModules();
  AppError = require('../src/utils/AppError');
  ({ callService } = require('../src/utils/httpClient'));
  logger = require('../src/utils/logger');
  model = require('../src/models/payment.model');
  provider = require('../src/providers');
  clock = require('../src/utils/clock');
  verification = require('../src/services/verification.service');
  background = require('../src/services/background.service');
  table = createPaymentsTable(model);
  table.install();
  bakong = installBakongStub();

  now = new Date('2026-12-01T02:00:00.000Z');
  jest.spyOn(clock, 'now').mockImplementation(() => new Date(now));
  bookingAnswer = confirmed;
  callService.mockImplementation(async () => bookingAnswer());
}

const confirmed = () => ({ status: 200, body: { data: { status: 'CONFIRMED' } } });
const conflict = () => ({ status: 409, body: { error: { code: 'BOOKING_NOT_PAYABLE' } } });
const forbidden = () => ({ status: 403, body: { error: { code: 'FORBIDDEN' } } });
const unavailable = () => {
  throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'booking-service is not available.');
};

const at = (ms) => new Date(now.getTime() + ms);
const row = (id) => table.rows.find((r) => r.payment_id === id);
const bookingPosts = () => callService.mock.calls.filter(([options]) => options.method === 'POST');

// A stored payment. Defaults: a PENDING BAKONG payment, its QR expiring in 5 minutes.
function addPayment({ status = 'PENDING', extra = {}, ...overrides } = {}) {
  const paymentId = randomUUID();
  table.add(
    {
      paymentId,
      paymentReference: `PAY-${paymentId
        .slice(0, 8)
        .toUpperCase()
        .replace(/[^2-9A-HJ-NP-Z]/g, 'X')}`,
      bookingId: randomUUID(),
      bookingReference: 'BK-7F3K9Q',
      userId,
      amount: 100_000,
      currency: 'KHR',
      provider: provider.name,
      qrString: 'qr',
      md5: paymentId.replace(/-/g, ''),
      expiresAt: at(5 * MINUTE),
      createdAt: at(-MINUTE),
      ...overrides,
    },
    status,
    extra,
  );
  return paymentId;
}
const paidUnnotified = (extra = {}) =>
  addPayment({ status: 'PAID', extra: { transaction_hash: `tx-${randomUUID()}`, paid_at: at(-MINUTE), ...extra } });
// The passenger pays the stored QR in their banking app: Bakong then reports it paid.
const pay = (paymentId) => bakong.pay({ md5: row(paymentId).md5, amount: 100_000, currency: 'KHR' });

beforeEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
  load();
});

describe('verify group: which payments are checked', () => {
  it('an unchecked PENDING payment is checked; still unpaid, it stays PENDING with no failure', async () => {
    const id = addPayment();
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    const summary = await background.runOnce();
    expect(summary.verify).toMatchObject({ listed: 1, done: 1, failed: 0 });
    expect(checkStatus).toHaveBeenCalledTimes(1);
    expect(row(id)).toMatchObject({
      status: 'PENDING',
      provider_checked_at: now,
      job_attempts: 0,
      next_attempt_at: null,
    });
  });

  it('a PENDING payment paid after the passenger left: PAID and Booking confirmed', async () => {
    const id = addPayment();
    pay(id);
    await background.runOnce();
    expect(row(id)).toMatchObject({ status: 'PAID', booking_notified: 1 });
    expect(bookingPosts()).toHaveLength(1);
  });

  it('an EXPIRED payment within the late-check window is checked: a late payment is recorded', async () => {
    const id = addPayment({ status: 'EXPIRED', expiresAt: at(-14 * MINUTE) });
    pay(id);
    bookingAnswer = conflict; // the hold is over
    await background.runOnce();
    expect(row(id)).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 1 });
  });

  it('a PENDING payment past its QR expiry and not found becomes EXPIRED', async () => {
    const id = addPayment({ expiresAt: at(-MINUTE) });
    await background.runOnce();
    expect(row(id).status).toBe('EXPIRED');
  });

  // Functions: the times depend on `now`, which is set per test.
  it.each([
    ['past the late-check window (15 minutes)', () => ({ status: 'EXPIRED', expiresAt: at(-15 * MINUTE) })],
    ['checked less than one job interval ago', () => ({ extra: { provider_checked_at: at(-29_000) } })],
    ['backing off after a failure', () => ({ extra: { next_attempt_at: at(1000), job_attempts: 2 } })],
    ['a legacy MOCK payment (the mock provider was removed)', () => ({ provider: 'MOCK' })],
    ['FAILED', () => ({ status: 'FAILED' })],
    [
      'EXPIRED and flagged for reconciliation (a mismatch)',
      () => ({ status: 'EXPIRED', extra: { needs_reconciliation: 1 } }),
    ],
  ])('not checked: %s', async (_name, options) => {
    addPayment(options());
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    expect((await background.runOnce()).verify.listed).toBe(0);
    expect(checkStatus).not.toHaveBeenCalled();
  });
});

// A PENDING payment past the late-check window (the job was down, or the provider failed) is never abandoned:
// it stays in the verify list until a provider answer settles it, and only that answer may change it.
describe('stale PENDING payments, past the late-check window', () => {
  const stale = () => addPayment({ expiresAt: at(-3 * 60 * MINUTE) });

  it('still checked: not found, it becomes EXPIRED only after the provider answered', async () => {
    const id = stale();
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    expect((await background.runOnce()).verify).toMatchObject({ listed: 1, done: 1 });
    expect(checkStatus).toHaveBeenCalledTimes(1);
    expect(row(id).status).toBe('EXPIRED');
    // EXPIRED and past the window: no longer listed (a manual check still works).
    now = at(MINUTE);
    expect((await background.runOnce()).verify.listed).toBe(0);
  });

  it('still checked: found paid, it is recorded and Booking is told', async () => {
    const id = stale();
    pay(id);
    bookingAnswer = conflict; // the hold ended long ago
    await background.runOnce();
    expect(row(id)).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 1 });
  });

  it('provider down: it stays PENDING (never guessed EXPIRED or FAILED) and is retried with backoff', async () => {
    const id = stale();
    jest
      .spyOn(provider, 'checkStatus')
      .mockRejectedValue(Object.assign(new Error('down'), { code: 'X', outage: true }));
    await background.runOnce();
    expect(row(id)).toMatchObject({ status: 'PENDING', job_attempts: 1, next_attempt_at: at(30_000) });
    now = at(30_000);
    expect((await background.runOnce()).verify.listed).toBe(1);
    expect(row(id)).toMatchObject({ status: 'PENDING', job_attempts: 2 });
  });

  it('oldest deadline first, so stale payments are settled before newer ones', async () => {
    const fresh = addPayment();
    const old = stale();
    const checked = [];
    jest.spyOn(provider, 'checkStatus').mockImplementation(async (md5) => {
      checked.push(md5);
      return { result: 'NOT_FOUND' };
    });
    await background.runOnce();
    expect(checked).toEqual([row(old).md5, row(fresh).md5]);
  });
});

describe('verify group: re-checking', () => {
  it('checked again once a job interval has passed since the last check', async () => {
    addPayment({ extra: { provider_checked_at: at(-30_000) } });
    expect((await background.runOnce()).verify.listed).toBe(1);
  });
});

describe('notify group: PAID payments Booking does not know yet', () => {
  it('Booking 200: notified, without asking the provider again', async () => {
    const id = paidUnnotified();
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    const summary = await background.runOnce();
    expect(summary.notify).toMatchObject({ listed: 1, done: 1 });
    expect(row(id)).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 0, job_attempts: 0 });
    expect(checkStatus).not.toHaveBeenCalled();
    expect(bookingPosts()[0][0].body).toMatchObject({ paymentId: id, transactionHash: row(id).transaction_hash });
  });

  it('Booking 409: notified and flagged for reconciliation, never retried', async () => {
    const id = paidUnnotified();
    bookingAnswer = conflict;
    await background.runOnce();
    expect(row(id)).toMatchObject({ booking_notified: 1, needs_reconciliation: 1 });
    now = at(24 * 60 * MINUTE);
    expect((await background.runOnce()).notify.listed).toBe(0);
    expect(bookingPosts()).toHaveLength(1);
  });

  it.each([
    ['already notified', { booking_notified: 1 }],
    ['already flagged for reconciliation', { needs_reconciliation: 1 }],
  ])('not retried: %s', async (_name, extra) => {
    paidUnnotified(extra);
    expect((await background.runOnce()).notify.listed).toBe(0);
    expect(bookingPosts()).toHaveLength(0);
  });

  it('Booking 503: left unnotified, retried with a doubling backoff, then confirmed once', async () => {
    const id = paidUnnotified();
    bookingAnswer = unavailable;
    await background.runOnce();
    expect(row(id)).toMatchObject({ booking_notified: 0, job_attempts: 1, next_attempt_at: at(30_000) });

    now = at(29_999); // still backing off
    expect((await background.runOnce()).notify.listed).toBe(0);

    now = at(1);
    await background.runOnce();
    expect(row(id)).toMatchObject({ booking_notified: 0, job_attempts: 2, next_attempt_at: at(60_000) });

    bookingAnswer = confirmed;
    now = at(60_000);
    await background.runOnce();
    expect(row(id)).toMatchObject({ booking_notified: 1, job_attempts: 0, next_attempt_at: null });
    expect(bookingPosts()).toHaveLength(3);
    expect(new Set(bookingPosts().map(([options]) => JSON.stringify(options.body))).size).toBe(1);
  });

  it('Booking 503 stops the notify group for this run (Booking is down for everyone)', async () => {
    paidUnnotified();
    paidUnnotified();
    bookingAnswer = unavailable;
    const summary = await background.runOnce();
    expect(summary.notify).toMatchObject({ listed: 2, failed: 1 });
    expect(summary.bookingDown).toBe(true);
    expect(bookingPosts()).toHaveLength(1);
  });

  it('Booking 403 (configuration): retried only at the slowest pace, logged as an error each time', async () => {
    const error = jest.spyOn(logger, 'error');
    const id = paidUnnotified();
    bookingAnswer = forbidden;
    await background.runOnce();
    expect(row(id)).toMatchObject({ booking_notified: 0, job_attempts: 1, next_attempt_at: at(3600_000) });
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId: id, errorCode: 'BOOKING_ERROR', attempts: 1 }),
      'Background payment check failed',
    );
  });

  it('the backoff never exceeds PAYMENT_RETRY_MAX_SECONDS', () => {
    expect(background.backoffMs(1, false)).toBe(30_000);
    expect(background.backoffMs(2, false)).toBe(60_000);
    expect(background.backoffMs(8, false)).toBe(3600_000);
    expect(background.backoffMs(50, false)).toBe(3600_000);
    expect(background.backoffMs(1, true)).toBe(3600_000);
  });
});

describe('provider failures', () => {
  it('an invalid answer for one payment does not stop the batch', async () => {
    const [bad, good] = [addPayment({ expiresAt: at(MINUTE) }), addPayment({ expiresAt: at(2 * MINUTE) })];
    pay(good);
    const real = provider.checkStatus;
    jest
      .spyOn(provider, 'checkStatus')
      .mockImplementation((md5) => (md5 === row(bad).md5 ? Promise.resolve({ result: 'MAYBE' }) : real(md5)));

    const summary = await background.runOnce();
    expect(summary.verify).toMatchObject({ listed: 2, done: 1, failed: 1 });
    expect(summary.providerDown).toBe(false);
    expect(row(bad)).toMatchObject({ status: 'PENDING', job_attempts: 1, next_attempt_at: at(30_000) });
    expect(row(good)).toMatchObject({ status: 'PAID', booking_notified: 1 });
  });

  it('an unexpected error for one payment does not stop the batch either', async () => {
    const [first, second] = [addPayment({ expiresAt: at(MINUTE) }), addPayment({ expiresAt: at(2 * MINUTE) })];
    const real = verification.processPayment;
    jest
      .spyOn(verification, 'processPayment')
      .mockImplementation((args) => (args.paymentId === first ? Promise.reject(new Error('bug')) : real(args)));
    const summary = await background.runOnce();
    expect(summary.verify).toMatchObject({ done: 1, failed: 1 });
    expect(row(second).provider_checked_at).toEqual(now);
  });

  describe('Bakong errors (fetch stubbed)', () => {
    it('a timeout: the payment backs off, and the rest of the verify group waits for the next run', async () => {
      const [first, second] = [addPayment({ expiresAt: at(MINUTE) }), addPayment({ expiresAt: at(2 * MINUTE) })];
      const fetchMock = jest
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));

      const summary = await background.runOnce();
      expect(summary.providerDown).toBe(true);
      expect(summary.verify).toMatchObject({ listed: 2, failed: 1 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(row(first)).toMatchObject({ status: 'PENDING', job_attempts: 1, next_attempt_at: at(30_000) });
      expect(row(second)).toMatchObject({ status: 'PENDING', job_attempts: 0, provider_checked_at: null });
    });

    it('HTTP 401 (expired token): slowest backoff, logged as an error without the token or md5', async () => {
      const error = jest.spyOn(logger, 'error');
      const id = addPayment();
      jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 401 }));
      await background.runOnce();
      expect(row(id)).toMatchObject({ status: 'PENDING', job_attempts: 1, next_attempt_at: at(3600_000) });
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({ paymentId: id, errorCode: 'BAKONG_HTTP_401' }),
        'Background payment check failed',
      );
      const logged = JSON.stringify(error.mock.calls);
      expect(logged).not.toContain(process.env.BAKONG_API_TOKEN);
      expect(logged).not.toContain(row(id).md5);
    });

    it.each([
      ['HTTP 429 (rate limited)', () => ({ status: 429 }), 'BAKONG_RATE_LIMITED'],
      ['HTTP 503', () => ({ status: 503 }), 'BAKONG_HTTP_503'],
      [
        'errorCode 9 (Bakong cannot connect)',
        () => ({ body: { responseCode: 1, errorCode: 9, data: null } }),
        'BAKONG_UNAVAILABLE',
      ],
    ])('%s: an outage, exponential backoff, the rest of the group waits', async (_name, answer, errorCode) => {
      const warn = jest.spyOn(logger, 'warn');
      const [first, second] = [addPayment({ expiresAt: at(MINUTE) }), addPayment({ expiresAt: at(2 * MINUTE) })];
      bakong.respond(answer);
      const summary = await background.runOnce();
      expect(summary.providerDown).toBe(true);
      expect(bakong.calls).toHaveLength(1);
      expect(row(first)).toMatchObject({ status: 'PENDING', job_attempts: 1, next_attempt_at: at(30_000) });
      expect(row(second)).toMatchObject({ status: 'PENDING', job_attempts: 0 });
      expect(JSON.stringify(warn.mock.calls)).toContain(errorCode);
    });

    it.each([
      ['errorCode 6 (unauthorized)', 6, 'BAKONG_UNAUTHORIZED'],
      ['errorCode 10 (not registered)', 10, 'BAKONG_NOT_REGISTERED'],
    ])('%s: slowest backoff at once, logged as an error, the group stops', async (_name, code, errorCode) => {
      const error = jest.spyOn(logger, 'error');
      const [first, second] = [addPayment({ expiresAt: at(MINUTE) }), addPayment({ expiresAt: at(2 * MINUTE) })];
      bakong.respond(() => ({ body: { responseCode: 1, errorCode: code, data: null } }));
      const summary = await background.runOnce();
      expect(summary.providerDown).toBe(true);
      expect(row(first)).toMatchObject({ status: 'PENDING', job_attempts: 1, next_attempt_at: at(3600_000) });
      expect(row(second).job_attempts).toBe(0);
      expect(error).toHaveBeenCalledWith(expect.objectContaining({ errorCode }), 'Background payment check failed');
    });

    it('errorCode 3 (failed): FAILED, nothing to retry and Booking is not told', async () => {
      const id = addPayment();
      bakong.fail(row(id).md5);
      const summary = await background.runOnce();
      expect(summary.providerDown).toBe(false);
      expect(row(id)).toMatchObject({ status: 'FAILED', job_attempts: 0 });
      expect(bookingPosts()).toHaveLength(0);
    });

    it('the provider being down does not stop Booking retries', async () => {
      addPayment();
      const paid = paidUnnotified();
      jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
      const summary = await background.runOnce();
      expect(summary.providerDown).toBe(true);
      expect(row(paid).booking_notified).toBe(1);
    });
  });
});

describe('bounds, overlap and concurrency', () => {
  it('a run takes at most PAYMENT_JOB_BATCH_SIZE (20) payments per group, oldest deadline first', async () => {
    const ids = Array.from({ length: 25 }, (_, i) => addPayment({ expiresAt: at((i + 1) * 1000) }));
    const summary = await background.runOnce();
    expect(summary.verify.listed).toBe(20);
    expect(model.findDueForVerification).toHaveBeenCalledWith(expect.objectContaining({ limit: 20 }));
    expect(ids.slice(20).every((id) => row(id).provider_checked_at === null)).toBe(true);
    await background.runOnce();
    expect(ids.every((id) => row(id).provider_checked_at !== null)).toBe(true);
  });

  it('never two runs at once in one process: the second returns null and does nothing', async () => {
    addPayment();
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    const [first, second] = await Promise.all([background.runOnce(), background.runOnce()]);
    expect(first.verify.listed).toBe(1);
    expect(second).toBeNull();
    expect(checkStatus).toHaveBeenCalledTimes(1);
  });

  it('another replica claimed the payment between listing and claiming: skipped, nothing called', async () => {
    const id = addPayment();
    const claim = model.claimForVerification.getMockImplementation();
    model.claimForVerification.mockImplementation(async (args) => {
      await claim({ ...args, leaseUntil: at(MINUTE) }); // the other replica wins the row
      return claim(args); // this one now matches nothing
    });
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    expect((await background.runOnce()).verify).toMatchObject({ listed: 1, skipped: 1, done: 0 });
    expect(checkStatus).not.toHaveBeenCalled();
    expect(row(id).next_attempt_at).toEqual(at(MINUTE));
  });

  it('the job and a passenger’s check at the same moment: one provider call, one PAID record, one confirmed booking', async () => {
    const id = addPayment();
    pay(id);
    const checkStatus = jest.spyOn(provider, 'checkStatus');
    await Promise.all([
      background.runOnce(),
      verification.checkPayment({ paymentId: id, user: { userId }, requestId: 'passenger' }),
    ]);
    expect(checkStatus).toHaveBeenCalledTimes(1);
    expect(row(id)).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 0 });
    expect(new Set(bookingPosts().map(([options]) => JSON.stringify(options.body))).size).toBe(1);
  });

  it('shouldStop is checked before each payment: a stopping run ends after the current one', async () => {
    addPayment({ expiresAt: at(MINUTE) });
    addPayment({ expiresAt: at(2 * MINUTE) });
    const shouldStop = jest.fn().mockReturnValueOnce(false).mockReturnValue(true);
    const summary = await background.runOnce({ shouldStop });
    expect(summary.verify).toMatchObject({ listed: 2, done: 1 });
    expect(summary.notify.done).toBe(0);
  });

  it('a database failure while listing is logged and the run continues with the next group', async () => {
    const error = jest.spyOn(logger, 'error');
    const id = paidUnnotified();
    model.findDueForVerification.mockRejectedValue(Object.assign(new Error('gone'), { code: 'ECONNREFUSED' }));
    const summary = await background.runOnce();
    expect(summary.verify.listed).toBe(0);
    expect(row(id).booking_notified).toBe(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ group: 'verify', errorCode: 'ECONNREFUSED' }),
      'Background payment query failed',
    );
  });
});

// The scheduler in src/jobs/index.js, with fake timers and runOnce stubbed.
describe('jobs/index.js lifecycle', () => {
  let jobs;
  beforeEach(() => {
    jest.useFakeTimers();
    jobs = require('../src/jobs');
  });
  afterEach(() => {
    jobs.stop();
    jest.useRealTimers();
  });

  it('runs every PAYMENT_JOB_INTERVAL_SECONDS (30), starting once even if start() is called twice', async () => {
    const runOnce = jest.spyOn(background, 'runOnce').mockResolvedValue({});
    jobs.start();
    jobs.start();
    await jest.advanceTimersByTimeAsync(29_999);
    expect(runOnce).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(runOnce).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(runOnce).toHaveBeenCalledTimes(2);
  });

  it('never overlaps: the next run is scheduled only after a slow run has finished', async () => {
    let finish;
    const runOnce = jest
      .spyOn(background, 'runOnce')
      .mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    jobs.start();
    await jest.advanceTimersByTimeAsync(30_000);
    await jest.advanceTimersByTimeAsync(5 * 60_000); // the run is still going
    expect(runOnce).toHaveBeenCalledTimes(1);
    finish({});
    await jest.advanceTimersByTimeAsync(30_000);
    expect(runOnce).toHaveBeenCalledTimes(2);
  });

  it('stop(): no further runs; a run in progress is told to stop, and stop() resolves when it has', async () => {
    let finish;
    let shouldStop;
    const runOnce = jest.spyOn(background, 'runOnce').mockImplementation((options) => {
      shouldStop = options.shouldStop;
      return new Promise((resolve) => (finish = resolve));
    });
    jobs.start();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(shouldStop()).toBe(false);

    let stopped = false;
    jobs.stop().then(() => (stopped = true));
    expect(shouldStop()).toBe(true);
    await jest.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false); // waiting for the current payment
    finish({});
    await jest.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(true);

    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(runOnce).toHaveBeenCalledTimes(1);
  });

  it('a failing run is logged and does not stop the timer', async () => {
    const error = jest.spyOn(logger, 'error');
    const runOnce = jest.spyOn(background, 'runOnce').mockRejectedValueOnce(new Error('boom')).mockResolvedValue({});
    jobs.start();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(error).toHaveBeenCalledWith(expect.any(Object), 'Background payment run failed');
    await jest.advanceTimersByTimeAsync(30_000);
    expect(runOnce).toHaveBeenCalledTimes(2);
  });

  it('stop() before any run: resolves at once, and nothing ever runs', async () => {
    const runOnce = jest.spyOn(background, 'runOnce').mockResolvedValue({});
    jobs.start();
    await expect(jobs.stop()).resolves.toBeUndefined();
    await jest.advanceTimersByTimeAsync(10 * 60_000);
    expect(runOnce).not.toHaveBeenCalled();
  });
});
