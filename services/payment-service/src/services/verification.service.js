'use strict';
// Contract "Check payment": asks the provider whether the QR was paid, records a verified payment, and tells
// Booking. This is the only code that leads to a PAID payment, and only after the provider confirms the stored
// amount and currency. Nothing the client sends is used, except the payment ID.
//
// Network calls (the provider, Booking) never run while the booking's payments are locked: the lock is taken
// afterwards, and each change re-reads the locked row before it acts.

const bookingClient = require('../clients/booking.client');
const config = require('../config');
const model = require('../models/payment.model');
const provider = require('../providers');
const AppError = require('../utils/AppError');
const clock = require('../utils/clock');
const logger = require('../utils/logger');
const { paymentsTotal, providerRequests, providerDuration } = require('../utils/serviceMetrics');
const payments = require('./payment.service');

const { PAYMENT_RESULT } = bookingClient;
const MAX_HASH_LENGTH = 128; // payments.transaction_hash, and Booking's limit

// providerCode (e.g. BAKONG_HTTP_401) and the provider's permanent and outage hints are for the background job's
// retry decision. The error handler sends only status, code, message and details, so they never reach the client.
const providerUnavailable = (cause) =>
  Object.assign(
    new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'The payment provider is not available. Please try again.'),
    { providerCode: cause?.code, permanent: cause?.permanent === true, outage: cause?.outage === true },
  );

// The adapter's answer, before anything is changed because of it.
function isValidResult(status) {
  if (status?.result === 'NOT_FOUND' || status?.result === 'FAILED') return true;
  return (
    status?.result === 'PAID' &&
    typeof status.transactionHash === 'string' &&
    status.transactionHash.trim() !== '' &&
    status.transactionHash.length <= MAX_HASH_LENGTH &&
    typeof status.amount === 'number' &&
    Number.isFinite(status.amount) &&
    typeof status.currency === 'string'
  );
}

// Throws 503 if the provider fails, times out or answers something unexpected. Never logs the md5.
async function askProvider(row, requestId) {
  const log = { requestId, paymentId: row.payment_id, provider: provider.name };
  const labels = { provider: provider.name };
  const endTimer = providerDuration.startTimer(labels);
  let status;
  try {
    status = await provider.checkStatus(row.md5);
  } catch (err) {
    endTimer();
    providerRequests.inc({ ...labels, result: 'error' });
    // Name and code only: a provider's error message may contain request details.
    logger.error({ ...log, errorName: err?.name, errorCode: err?.code }, 'Payment provider check failed');
    throw providerUnavailable(err);
  }
  endTimer();
  if (!isValidResult(status)) {
    providerRequests.inc({ ...labels, result: 'invalid' });
    logger.error(log, 'Invalid payment provider answer');
    throw providerUnavailable({ code: 'INVALID_PROVIDER_ANSWER' });
  }
  providerRequests.inc({ ...labels, result: status.result });
  return status;
}

// Applies change(tx, current) to the payment under the booking lock, and returns the row as it is afterwards.
// change returns true if it wrote anything. A payment whose status really became newStatus is counted in
// payments_total, once committed (a flag set without a status change is not).
async function underLock(row, newStatus, change) {
  let before = null;
  const result = await model.withBookingLock(row.booking_id, async (tx) => {
    const current = tx.rows.find((r) => r.payment_id === row.payment_id);
    before = current.status;
    return (await change(tx, current)) ? tx.findById(row.payment_id) : current;
  });
  if (before !== newStatus && result.status === newStatus)
    paymentsTotal.inc({ status: newStatus, provider: row.provider });
  return result;
}

// NOT_FOUND: the payment stays PENDING until its QR expires. An EXPIRED one stays EXPIRED (never FAILED):
// it can still be found paid on a later check.
function expireIfDue(row, now) {
  if (row.status !== 'PENDING' || row.expires_at > now) return row;
  return underLock(
    row,
    'EXPIRED',
    (tx, current) => current.status === 'PENDING' && current.expires_at <= now && tx.expire(current.payment_id),
  );
}

// The provider reports a failure: no money was received. Only a PENDING payment becomes FAILED; an EXPIRED one
// stays EXPIRED.
function providerFailed(row, requestId) {
  return underLock(row, 'FAILED', async (tx, current) => {
    const failed = current.status === 'PENDING' && (await tx.markFailed(current.payment_id));
    const log = { requestId, bookingId: row.booking_id, paymentId: row.payment_id, status: current.status };
    logger.info({ ...log, reason: 'provider_failed' }, failed ? 'Payment failed' : 'Provider failure not applied');
    return failed;
  });
}

// The provider confirms money for this QR, but not the stored amount or currency (reason: 'amount' or 'currency').
// It is never PAID and Booking is never told. The money was received, so the payment is flagged
// needs_reconciliation in the database for staff to refund: a PENDING payment becomes FAILED, an EXPIRED one stays
// EXPIRED. The provider's amount, currency and transaction hash are not logged or stored.
function mismatch(row, reason, requestId) {
  return underLock(row, 'FAILED', async (tx, current) => {
    const flagged = ['PENDING', 'EXPIRED'].includes(current.status) && (await tx.markMismatch(current.payment_id));
    logger.warn(
      {
        requestId,
        bookingId: row.booking_id,
        paymentId: row.payment_id,
        reason,
        status: current.status,
        needsReconciliation: flagged,
      },
      'Paid amount or currency does not match: refund by hand',
    );
    return flagged;
  });
}

// Records a payment the provider has confirmed (amount and currency already checked by verify()).
// This is the only place a payment becomes PAID. Returns { outcome, payment }, outcome being:
//   RECORDED          now PAID. needs_reconciliation is set if the booking already had a PAID payment:
//                     the passenger paid twice, and staff must refund one.
//   ALREADY_RECORDED  this payment was already PAID: nothing changes (a repeated check).
//   DUPLICATE_TRANSACTION  the transaction hash is already recorded on another payment: nothing changes.
//   NOT_FOUND, NOT_PAYABLE (a FAILED payment): nothing changes.
async function recordVerifiedPayment({ paymentId, transactionHash, paidAt, requestId }) {
  const found = await model.findById(paymentId);
  if (!found) return { outcome: 'NOT_FOUND', payment: null };

  try {
    const result = await model.withBookingLock(found.booking_id, async (tx) => {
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
    if (result.outcome === 'RECORDED') paymentsTotal.inc({ status: 'PAID', provider: result.payment.provider });
    return result;
  } catch (err) {
    // The error message contains the hash: don't rethrow it to the error handler, which would log it.
    if (err.code !== 'ER_DUP_ENTRY') throw err;
    logger.warn({ requestId, paymentId }, 'Transaction already recorded on another payment');
    return { outcome: 'DUPLICATE_TRANSACTION', payment: await model.findById(paymentId) };
  }
}

async function record(row, status, now, requestId) {
  // Bakong gives no payment time: the time the success is first seen is recorded (contract), and only once.
  const paidAt = status.paidAt instanceof Date && status.paidAt <= now ? status.paidAt : now;
  const { outcome, payment } = await recordVerifiedPayment({
    paymentId: row.payment_id,
    transactionHash: status.transactionHash,
    paidAt,
    requestId,
  });
  if (outcome === 'DUPLICATE_TRANSACTION' || outcome === 'NOT_PAYABLE') {
    logger.warn(
      { requestId, bookingId: row.booking_id, paymentId: row.payment_id, outcome },
      'Verified payment not recorded',
    );
  }
  return payment ?? row;
}

// PENDING or EXPIRED: ask the provider, then change the payment only as its answer allows.
async function verify(row, requestId) {
  // A payment can only be checked by the provider that made its QR. Bakong is the only provider now; a legacy
  // MOCK row (from before the mock provider was removed) was never a real QR and is never sent to Bakong.
  if (row.provider !== provider.name) {
    logger.info(
      { requestId, paymentId: row.payment_id, provider: provider.name },
      'Payment from another provider: not checked',
    );
    return row;
  }

  // At most one provider call per payment per PAYMENT_PROVIDER_MIN_CHECK_SECONDS, across /check, the job and
  // every replica. A check inside that window answers the stored state; the next one asks again.
  const checkedAt = clock.now();
  const checkedBefore = new Date(checkedAt.getTime() - config.providerMinCheckSeconds * 1000);
  if (!(await model.claimProviderCheck({ paymentId: row.payment_id, now: checkedAt, checkedBefore }))) return row;

  const status = await askProvider(row, requestId);
  const now = clock.now();
  if (status.result === 'FAILED') return providerFailed(row, requestId);
  if (status.result === 'NOT_FOUND') return expireIfDue(row, now);
  // Whole riel only (contract 00_Common.md): a fractional amount never equals the stored integer.
  if (status.amount !== row.amount) return mismatch(row, 'amount', requestId);
  if (status.currency !== row.currency) return mismatch(row, 'currency', requestId);
  return record(row, status, now, requestId);
}

// Tells Booking about a PAID payment it hasn't confirmed yet. Booking answers 200 again for the same payment,
// so a repeat (two checks at once, or a retry) is safe. Returns { row, outcome }.
async function notifyBooking(row, requestId) {
  const outcome = await bookingClient.postPaymentResult(row, requestId);
  const log = { requestId, bookingId: row.booking_id, paymentId: row.payment_id, outcome };

  if (outcome === PAYMENT_RESULT.CONFIRMED) {
    await model.markBookingNotified({ paymentId: row.payment_id });
  } else if (outcome === PAYMENT_RESULT.CONFLICT) {
    // A late payment, or the booking was paid by another payment. Booking won't change its mind: stop retrying.
    await model.markBookingNotified({ paymentId: row.payment_id, needsReconciliation: true });
    logger.warn({ ...log, needsReconciliation: true }, 'Booking refused the payment: refund by hand');
  } else if (outcome === PAYMENT_RESULT.RETRY) {
    logger.warn(log, 'Booking not told yet: the next check retries');
    return { row, outcome };
  } else {
    logger.error(log, 'Booking not told: check the configuration');
    return { row, outcome };
  }
  return { row: (await model.findById(row.payment_id)) ?? row, outcome };
}

// A payment flagged needs_reconciliation is real money for staff to refund by hand (an extra PAID payment for a
// booking that already had one, one Booking refused, or a mismatch): it is never checked again and never sent to
// Booking as a valid result. The same rules as the job's lists (TO_VERIFY, TO_NOTIFY in models/payment.model.js).
const needsVerification = (row) => ['PENDING', 'EXPIRED'].includes(row.status) && !row.needs_reconciliation;
const needsBookingNotification = (row) => row.status === 'PAID' && !row.booking_notified && !row.needs_reconciliation;

// The check itself, shared by POST .../check and the background job: verify a PENDING or EXPIRED payment,
// then tell Booking about a PAID one it doesn't know yet. A PAID payment is never verified again.
// Returns { row, bookingOutcome } (bookingOutcome: null when Booking wasn't called).
async function refresh(row, requestId) {
  if (needsVerification(row)) row = await verify(row, requestId);
  if (!needsBookingNotification(row)) return { row, bookingOutcome: null };
  const { row: notified, outcome } = await notifyBooking(row, requestId);
  return { row: notified, bookingOutcome: outcome };
}

// bookingStatus is CONFIRMED once Booking accepted this payment; null otherwise (not told yet, or refused).
async function toCheckResult(row) {
  const bookingNotified = Boolean(row.booking_notified);
  return {
    ...(await payments.toPayment(row)),
    bookingNotified,
    bookingStatus: bookingNotified && !row.needs_reconciliation ? 'CONFIRMED' : null,
  };
}

// POST /api/payments/:paymentId/check. Safe to call again at any time.
async function checkPayment({ paymentId, user, requestId }) {
  let row = await payments.findAccessiblePayment({ paymentId, user });
  ({ row } = await refresh(row, requestId));
  return toCheckResult(row);
}

// The background job's entry point (no passenger, so no owner check). Same rules as POST .../check.
// Returns { row, bookingOutcome }, or { row: null } for an unknown payment.
async function processPayment({ paymentId, requestId }) {
  const row = await model.findById(paymentId);
  return row ? refresh(row, requestId) : { row: null, bookingOutcome: null };
}

module.exports = { checkPayment, processPayment, recordVerifiedPayment };
