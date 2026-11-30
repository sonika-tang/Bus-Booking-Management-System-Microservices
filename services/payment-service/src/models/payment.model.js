'use strict';
// Always pool.execute (never pool.query) here: query() copies the values, including md5, into error.sql,
// and the error handler logs unexpected errors. execute() keeps the ? placeholders.

const { pool } = require('../config/db');

async function findById(paymentId) {
  const [rows] = await pool.execute('SELECT * FROM payments WHERE payment_id = ?', [paymentId]);
  return rows[0] || null;
}

// The booking's PENDING and PAID payments: at most one of each (unique keys).
async function findActiveByBookingId(bookingId) {
  const [rows] = await pool.execute("SELECT * FROM payments WHERE booking_id = ? AND status IN ('PENDING', 'PAID')", [
    bookingId,
  ]);
  return rows;
}

async function insert(payment) {
  await pool.execute(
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
}

// Frees the booking's single PENDING slot when its payment has passed its deadline.
async function expireOverdue(bookingId, now) {
  await pool.execute(
    "UPDATE payments SET status = 'EXPIRED' WHERE booking_id = ? AND status = 'PENDING' AND expires_at <= ?",
    [bookingId, now],
  );
}

module.exports = { findById, findActiveByBookingId, insert, expireOverdue };
