'use strict';

const config = require('../config');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const { callService } = require('../utils/httpClient');

// Returns { bookingId, bookingReference, userId, status, totalAmount, currency, holdExpiresAt }, or null if not found.
async function getBooking(bookingId, requestId) {
  const { status, body } = await callService({
    service: 'booking-service',
    baseUrl: config.bookingServiceUrl,
    path: `/internal/bookings/${encodeURIComponent(bookingId)}`,
    requestId,
  });
  if (status === 404) return null;
  if (status === 200 && body?.data) return body.data;

  // For example 403: a wrong INTERNAL_API_KEY. Not the passenger's fault.
  logger.error({ requestId, target: 'booking-service', status }, 'Unexpected internal response');
  throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'booking-service is not available.');
}

// What the caller does next, after telling Booking about a payment.
const PAYMENT_RESULT = Object.freeze({
  CONFIRMED: 'CONFIRMED', // 200: the booking is confirmed by this payment (now or earlier). Stop.
  CONFLICT: 'CONFLICT', // 409: Booking refused it (late, cancelled, paid by another payment...). Reconcile, stop.
  RETRY: 'RETRY', // Booking busy (503), down, slow or erroring: send the same result again later.
  ERROR: 'ERROR', // 400, 403, 404 or anything else: a bug or a configuration problem. Retrying soon won't help.
});

// Tells Booking that a payment is PAID. `payment` is the stored payments row (from models/), never client input.
// Booking answers 200 again for the same paymentId, so resending after RETRY is safe, even after a timeout
// where Booking may already have confirmed. Never logs the transaction hash.
async function postPaymentResult(payment, requestId) {
  if (payment?.status !== 'PAID' || !payment.transaction_hash || !(payment.paid_at instanceof Date)) {
    throw new Error('postPaymentResult needs a stored PAID payment');
  }
  const log = { requestId, target: 'booking-service', bookingId: payment.booking_id, paymentId: payment.payment_id };

  let response;
  try {
    response = await callService({
      service: 'booking-service',
      baseUrl: config.bookingServiceUrl,
      method: 'POST',
      path: `/internal/bookings/${encodeURIComponent(payment.booking_id)}/payment-result`,
      body: {
        paymentId: payment.payment_id,
        paymentReference: payment.payment_reference,
        status: 'PAID',
        amount: payment.amount,
        currency: payment.currency,
        paidAt: payment.paid_at.toISOString(),
        transactionHash: payment.transaction_hash,
      },
      requestId,
    });
  } catch (err) {
    // callService throws 503 (and logs it) for a timeout, a network error or any 5xx answer.
    if (err instanceof AppError && err.code === 'DEPENDENCY_UNAVAILABLE') return PAYMENT_RESULT.RETRY;
    throw err;
  }

  const { status, body } = response;
  const code = body?.error?.code;
  if (status === 200 && body?.data?.status === 'CONFIRMED') return PAYMENT_RESULT.CONFIRMED;
  if (status === 409) {
    logger.warn({ ...log, status, code }, 'Booking refused the payment result');
    return PAYMENT_RESULT.CONFLICT;
  }

  logger.error({ ...log, status, code }, 'Unexpected internal response');
  // A 200 without the expected body: resending is safe, and Booking answers the same way for this paymentId.
  return status === 200 ? PAYMENT_RESULT.RETRY : PAYMENT_RESULT.ERROR;
}

module.exports = { getBooking, postPaymentResult, PAYMENT_RESULT };
