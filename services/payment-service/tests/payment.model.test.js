'use strict';
// The real models/payment.model.js with the MySQL pool mocked: checks the SQL guards that protect each
// status change, and that values always go through execute() (never query(), which copies them into errors).
// The behaviour of these updates on the in-memory table is tested in payment.record.test.js.

jest.mock('../src/config/db', () => ({
  pool: { execute: jest.fn(), getConnection: jest.fn() },
  ping: jest.fn(),
  close: jest.fn(),
}));

const { pool } = require('../src/config/db');
const model = require('../src/models/payment.model');

const paymentId = '9a8b7c6d-5e4f-4a3b-8c1d-0e9f8a7b6c5d';
const bookingId = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';

const oneLine = (sql) => sql.replace(/\s+/g, ' ').trim();
const setClause = (sql) => oneLine(sql).split(' WHERE ')[0];
const whereClause = (sql) => oneLine(sql).split(' WHERE ')[1];
const updated = (affectedRows) => [{ affectedRows }];

let conn;
beforeEach(() => {
  jest.resetAllMocks();
  conn = {
    query: jest.fn().mockResolvedValue([]),
    beginTransaction: jest.fn().mockResolvedValue(),
    execute: jest.fn(),
    commit: jest.fn().mockResolvedValue(),
    rollback: jest.fn().mockResolvedValue(),
    release: jest.fn(),
  };
  pool.getConnection.mockResolvedValue(conn);
});

// Runs work inside withBookingLock. The first execute is the locking SELECT; the next answer is `answer`.
async function locked(answer, work) {
  conn.execute.mockResolvedValueOnce([[]]).mockResolvedValueOnce(answer);
  return model.withBookingLock(bookingId, work);
}
const lastSql = () => conn.execute.mock.calls.at(-1);

describe('markBookingNotified', () => {
  it('sets booking_notified on a PAID payment only, by payment ID, without the booking lock', async () => {
    pool.execute.mockResolvedValue(updated(1));
    expect(await model.markBookingNotified({ paymentId })).toBe(true);

    const [sql, values] = pool.execute.mock.calls[0];
    expect(whereClause(sql)).toBe("payment_id = ? AND status = 'PAID'");
    expect(setClause(sql)).toContain('booking_notified = TRUE');
    expect(values).toEqual([false, paymentId]);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  it('a conflict sets needs_reconciliation, and an existing one is never cleared (OR)', async () => {
    pool.execute.mockResolvedValue(updated(1));
    await model.markBookingNotified({ paymentId, needsReconciliation: true });
    const [sql, values] = pool.execute.mock.calls[0];
    expect(setClause(sql)).toContain('needs_reconciliation = (needs_reconciliation OR ?)');
    expect(values).toEqual([true, paymentId]);
  });

  it('changes no status, amount, transaction hash or paid time', async () => {
    pool.execute.mockResolvedValue(updated(1));
    await model.markBookingNotified({ paymentId, needsReconciliation: true });
    const set = setClause(pool.execute.mock.calls[0][0]);
    for (const column of ['status', 'amount', 'currency', 'transaction_hash', 'paid_at', 'md5']) {
      expect(set).not.toMatch(new RegExp(`\\b${column}\\s*=`));
    }
  });

  it('false when no PAID payment matched (unknown ID, or not PAID)', async () => {
    pool.execute.mockResolvedValue(updated(0));
    expect(await model.markBookingNotified({ paymentId })).toBe(false);
  });
});

describe('markFailed (inside the booking lock)', () => {
  it('PENDING -> FAILED only, by payment ID, on the locked connection', async () => {
    expect(await locked(updated(1), (tx) => tx.markFailed(paymentId))).toBe(true);
    const [sql, values] = lastSql();
    expect(setClause(sql)).toBe("UPDATE payments SET status = 'FAILED'");
    expect(whereClause(sql)).toBe("payment_id = ? AND status = 'PENDING'");
    expect(values).toEqual([paymentId]);
    expect(pool.execute).not.toHaveBeenCalled();
    expect(conn.commit).toHaveBeenCalled();
  });

  it('false when nothing matched (PAID, EXPIRED, FAILED or unknown)', async () => {
    expect(await locked(updated(0), (tx) => tx.markFailed(paymentId))).toBe(false);
  });
});

describe('markMismatch (inside the booking lock)', () => {
  it('PENDING -> FAILED, EXPIRED stays EXPIRED, both flagged; never PAID or FAILED; on the locked connection', async () => {
    expect(await locked(updated(1), (tx) => tx.markMismatch(paymentId))).toBe(true);
    const [sql, values] = lastSql();
    expect(setClause(sql)).toBe(
      "UPDATE payments SET status = IF(status = 'PENDING', 'FAILED', status), needs_reconciliation = TRUE",
    );
    expect(whereClause(sql)).toBe("payment_id = ? AND status IN ('PENDING', 'EXPIRED')");
    expect(values).toEqual([paymentId]);
    expect(pool.execute).not.toHaveBeenCalled();
    for (const column of ['amount', 'currency', 'transaction_hash', 'paid_at', 'booking_notified']) {
      expect(setClause(sql)).not.toMatch(new RegExp(`\\b${column}\\s*=`));
    }
  });

  it('false when nothing matched (PAID, FAILED or unknown)', async () => {
    expect(await locked(updated(0), (tx) => tx.markMismatch(paymentId))).toBe(false);
  });
});

describe('expire (inside the booking lock)', () => {
  it('PENDING -> EXPIRED only, and reports whether it expired', async () => {
    expect(await locked(updated(1), (tx) => tx.expire(paymentId))).toBe(true);
    const [sql, values] = lastSql();
    expect(whereClause(sql)).toBe("payment_id = ? AND status = 'PENDING'");
    expect(values).toEqual([paymentId]);
    expect(await locked(updated(0), (tx) => tx.expire(paymentId))).toBe(false);
  });
});

describe('markPaid (unchanged)', () => {
  it('only from PENDING or EXPIRED', async () => {
    await locked(updated(1), (tx) =>
      tx.markPaid({ paymentId, transactionHash: 'tx-1', paidAt: new Date(), needsReconciliation: false }),
    );
    expect(whereClause(lastSql()[0])).toBe("payment_id = ? AND status IN ('PENDING', 'EXPIRED')");
  });
});

describe('provider checks and the background job (002_payment_checks.sql)', () => {
  const now = new Date('2026-12-01T02:00:00.000Z');
  const earlier = new Date('2026-12-01T01:59:30.000Z');
  const verifyQuery = { provider: 'BAKONG', now, expiresAfter: earlier, checkedBefore: earlier };

  it('claimProviderCheck: only a PENDING or EXPIRED payment not checked since checkedBefore', async () => {
    pool.execute.mockResolvedValue(updated(1));
    expect(await model.claimProviderCheck({ paymentId, now, checkedBefore: earlier })).toBe(true);
    const [sql, values] = pool.execute.mock.calls[0];
    expect(setClause(sql)).toBe('UPDATE payments SET provider_checked_at = ?');
    expect(whereClause(sql)).toBe(
      "payment_id = ? AND status IN ('PENDING', 'EXPIRED') AND (provider_checked_at IS NULL OR provider_checked_at <= ?)",
    );
    expect(values).toEqual([now, paymentId, earlier]);
    pool.execute.mockResolvedValue(updated(0));
    expect(await model.claimProviderCheck({ paymentId, now, checkedBefore: earlier })).toBe(false);
  });

  it('findDueForVerification: only payment_id and job_attempts, bounded, with every condition', async () => {
    pool.execute.mockResolvedValue([[{ payment_id: paymentId, job_attempts: 0 }]]);
    expect(await model.findDueForVerification({ ...verifyQuery, limit: 20 })).toEqual([
      { payment_id: paymentId, job_attempts: 0 },
    ]);
    const [sql, values] = pool.execute.mock.calls[0];
    expect(oneLine(sql)).toMatch(/^SELECT payment_id, job_attempts FROM payments WHERE /);
    // A PENDING payment is listed at any age; only an EXPIRED one is bounded by the late-check window.
    expect(oneLine(sql)).toContain(
      "status IN ('PENDING', 'EXPIRED') AND provider = ? AND (status = 'PENDING' OR expires_at > ?)",
    );
    expect(oneLine(sql)).toContain('AND needs_reconciliation = FALSE AND');
    expect(oneLine(sql)).toContain('(provider_checked_at IS NULL OR provider_checked_at <= ?)');
    expect(oneLine(sql)).toContain('(next_attempt_at IS NULL OR next_attempt_at <= ?)');
    expect(oneLine(sql)).toMatch(/ORDER BY expires_at LIMIT \?$/);
    expect(values).toEqual(['BAKONG', earlier, earlier, now, '20']);
    expect(oneLine(sql)).not.toMatch(/md5|\*/);
  });

  it('findDueForNotification: PAID, not notified, not flagged, due; bounded', async () => {
    pool.execute.mockResolvedValue([[]]);
    await model.findDueForNotification({ now, limit: 5 });
    const [sql, values] = pool.execute.mock.calls[0];
    expect(oneLine(sql)).toBe(
      "SELECT payment_id, job_attempts FROM payments WHERE status = 'PAID' AND booking_notified = FALSE " +
        'AND needs_reconciliation = FALSE AND (next_attempt_at IS NULL OR next_attempt_at <= ?) ORDER BY paid_at LIMIT ?',
    );
    expect(values).toEqual([now, '5']);
  });

  it('claims repeat the listing conditions and set only the lease', async () => {
    pool.execute.mockResolvedValue(updated(1));
    const leaseUntil = new Date('2026-12-01T02:02:00.000Z');
    expect(await model.claimForVerification({ ...verifyQuery, paymentId, leaseUntil })).toBe(true);
    expect(await model.claimForNotification({ paymentId, now, leaseUntil })).toBe(true);

    const [[verifySql, verifyValues], [notifySql, notifyValues]] = pool.execute.mock.calls;
    expect(setClause(verifySql)).toBe('UPDATE payments SET next_attempt_at = ?');
    expect(whereClause(verifySql)).toContain("payment_id = ? AND status IN ('PENDING', 'EXPIRED') AND provider = ?");
    expect(verifyValues).toEqual([leaseUntil, paymentId, 'BAKONG', earlier, earlier, now]);
    expect(whereClause(notifySql)).toContain("payment_id = ? AND status = 'PAID' AND booking_notified = FALSE");
    expect(notifyValues).toEqual([leaseUntil, paymentId, now]);

    pool.execute.mockResolvedValue(updated(0)); // another replica holds it
    expect(await model.claimForNotification({ paymentId, now, leaseUntil })).toBe(false);
  });

  it('finishJobAttempt: only job_attempts and next_attempt_at, by payment ID', async () => {
    pool.execute.mockResolvedValue(updated(1));
    await model.finishJobAttempt({ paymentId, attempts: 2, nextAttemptAt: now });
    const [sql, values] = pool.execute.mock.calls[0];
    expect(oneLine(sql)).toBe('UPDATE payments SET job_attempts = ?, next_attempt_at = ? WHERE payment_id = ?');
    expect(values).toEqual([2, now, paymentId]);
  });
});

describe('withBookingLock', () => {
  it('locks the booking rows, and uses query() only for the isolation level (never with values)', async () => {
    await locked(updated(1), (tx) => tx.markFailed(paymentId));
    expect(oneLine(conn.execute.mock.calls[0][0])).toBe(
      'SELECT * FROM payments WHERE booking_id = ? ORDER BY created_at FOR UPDATE',
    );
    expect(conn.query.mock.calls).toEqual([['SET TRANSACTION ISOLATION LEVEL READ COMMITTED']]);
    expect(conn.release).toHaveBeenCalledTimes(1);
  });

  it('rolls back, releases and rethrows when the work throws', async () => {
    const error = new Error('boom');
    await expect(
      locked(updated(1), async (tx) => {
        await tx.markFailed(paymentId);
        throw error;
      }),
    ).rejects.toBe(error);
    expect(conn.rollback).toHaveBeenCalled();
    expect(conn.commit).not.toHaveBeenCalled();
    expect(conn.release).toHaveBeenCalledTimes(1);
  });
});
