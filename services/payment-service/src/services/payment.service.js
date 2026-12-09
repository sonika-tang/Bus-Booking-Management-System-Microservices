'use strict';

const { randomInt, randomUUID } = require('node:crypto');
const QRCode = require('qrcode');
const config = require('../config');
const bookingClient = require('../clients/booking.client');
const { ROLES } = require('../middleware/auth');
const model = require('../models/payment.model');
const provider = require('../providers');
const AppError = require('../utils/AppError');
const clock = require('../utils/clock');
const logger = require('../utils/logger');
const { paymentsTotal } = require('../utils/serviceMetrics');

const REFERENCE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0, O, 1 or I
const MAX_AMOUNT = 4_294_967_295; // INT UNSIGNED
const MAX_ATTEMPTS = 3;
const RETRYABLE = new Set(['ER_DUP_ENTRY', 'ER_LOCK_DEADLOCK']);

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

// A QR can still be made only if its deadline (see qrDeadline) is in the future: the hold must last longer than
// PAYMENT_QR_HOLD_BUFFER_SECONDS from now.
function assertQrPossible(booking, requestId, now = clock.now()) {
  if (qrDeadline(booking.expiresAt, now) <= now) {
    const reason = booking.expiresAt <= now ? 'hold_expired' : 'hold_ending';
    throw notPayable({ bookingId: booking.bookingId, requestId, reason });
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
  assertQrPossible(payable, requestId);
  return payable;
}

// A pending payment is reused only if it is unexpired and Bakong can verify it. A legacy MOCK payment (made
// before the mock provider was removed) can never be paid, so it is replaced; a pending BAKONG payment is kept:
// it is a real QR the passenger may already have paid.
function isReusable(pending, now) {
  return pending.expires_at > now && pending.provider === provider.name;
}

// NBC QR Payment Integration guide: "The QR code time-out shall not exceed 10 mins." The QR expires
// PAYMENT_QR_HOLD_BUFFER_SECONDS (0-120, default 60) before the hold ends, or PAYMENT_QR_EXPIRY_MINUTES (1-10,
// default 10) after it is made, whichever is earlier. A passenger whose QR expires while the hold still runs gets a
// new one on the next POST /api/payments.
//
// The buffer exists because Booking confirms only while the hold runs (or, after it, only if paidAt was before the
// hold ended and the seats are still this booking's). Bakong usually gives no payment time, so paidAt is the time
// the payment is first seen here: a payment made at the very end of the hold would be seen, and so dated, after
// it, and Booking would refuse it. Ending the QR earlier leaves time for the next check to see the payment first.
const MAX_QR_LIFETIME_MS = config.qrExpiryMinutes * 60_000;
const HOLD_BUFFER_MS = config.qrHoldBufferSeconds * 1000;
function qrDeadline(holdExpiresAt, now) {
  return new Date(Math.min(holdExpiresAt.getTime() - HOLD_BUFFER_MS, now.getTime() + MAX_QR_LIFETIME_MS));
}

async function insertPayment(tx, booking, requestId) {
  // Last check before the QR: the hold may have run out (or come within the buffer) while this request waited for
  // Booking or the lock. Bakong refuses an expired QR (and the KHQR SDK refuses to make one).
  const now = clock.now();
  assertQrPossible(booking, requestId, now);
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
      const { created, row, expired } = await model.withBookingLock(bookingId, async (tx) => {
        // Paid, but Booking doesn't know yet: a second payment would charge the passenger twice.
        if (tx.rows.some((r) => r.status === 'PAID'))
          throw notPayable({ bookingId, requestId, reason: 'already_paid' });

        const pending = tx.rows.find((r) => r.status === 'PENDING');
        if (pending && isReusable(pending, clock.now())) return { created: false, row: pending };
        const replaced = pending && (await tx.expire(pending.payment_id)) ? pending : null;

        return { created: true, row: await insertPayment(tx, booking, requestId), expired: replaced };
      });
      // Counted only once committed.
      if (expired) paymentsTotal.inc({ status: 'EXPIRED', provider: expired.provider });
      if (created) {
        paymentsTotal.inc({ status: 'PENDING', provider: row.provider });
        logger.info({ requestId, bookingId, paymentId: row.payment_id, provider: row.provider }, 'Payment created');
      }
      return { created, payment: await toPayment(row) };
    } catch (err) {
      if (!RETRYABLE.has(err.code) || attempt === MAX_ATTEMPTS) throw err;
    }
  }
}

// The stored payment, if `user` may use it: its own passenger, or any ADMIN when adminAllowed. Everyone else gets
// the same 404 as for an unknown payment, so another passenger's payment IDs can't be probed.
// Used by every route that takes a :paymentId (here and in verification.service.js).
async function findAccessiblePayment({ paymentId, user, adminAllowed = false }) {
  const row = await model.findById(paymentId);
  const allowed = row && (row.user_id === user.userId || (adminAllowed && user.role === ROLES.ADMIN));
  if (!allowed) throw notFound('Payment');
  return row;
}

async function getPayment({ paymentId, user }) {
  return toPayment(await findAccessiblePayment({ paymentId, user, adminAllowed: true }));
}

module.exports = { createPayment, getPayment, findAccessiblePayment, notFound, toPayment };
