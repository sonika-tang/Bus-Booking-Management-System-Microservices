'use strict';
// Real MySQL integration tests: models/payment.model.js and the verification flow on an actual database.
// Not part of `npm test` (no database there, and none in CI). Run with `npm run test:integration` and:
//   PAYMENT_IT_DB_HOST, PAYMENT_IT_DB_PORT, PAYMENT_IT_DB_NAME, PAYMENT_IT_DB_USER, PAYMENT_IT_DB_PASSWORD
// The database must be a throwaway one: the tests DROP and recreate the payments table from db/init/*.sql.
// They refuse to run against payment_db.

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const IT = {
  host: process.env.PAYMENT_IT_DB_HOST,
  port: process.env.PAYMENT_IT_DB_PORT ?? '3306',
  database: process.env.PAYMENT_IT_DB_NAME,
  user: process.env.PAYMENT_IT_DB_USER,
  password: process.env.PAYMENT_IT_DB_PASSWORD,
};
const configured = Boolean(IT.host && IT.database && IT.user && IT.password);
if (configured && IT.database === 'payment_db') {
  throw new Error('PAYMENT_IT_DB_NAME must be a throwaway database, never payment_db');
}

// src/config reads these when the model is first required.
if (configured) {
  Object.assign(process.env, {
    DB_HOST: IT.host,
    DB_PORT: IT.port,
    DB_NAME: IT.database,
    DB_USER: IT.user,
    DB_PASSWORD: IT.password,
  });
}

jest.mock('../../src/utils/httpClient'); // Booking is faked; the database is real
const { installBakongStub } = require('../fixtures/bakong'); // so is Bakong (fetch): no real payment, ever

const suite = configured ? describe : describe.skip;
if (!configured) {
  console.warn('Skipped: set PAYMENT_IT_DB_* to run the MySQL integration tests (see the file header).');
}

suite('payments on real MySQL', () => {
  const mysql = require('mysql2/promise');
  const db = require('../../src/config/db');
  const model = require('../../src/models/payment.model');
  let admin;

  const sqlFile = (name) => fs.readFileSync(path.join(__dirname, '../../db/init', name), 'utf8');
  const minutes = (n) => new Date(Date.now() + n * 60_000);
  const truncateMs = (date) => new Date(Math.floor(date.getTime()));

  async function insert({ status = 'PENDING', provider = 'BAKONG', bookingId = randomUUID(), ...overrides } = {}) {
    const paymentId = randomUUID();
    await model.withBookingLock(bookingId, (tx) =>
      tx.insert({
        paymentId,
        paymentReference: `PAY-${randomUUID()
          .replace(/[^2-9A-HJ-NP-Z]/gi, '')
          .toUpperCase()
          .slice(0, 8)
          .padEnd(8, 'Z')}`,
        bookingId,
        bookingReference: 'BK-7F3K9Q',
        userId: randomUUID(),
        amount: 100_000,
        currency: 'KHR',
        provider,
        qrString: '00020101021229',
        md5: randomUUID().replace(/-/g, ''),
        expiresAt: minutes(5),
        createdAt: new Date(),
        ...overrides,
      }),
    );
    if (status !== 'PENDING')
      await admin.execute('UPDATE payments SET status = ? WHERE payment_id = ?', [status, paymentId]);
    return paymentId;
  }
  const get = (paymentId) => model.findById(paymentId);
  const markPaid = (paymentId, transactionHash, needsReconciliation = false) =>
    model.withBookingLock(null, (tx) =>
      tx.markPaid({ paymentId, transactionHash, paidAt: new Date(), needsReconciliation }),
    );

  beforeAll(async () => {
    admin = await mysql.createConnection({ ...IT, port: Number(IT.port), multipleStatements: true, timezone: 'Z' });
    await admin.query('DROP TABLE IF EXISTS payments');
    await admin.query(sqlFile('001_init.sql'));
    await admin.query(sqlFile('002_payment_checks.sql'));
  });

  afterAll(async () => {
    await admin?.end();
    await db.close();
  });

  beforeEach(() => admin.query('DELETE FROM payments'));

  describe('schema (001 + 002)', () => {
    it('the new columns exist with the right types and defaults', async () => {
      const [columns] = await admin.query(
        `SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments'
           AND COLUMN_NAME IN ('provider_checked_at', 'next_attempt_at', 'job_attempts') ORDER BY COLUMN_NAME`,
      );
      expect(columns).toEqual([
        { COLUMN_NAME: 'job_attempts', COLUMN_TYPE: 'smallint unsigned', IS_NULLABLE: 'NO', COLUMN_DEFAULT: '0' },
        { COLUMN_NAME: 'next_attempt_at', COLUMN_TYPE: 'datetime(3)', IS_NULLABLE: 'YES', COLUMN_DEFAULT: null },
        { COLUMN_NAME: 'provider_checked_at', COLUMN_TYPE: 'datetime(3)', IS_NULLABLE: 'YES', COLUMN_DEFAULT: null },
      ]);
    });

    it('a new row gets the defaults', async () => {
      const row = await get(await insert());
      expect(row).toMatchObject({ provider_checked_at: null, next_attempt_at: null, job_attempts: 0 });
    });

    it('the job indexes exist, and the planner can use them for the two job lists', async () => {
      const [indexes] = await admin.query(
        `SELECT INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'payments' GROUP BY INDEX_NAME`,
      );
      const byName = Object.fromEntries(indexes.map((i) => [i.INDEX_NAME, i.cols]));
      expect(byName.idx_payments_status_expires).toBe('status,expires_at');
      expect(byName.idx_payments_unnotified).toBe('status,booking_notified,needs_reconciliation,paid_at');
      expect(byName.uq_payments_transaction).toBe('transaction_hash');

      for (let i = 0; i < 30; i += 1) await insert({ status: i % 3 === 0 ? 'PAID' : 'FAILED' });
      await admin.query('ANALYZE TABLE payments');
      const [[verifyPlan]] = await admin.query(
        `EXPLAIN SELECT payment_id, job_attempts FROM payments WHERE status IN ('PENDING', 'EXPIRED')
         AND provider = 'BAKONG' AND expires_at > NOW() ORDER BY expires_at LIMIT 20`,
      );
      expect(verifyPlan.possible_keys).toContain('idx_payments_status_expires');
      const [[notifyPlan]] = await admin.query(
        `EXPLAIN SELECT payment_id, job_attempts FROM payments WHERE status = 'PAID' AND booking_notified = FALSE
         AND needs_reconciliation = FALSE ORDER BY paid_at LIMIT 20`,
      );
      expect(notifyPlan.possible_keys).toContain('idx_payments_unnotified');
    });
  });

  describe('status transitions (conditional UPDATEs)', () => {
    it('markMismatch: PENDING -> FAILED + flag, EXPIRED stays EXPIRED + flag, PAID and FAILED untouched', async () => {
      const pending = await insert();
      const expired = await insert({ status: 'EXPIRED' });
      const paid = await insert();
      await markPaid(paid, 'tx-mismatch-paid');
      const failed = await insert({ status: 'FAILED' });
      const mismatch = async (id) => model.withBookingLock((await get(id)).booking_id, (tx) => tx.markMismatch(id));

      expect(await mismatch(pending)).toBe(true);
      expect(await mismatch(expired)).toBe(true);
      expect(await mismatch(paid)).toBe(false);
      expect(await mismatch(failed)).toBe(false);
      expect(await get(pending)).toMatchObject({ status: 'FAILED', needs_reconciliation: 1, transaction_hash: null });
      expect(await get(expired)).toMatchObject({ status: 'EXPIRED', needs_reconciliation: 1, transaction_hash: null });
      expect(await get(paid)).toMatchObject({ status: 'PAID', needs_reconciliation: 0 });
      expect(await get(failed)).toMatchObject({ status: 'FAILED', needs_reconciliation: 0 });
      expect(await mismatch(expired)).toBe(true); // a repeat matches again and changes nothing
      expect(await get(expired)).toMatchObject({ status: 'EXPIRED', needs_reconciliation: 1 });
    });

    it('markPaid: PENDING -> PAID; never over PAID; a transaction hash only once (ER_DUP_ENTRY)', async () => {
      const first = await insert();
      const second = await insert({ status: 'EXPIRED' });
      const id = (await get(first)).booking_id;
      expect(
        await model.withBookingLock(id, (tx) =>
          tx.markPaid({ paymentId: first, transactionHash: 'tx-1', paidAt: new Date(), needsReconciliation: false }),
        ),
      ).toBe(true);
      expect(await markPaid(first, 'tx-other')).toBe(false);
      expect((await get(first)).transaction_hash).toBe('tx-1');
      await expect(markPaid(second, 'tx-1')).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
      expect((await get(second)).status).toBe('EXPIRED'); // rolled back
    });

    it('two PAID payments for one booking are allowed (no old uq_payments_paid_booking)', async () => {
      const bookingId = randomUUID();
      const a = await insert({ bookingId, status: 'EXPIRED' });
      const b = await insert({ bookingId });
      expect(await markPaid(a, 'tx-a')).toBe(true);
      expect(await markPaid(b, 'tx-b', true)).toBe(true);
      expect((await get(b)).needs_reconciliation).toBe(1);
    });

    it('markFailed and expire: PENDING only', async () => {
      const pending = await insert();
      const paid = await insert({ status: 'PAID' });
      const expired = await insert({ status: 'EXPIRED' });
      const run = (fn) => model.withBookingLock(null, fn);
      expect(await run((tx) => tx.markFailed(paid))).toBe(false);
      expect(await run((tx) => tx.markFailed(expired))).toBe(false);
      expect(await run((tx) => tx.expire(paid))).toBe(false);
      expect(await run((tx) => tx.markFailed(pending))).toBe(true);
      expect(await run((tx) => tx.markFailed(pending))).toBe(false);
      expect((await get(paid)).status).toBe('PAID');
      expect((await get(pending)).status).toBe('FAILED');
    });

    it('at most one PENDING payment per booking (uq_payments_pending_booking)', async () => {
      const bookingId = randomUUID();
      await insert({ bookingId });
      await expect(insert({ bookingId })).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
    });

    it('markBookingNotified: PAID only; a repeat is still true (FOUND_ROWS); a flag is never cleared', async () => {
      const id = await insert();
      expect(await model.markBookingNotified({ paymentId: id })).toBe(false); // PENDING
      await markPaid(id, 'tx-n');
      expect(await model.markBookingNotified({ paymentId: id, needsReconciliation: true })).toBe(true);
      expect(await model.markBookingNotified({ paymentId: id, needsReconciliation: false })).toBe(true);
      expect(await get(id)).toMatchObject({ booking_notified: 1, needs_reconciliation: 1, transaction_hash: 'tx-n' });
      expect(await model.markBookingNotified({ paymentId: randomUUID() })).toBe(false);
    });
  });

  describe('booking lock', () => {
    it('two transactions on one booking run one after the other', async () => {
      const bookingId = randomUUID();
      await insert({ bookingId });
      const events = [];
      let release;
      const first = model.withBookingLock(bookingId, async () => {
        events.push('first locked');
        await new Promise((resolve) => (release = resolve));
        events.push('first done');
      });
      await new Promise((resolve) => setTimeout(resolve, 100)); // first holds the lock
      const second = model.withBookingLock(bookingId, async () => events.push('second locked'));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(events).toEqual(['first locked']); // second is waiting
      release();
      await Promise.all([first, second]);
      expect(events).toEqual(['first locked', 'first done', 'second locked']);
    });
  });

  describe('provider checks and job queries', () => {
    const verifyQuery = (now = new Date()) => ({
      provider: 'BAKONG',
      now,
      expiresAfter: new Date(now.getTime() - 15 * 60_000),
      checkedBefore: new Date(now.getTime() - 30_000),
    });

    it('claimProviderCheck: once per interval', async () => {
      const id = await insert();
      const now = new Date();
      const claim = (at) =>
        model.claimProviderCheck({ paymentId: id, now: at, checkedBefore: new Date(at.getTime() - 3000) });
      expect(await claim(now)).toBe(true);
      expect(await claim(new Date(now.getTime() + 2999))).toBe(false);
      expect(await claim(new Date(now.getTime() + 3000))).toBe(true);
      expect((await get(id)).provider_checked_at).toEqual(truncateMs(new Date(now.getTime() + 3000)));
    });

    it('LIMIT ? works with execute() and bounds the list; oldest deadline first; only two columns', async () => {
      const ids = [];
      for (let i = 0; i < 5; i += 1) ids.push(await insert({ expiresAt: minutes(5 - i) }));
      const rows = await model.findDueForVerification({ ...verifyQuery(), limit: 3 });
      expect(rows).toHaveLength(3);
      expect(rows.map((r) => r.payment_id)).toEqual([ids[4], ids[3], ids[2]]);
      expect(Object.keys(rows[0]).sort()).toEqual(['job_attempts', 'payment_id']);
    });

    it('findDueForVerification excludes legacy MOCK rows, recent checks, backoff and the end of the late window', async () => {
      const now = new Date();
      const due = await insert();
      await insert({ provider: 'MOCK' }); // stored before the mock provider was removed: never sent to Bakong
      const recent = await insert();
      await model.claimProviderCheck({ paymentId: recent, now, checkedBefore: now });
      const backingOff = await insert();
      await model.finishJobAttempt({ paymentId: backingOff, attempts: 1, nextAttemptAt: minutes(1) });
      await insert({ status: 'EXPIRED', expiresAt: minutes(-16) });
      await insert({ status: 'FAILED' });
      const rows = await model.findDueForVerification({ ...verifyQuery(now), limit: 20 });
      expect(rows.map((r) => r.payment_id)).toEqual([due]);
    });

    it('findDueForVerification lists a stale PENDING payment at any age, never a flagged EXPIRED one', async () => {
      const now = new Date();
      const stale = await insert({ expiresAt: minutes(-180) });
      const flagged = await insert({ status: 'EXPIRED' });
      await admin.execute('UPDATE payments SET needs_reconciliation = TRUE WHERE payment_id = ?', [flagged]);
      await insert({ status: 'EXPIRED', expiresAt: minutes(-16) }); // past the late window
      const rows = await model.findDueForVerification({ ...verifyQuery(now), limit: 20 });
      expect(rows.map((r) => r.payment_id)).toEqual([stale]);
      expect(
        await model.claimForVerification({ ...verifyQuery(now), paymentId: flagged, leaseUntil: minutes(2) }),
      ).toBe(false);
      expect(await model.claimForVerification({ ...verifyQuery(now), paymentId: stale, leaseUntil: minutes(2) })).toBe(
        true,
      );
    });

    it('the new verify condition can still use idx_payments_status_expires', async () => {
      for (let i = 0; i < 30; i += 1) await insert({ status: i % 3 === 0 ? 'PAID' : 'FAILED' });
      await admin.query('ANALYZE TABLE payments');
      const [[plan]] = await admin.query(
        `EXPLAIN SELECT payment_id, job_attempts FROM payments WHERE status IN ('PENDING', 'EXPIRED')
         AND provider = 'BAKONG' AND (status = 'PENDING' OR expires_at > NOW()) AND needs_reconciliation = FALSE
         ORDER BY expires_at LIMIT 20`,
      );
      expect(plan.possible_keys).toContain('idx_payments_status_expires');
    });

    it('findDueForNotification: PAID, not notified, not flagged, due', async () => {
      const due = await insert();
      await markPaid(due, 'tx-due');
      const notified = await insert();
      await markPaid(notified, 'tx-notified');
      await model.markBookingNotified({ paymentId: notified });
      const flagged = await insert();
      await markPaid(flagged, 'tx-flagged', true);
      const rows = await model.findDueForNotification({ now: new Date(), limit: 20 });
      expect(rows.map((r) => r.payment_id)).toEqual([due]);
    });

    it('claims: two connections claiming the same payment at once, exactly one wins', async () => {
      const id = await insert();
      const now = new Date();
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          model.claimForVerification({ ...verifyQuery(now), paymentId: id, leaseUntil: minutes(2) }),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await model.findDueForVerification({ ...verifyQuery(now), limit: 20 })).toEqual([]); // leased
    });

    it('a lease that ran out can be claimed again; finishJobAttempt sets only its two columns', async () => {
      const id = await insert();
      await markPaid(id, 'tx-lease');
      const now = new Date();
      expect(await model.claimForNotification({ paymentId: id, now, leaseUntil: new Date(now.getTime() + 1000) })).toBe(
        true,
      );
      expect(await model.claimForNotification({ paymentId: id, now, leaseUntil: minutes(2) })).toBe(false);
      expect(
        await model.claimForNotification({
          paymentId: id,
          now: new Date(now.getTime() + 1000),
          leaseUntil: minutes(2),
        }),
      ).toBe(true);
      await model.finishJobAttempt({ paymentId: id, attempts: 3, nextAttemptAt: null });
      expect(await get(id)).toMatchObject({
        job_attempts: 3,
        next_attempt_at: null,
        status: 'PAID',
        transaction_hash: 'tx-lease',
      });
    });
  });

  describe('the verification flow on real MySQL (Bakong and Booking faked)', () => {
    let bakong;
    beforeEach(() => {
      bakong = installBakongStub();
    });
    afterEach(() => jest.restoreAllMocks());

    it('processPayment: PENDING -> PAID -> Booking confirmed, once', async () => {
      const { callService } = require('../../src/utils/httpClient');
      callService.mockResolvedValue({ status: 200, body: { data: { status: 'CONFIRMED' } } });
      const verification = require('../../src/services/verification.service');

      const id = await insert();
      const row = await get(id);
      bakong.pay({ md5: row.md5, amount: row.amount, currency: row.currency });
      const results = await Promise.all(
        [1, 2, 3].map(() => verification.processPayment({ paymentId: id, requestId: 'it' })),
      );
      expect(results.some((r) => r.row.status === 'PAID')).toBe(true);
      expect(await get(id)).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 0 });
      const [[{ count }]] = await admin.query(
        'SELECT COUNT(*) AS count FROM payments WHERE transaction_hash IS NOT NULL',
      );
      expect(count).toBe(1);
      expect(bakong.calls.every((call) => call.md5 === row.md5)).toBe(true);
    });

    it('the same Bakong transaction hash reported for two payments is recorded only once (unique key)', async () => {
      const { callService } = require('../../src/utils/httpClient');
      callService.mockReset();
      callService.mockResolvedValue({ status: 200, body: { data: { status: 'CONFIRMED' } } });
      const verification = require('../../src/services/verification.service');

      const [first, second] = [await insert(), await insert()];
      const hash = 'f'.repeat(64);
      for (const id of [first, second]) {
        const row = await get(id);
        bakong.pay({ md5: row.md5, amount: row.amount, currency: row.currency, hash });
      }
      await verification.processPayment({ paymentId: first, requestId: 'it-dup-1' });
      await verification.processPayment({ paymentId: second, requestId: 'it-dup-2' });
      expect(await get(first)).toMatchObject({ status: 'PAID', transaction_hash: hash });
      expect(await get(second)).toMatchObject({ status: 'PENDING', transaction_hash: null });
    });

    it('Bakong "Transaction failed." (errorCode 3): FAILED; a timeout: nothing changes', async () => {
      const verification = require('../../src/services/verification.service');
      const failed = await insert();
      bakong.fail((await get(failed)).md5);
      await verification.processPayment({ paymentId: failed, requestId: 'it-failed' });
      expect((await get(failed)).status).toBe('FAILED');

      const waiting = await insert();
      bakong.respond(() => Promise.reject(new DOMException('timeout', 'TimeoutError')));
      await expect(verification.processPayment({ paymentId: waiting, requestId: 'it-timeout' })).rejects.toMatchObject({
        status: 503,
        providerCode: 'BAKONG_TIMEOUT',
      });
      expect(await get(waiting)).toMatchObject({ status: 'PENDING', transaction_hash: null });
    });

    it('a second paid payment for the same booking is recorded and flagged, never sent to Booking', async () => {
      const { callService } = require('../../src/utils/httpClient');
      callService.mockReset();
      callService.mockResolvedValue({ status: 200, body: { data: { status: 'CONFIRMED' } } });
      const verification = require('../../src/services/verification.service');

      const first = await insert();
      const bookingId = (await get(first)).booking_id;
      const firstRow = await get(first);
      bakong.pay({ md5: firstRow.md5, amount: firstRow.amount, currency: firstRow.currency });
      await verification.processPayment({ paymentId: first, requestId: 'it-first' });

      const second = await insert({ bookingId });
      const secondRow = await get(second);
      bakong.pay({ md5: secondRow.md5, amount: secondRow.amount, currency: secondRow.currency });
      await verification.processPayment({ paymentId: second, requestId: 'it-second' });

      expect(await get(first)).toMatchObject({ status: 'PAID', booking_notified: 1, needs_reconciliation: 0 });
      expect(await get(second)).toMatchObject({ status: 'PAID', booking_notified: 0, needs_reconciliation: 1 });
      const sent = callService.mock.calls.filter(([o]) => o.method === 'POST').map(([o]) => o.body.paymentId);
      expect(sent).toEqual([first]);
      expect(await model.findDueForNotification({ now: new Date(), limit: 20 })).toEqual([]);
    });
  });
});
