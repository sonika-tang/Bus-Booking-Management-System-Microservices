'use strict';
// Always execute (never query) with values here: query() copies the values, including md5, into error.sql,
// and the error handler logs unexpected errors. execute() keeps the ? placeholders.

const { pool } = require('../config/db');

// db: the pool, or the connection holding a booking lock (to read what this transaction has changed).
async function selectById(db, paymentId) {
  const [rows] = await db.execute('SELECT * FROM payments WHERE payment_id = ?', [paymentId]);
  return rows[0] || null;
}

const findById = (paymentId) => selectById(pool, paymentId);

// The changes allowed while a booking's payments are locked. Each one runs on the locked connection.
function lockedPayments(conn) {
  return {
    findById: (paymentId) => selectById(conn, paymentId),

    async insert(payment) {
      await conn.execute(
        `INSERT INTO payments (
          payment_id, payment_reference, booking_id, booking_reference, user_id, amount, currency,
          provider, qr_string, md5, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          payment.paymentId,
          payment.paymentReference,
          payment.bookingId,
          payment.bookingReference,
          payment.userId,
          payment.amount,
          payment.currency,
          payment.provider,
          payment.qrString,
          payment.md5,
          payment.expiresAt,
          payment.createdAt,
        ],
      );
    },

    // Only a PENDING payment can expire: a PAID, FAILED or EXPIRED one is never touched. The caller decides
    // when (createPayment also expires an unexpired legacy MOCK payment). Returns true if it expired.
    async expire(paymentId) {
      const [result] = await conn.execute(
        "UPDATE payments SET status = 'EXPIRED' WHERE payment_id = ? AND status = 'PENDING'",
        [paymentId],
      );
      return result.affectedRows === 1;
    },

    // PENDING -> FAILED only (the provider reports a failure). Never touches PAID (real money), EXPIRED (it may
    // still be paid late) or FAILED. Returns true if it failed.
    async markFailed(paymentId) {
      const [result] = await conn.execute(
        "UPDATE payments SET status = 'FAILED' WHERE payment_id = ? AND status = 'PENDING'",
        [paymentId],
      );
      return result.affectedRows === 1;
    },

    // The provider confirmed money for this QR, but not the stored amount or currency: it never becomes PAID.
    // PENDING -> FAILED, EXPIRED stays EXPIRED, and both are flagged needs_reconciliation (money to refund by hand).
    // Never touches PAID or FAILED. Returns true if the payment is now flagged.
    async markMismatch(paymentId) {
      const [result] = await conn.execute(
        `UPDATE payments SET status = IF(status = 'PENDING', 'FAILED', status), needs_reconciliation = TRUE
         WHERE payment_id = ? AND status IN ('PENDING', 'EXPIRED')`,
        [paymentId],
      );
      return result.affectedRows === 1;
    },

    // PENDING or EXPIRED -> PAID. Never overwrites a PAID payment. A transaction hash already recorded
    // on another payment fails with ER_DUP_ENTRY (uq_payments_transaction).
    async markPaid({ paymentId, transactionHash, paidAt, needsReconciliation }) {
      const [result] = await conn.execute(
        `UPDATE payments SET status = 'PAID', transaction_hash = ?, paid_at = ?, needs_reconciliation = ?
         WHERE payment_id = ? AND status IN ('PENDING', 'EXPIRED')`,
        [transactionHash, paidAt, needsReconciliation, paymentId],
      );
      return result.affectedRows === 1;
    },
  };
}

// Runs work({ rows, ...lockedPayments }) in one transaction, holding a lock on every payment of the booking.
// Creating a payment and recording a paid one for the same booking therefore run one at a time.
// READ COMMITTED: the locking read waits for the other transaction and then sees what it committed,
// without the gap locks that make two first inserts deadlock. Two first inserts for a booking that
// has no payment yet are still caught by uq_payments_pending_booking (ER_DUP_ENTRY).
// Commits what work returns; rolls back if it throws.
async function withBookingLock(bookingId, work) {
  const conn = await pool.getConnection();
  try {
    await conn.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await conn.beginTransaction();
    try {
      const [rows] = await conn.execute('SELECT * FROM payments WHERE booking_id = ? ORDER BY created_at FOR UPDATE', [
        bookingId,
      ]);
      const result = await work({ rows, ...lockedPayments(conn) });
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback().catch(() => {}); // keep the original error
      throw err;
    }
  } finally {
    conn.release();
  }
}

// After Booking answered for a PAID payment: Booking needs no more news about it. Runs without the booking
// lock (it is called after Booking's answer, and changes no status). Only ever sets the flags: an existing
// needs_reconciliation stays set, and status, amount, transaction_hash and paid_at are not touched.
// Returns true if the payment exists and is PAID: mysql2 counts matched rows (FOUND_ROWS), so a repeat is true too.
async function markBookingNotified({ paymentId, needsReconciliation = false }) {
  const [result] = await pool.execute(
    `UPDATE payments SET booking_notified = TRUE, needs_reconciliation = (needs_reconciliation OR ?)
     WHERE payment_id = ? AND status = 'PAID'`,
    [needsReconciliation, paymentId],
  );
  return result.affectedRows === 1;
}

// ---------- Provider checks and the background job (db/init/002_payment_checks.sql) ----------
// Claims are conditional UPDATEs: when two requests or two replicas race, the row lock lets one UPDATE match
// and the other match nothing (mysql2 counts matched rows), so only one of them goes on. No lock is held
// while the provider or Booking is called.

// Takes the right to ask the provider about this payment now: true if nobody did since checkedBefore.
async function claimProviderCheck({ paymentId, now, checkedBefore }) {
  const [result] = await pool.execute(
    `UPDATE payments SET provider_checked_at = ?
     WHERE payment_id = ? AND status IN ('PENDING', 'EXPIRED')
       AND (provider_checked_at IS NULL OR provider_checked_at <= ?)`,
    [now, paymentId, checkedBefore],
  );
  return result.affectedRows === 1;
}

// The job's two groups. Each condition is used to list the payments and again to claim one, so a payment
// that changed in between (paid, notified, checked by the passenger) is skipped.
const DUE = '(next_attempt_at IS NULL OR next_attempt_at <= ?)';
// TO_VERIFY: a PENDING payment is always listed until a provider answer settles it, even long after its QR
// expired (the job was down, or the provider failed): it is never left PENDING unchecked. An EXPIRED payment is
// listed only until the late-check window ends (expires_at > ?). A flagged payment is left to staff.
const TO_VERIFY = `status IN ('PENDING', 'EXPIRED') AND provider = ? AND (status = 'PENDING' OR expires_at > ?)
  AND needs_reconciliation = FALSE AND (provider_checked_at IS NULL OR provider_checked_at <= ?) AND ${DUE}`;
const TO_NOTIFY = `status = 'PAID' AND booking_notified = FALSE AND needs_reconciliation = FALSE AND ${DUE}`;

// The values of TO_VERIFY, in order.
const verifyValues = ({ provider, expiresAfter, checkedBefore, now }) => [provider, expiresAfter, checkedBefore, now];

// LIMIT ? with execute() needs the number as a string (mysql2 prepared statements).
const limitValue = (limit) => String(Math.trunc(limit));

// Payments to check with the provider (TO_VERIFY): made by this provider, PENDING (any age) or EXPIRED within the
// late-check window, not flagged, not checked recently, and not backing off. At most `limit`, oldest deadline first.
async function findDueForVerification({ provider, now, expiresAfter, checkedBefore, limit }) {
  const [rows] = await pool.execute(
    `SELECT payment_id, job_attempts FROM payments WHERE ${TO_VERIFY} ORDER BY expires_at LIMIT ?`,
    [...verifyValues({ provider, expiresAfter, checkedBefore, now }), limitValue(limit)],
  );
  return rows;
}

// PAID payments Booking hasn't accepted or refused yet (flagged ones excluded), not backing off.
async function findDueForNotification({ now, limit }) {
  const [rows] = await pool.execute(
    `SELECT payment_id, job_attempts FROM payments WHERE ${TO_NOTIFY} ORDER BY paid_at LIMIT ?`,
    [now, limitValue(limit)],
  );
  return rows;
}

async function claimForVerification({ paymentId, provider, now, expiresAfter, checkedBefore, leaseUntil }) {
  const [result] = await pool.execute(`UPDATE payments SET next_attempt_at = ? WHERE payment_id = ? AND ${TO_VERIFY}`, [
    leaseUntil,
    paymentId,
    ...verifyValues({ provider, expiresAfter, checkedBefore, now }),
  ]);
  return result.affectedRows === 1;
}

async function claimForNotification({ paymentId, now, leaseUntil }) {
  const [result] = await pool.execute(`UPDATE payments SET next_attempt_at = ? WHERE payment_id = ? AND ${TO_NOTIFY}`, [
    leaseUntil,
    paymentId,
    now,
  ]);
  return result.affectedRows === 1;
}

// After the job handled a payment: failures in a row and when it may be taken again (NULL: when due).
// Touches only these two columns.
async function finishJobAttempt({ paymentId, attempts, nextAttemptAt }) {
  await pool.execute('UPDATE payments SET job_attempts = ?, next_attempt_at = ? WHERE payment_id = ?', [
    attempts,
    nextAttemptAt,
    paymentId,
  ]);
}

module.exports = {
  findById,
  withBookingLock,
  markBookingNotified,
  claimProviderCheck,
  findDueForVerification,
  findDueForNotification,
  claimForVerification,
  claimForNotification,
  finishJobAttempt,
};
