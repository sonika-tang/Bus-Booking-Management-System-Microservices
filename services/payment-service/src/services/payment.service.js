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

  // Booking's expiry job runs every 30 seconds, so the status alone doesn't prove the hold is still valid.
  if (expiresAt <= new Date()) throw notPayable({ bookingId, requestId, reason: 'hold_expired' });
  return { ...booking, expiresAt };
}

async function insertPayment(booking, createdAt) {
  const paymentId = randomUUID();
  const paymentReference = newReference();
  const { qrString, md5 } = await provider.createQr({
    amount: booking.totalAmount,
    currency: booking.currency,
    billNumber: paymentReference,
    expiresAt: booking.expiresAt,
  });
  await model.insert({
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
    expiresAt: booking.expiresAt,
    createdAt,
  });
  return model.findById(paymentId);
}

// Returns { created, payment }: created is false when an unexpired PENDING payment already existed.
async function createPayment({ bookingId, userId, requestId }) {
  const booking = await getPayableBooking({ bookingId, userId, requestId });

  for (let attempt = 1; ; attempt += 1) {
    const now = new Date();
    const active = await model.findActiveByBookingId(bookingId);
    // Paid, but Booking doesn't know yet: a second payment would charge the passenger twice.
    if (active.some((row) => row.status === 'PAID')) throw notPayable({ bookingId, requestId, reason: 'already_paid' });

    const pending = active.find((row) => row.status === 'PENDING');
    if (pending && pending.expires_at > now) return { created: false, payment: await toPayment(pending) };
    if (pending) await model.expireOverdue(bookingId, now);

    try {
      const row = await insertPayment(booking, now);
      logger.info({ requestId, bookingId, paymentId: row.payment_id, provider: row.provider }, 'Payment created');
      return { created: true, payment: await toPayment(row) };
    } catch (err) {
      // A simultaneous request won, or the reference is taken: look again.
      if (err.code !== 'ER_DUP_ENTRY' || attempt === MAX_ATTEMPTS) throw err;
    }
  }
}

async function getPayment({ paymentId, user }) {
  const row = await model.findById(paymentId);
  const allowed = row && (user.role === ROLES.ADMIN || row.user_id === user.userId);
  if (!allowed) throw notFound('Payment');
  return toPayment(row);
}

module.exports = { createPayment, getPayment };
