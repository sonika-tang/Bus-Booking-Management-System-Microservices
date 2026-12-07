'use strict';

const { randomInt, randomUUID } = require('node:crypto');
const QRCode = require('qrcode');
const config = require('../config');
const bookingClient = require('../clients/booking.client');
const { ROLES } = require('../middleware/auth');
const model = require('../models/payment.model');
const provider = require('../providers');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');

const REFERENCE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0, O, 1 or I
const MAX_AMOUNT = 4_294_967_295; // INT UNSIGNED
const MAX_ATTEMPTS = 3;
const RETRYABLE = new Set(['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK']);

const clock = { now: () => new Date() };

const notFound = (resource) => new AppError(404, 'NOT_FOUND', `${resource} not found.`);

function newReference() {
  const characters = Array.from({ length: 8 }, () => REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)]);
  return `PAY-${characters.join('')}`;
}

// Row -> Payment object. md5 must never be added here.
async function toPayment(row) {
  return {
    paymentId: row.payment_id,
    paymentReference: row.payment_reference,
    bookingId: row.booking_id,
    bookingReference: row.booking_reference,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    provider: row.provider,
    qrString: row.qr_string,
    qrImage: await QRCode.toDataURL(row.qr_string),
    expiresAt: row.expires_at.toISOString(),
    paidAt: row.paid_at ? row.paid_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
  };
}

function notPayable({ bookingId, requestId, reason }) {
  logger.warn({ requestId, bookingId, reason }, 'Booking not payable');
  return new AppError(409, 'BOOKING_NOT_PAYABLE', 'This booking cannot be paid.');
}

function assertHoldValid(booking, requestId, now = clock.now()) {
  if (booking.expiresAt <= now) {
    throw notPayable({ bookingId: booking.bookingId, requestId, reason: 'hold_expired' });
  }
}

// Contract steps 1-4: the passenger's own booking, payable, with the amount and deadline from Booking.
async function getPayableBooking({ bookingId, userId, requestId }) {
  const booking = await bookingClient.getBooking(bookingId, requestId);
  if (!booking || booking.userId !== userId) throw notFound('Booking');
  if (booking.status !== 'PENDING_PAYMENT') throw notPayable({ bookingId, requestId, reason: 'status' });

  const expiresAt = new Date(booking.holdExpiresAt);
  const valid =
    booking.bookingId === bookingId &&
    typeof booking.bookingReference === 'string' &&
    Number.isInteger(booking.totalAmount) &&
    booking.totalAmount > 0 &&
    booking.totalAmount <= MAX_AMOUNT &&
    booking.currency === config.currency &&
    typeof booking.holdExpiresAt === 'string' &&
    !Number.isNaN(expiresAt.getTime());
  if (!valid) {
    logger.error({ requestId, bookingId, target: 'booking-service' }, 'Invalid booking data');
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'booking-service is not available.');
  }

  const payable = { ...booking, expiresAt };
  assertHoldValid(payable, requestId);
  return payable;
}

// A pending payment is reused only if it is unexpired and this provider could verify it. In Bakong mode
// a MOCK payment can never be paid, so it is replaced. A pending BAKONG payment is always kept: it is a real
// QR the passenger may already have paid.
function isReusable(pending, now) {
  return pending.expires_at > now && (pending.provider === provider.name || pending.provider === 'BAKONG');
}

// NBC QR Payment Integration guide: "The QR code time-out shall not exceed 10 mins." The QR expires with the
// hold, or 10 minutes after it is made if the hold is longer (SEAT_HOLD_MINUTES > 10). A passenger whose QR
// expires while the hold still runs gets a new one on the next POST /api/payments.
const MAX_QR_LIFETIME_MS = 10 * 60_000;
const qrDeadline = (holdExpiresAt, now) =>
  new Date(Math.min(holdExpiresAt.getTime(), now.getTime() + MAX_QR_LIFETIME_MS));

async function insertPayment(tx, booking, requestId) {
  // Last check before the QR: the hold may have run out while this request waited for Booking or the lock.
  // Bakong refuses an expired QR, and the mock would hand out one that can't be paid.
  const now = clock.now();
  assertHoldValid(booking, requestId, now);
  const expiresAt = qrDeadline(booking.expiresAt, now);

  const paymentId = randomUUID();
  const paymentReference = newReference();
  const { qrString, md5 } = await provider.createQr({
    amount: booking.totalAmount,
    currency: booking.currency,
    billNumber: paymentReference,
    expiresAt,
  });
  await tx.insert({
    paymentId,
    paymentReference,
    bookingId: booking.bookingId,
    bookingReference: booking.bookingReference,
    userId: booking.userId,
    amount: booking.totalAmount,
    currency: booking.currency,
    provider: provider.name,
    qrString,
    md5,
    expiresAt,
    createdAt: now,
  });
  return tx.findById(paymentId);
}

// Returns { created, payment }: created is false when a reusable PENDING payment already existed.
async function createPayment({ bookingId, userId, requestId }) {
  const booking = await getPayableBooking({ bookingId, userId, requestId });

  for (let attempt = 1; ; attempt += 1) {
    try {
      const { created, row } = await model.withBookingLock(bookingId, async (tx) => {
        // Paid, but Booking doesn't know yet: a second payment would charge the passenger twice.
        if (tx.rows.some((r) => r.status === 'PAID'))
          throw notPayable({ bookingId, requestId, reason: 'already_paid' });

        const pending = tx.rows.find((r) => r.status === 'PENDING');
        if (pending && isReusable(pending, clock.now())) return { created: false, row: pending };
        if (pending) await tx.expire(pending.payment_id);

        return { created: true, row: await insertPayment(tx, booking, requestId) };
      });
      if (created)
        logger.info({ requestId, bookingId, paymentId: row.payment_id, provider: row.provider }, 'Payment created');
      return { created, payment: await toPayment(row) };
    } catch (err) {
      if (!RETRYABLE.has(err.code) || attempt === MAX_ATTEMPTS) throw err;
    }
  }
}

// Records a payment the provider has confirmed (amount and currency already checked by the caller).
// For the verification service of issue #9; no route calls it yet.
// Returns { outcome, payment }, outcome being:
//   RECORDED          now PAID. needs_reconciliation is set if the booking already had a PAID payment:
//                     the passenger paid twice, and staff must refund one.
//   ALREADY_RECORDED  this payment was already PAID: nothing changes (a repeated check).
//   DUPLICATE_TRANSACTION  the transaction hash is already recorded on another payment: nothing changes.
//   NOT_FOUND, NOT_PAYABLE (a FAILED payment): nothing changes.
async function recordVerifiedPayment({ paymentId, transactionHash, paidAt, requestId }) {
  const found = await model.findById(paymentId);
  if (!found) return { outcome: 'NOT_FOUND', payment: null };

  try {
    return await model.withBookingLock(found.booking_id, async (tx) => {
      const payment = tx.rows.find((r) => r.payment_id === paymentId);
      if (payment.status === 'PAID') return { outcome: 'ALREADY_RECORDED', payment };
      if (!['PENDING', 'EXPIRED'].includes(payment.status)) return { outcome: 'NOT_PAYABLE', payment };

      const needsReconciliation = tx.rows.some((r) => r.status === 'PAID');
      await tx.markPaid({ paymentId, transactionHash, paidAt, needsReconciliation });
      const level = needsReconciliation ? 'warn' : 'info';
      logger[level](
        { requestId, bookingId: found.booking_id, paymentId, needsReconciliation },
        'Payment recorded as paid',
      );
      return { outcome: 'RECORDED', payment: await tx.findById(paymentId) };
    });
  } catch (err) {
    // The error message contains the hash: don't rethrow it to the error handler, which would log it.
    if (err.code !== 'ER_DUP_ENTRY') throw err;
    logger.warn({ requestId, paymentId }, 'Transaction already recorded on another payment');
    return { outcome: 'DUPLICATE_TRANSACTION', payment: await model.findById(paymentId) };
  }
}

async function getPayment({ paymentId, user }) {
  const row = await model.findById(paymentId);
  const allowed = row && (user.role === ROLES.ADMIN || row.user_id === user.userId);
  if (!allowed) throw notFound('Payment');
  return toPayment(row);
}

module.exports = { createPayment, getPayment, recordVerifiedPayment, clock };
