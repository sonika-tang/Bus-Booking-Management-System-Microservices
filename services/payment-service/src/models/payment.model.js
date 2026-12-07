'use strict';
// Always execute (never query) with values here: query() copies the values, including md5, into error.sql,
// and the error handler logs unexpected errors. execute() keeps the ? placeholders.

const { pool } = require('../config/db');

async function findById(paymentId) {
  const [rows] = await pool.execute('SELECT * FROM payments WHERE payment_id = ?', [paymentId]);
  return rows[0] || null;
}

// The changes allowed while a booking's payments are locked. Each one runs on the locked connection.
function lockedPayments(conn) {
  return {
    async findById(paymentId) {
      const [rows] = await conn.execute('SELECT * FROM payments WHERE payment_id = ?', [paymentId]);
      return rows[0] || null;
    },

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

    // Only a PENDING payment can expire: a PAID one is never touched.
    async expire(paymentId) {
      await conn.execute("UPDATE payments SET status = 'EXPIRED' WHERE payment_id = ? AND status = 'PENDING'", [
        paymentId,
      ]);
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

module.exports = { findById, withBookingLock };
