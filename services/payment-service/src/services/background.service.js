'use strict';

const { randomUUID } = require('node:crypto');
const config = require('../config');
const { PAYMENT_RESULT } = require('../clients/booking.client');
const model = require('../models/payment.model');
const provider = require('../providers');
const clock = require('../utils/clock');
const logger = require('../utils/logger');
const verification = require('./verification.service');

// Longer than one payment can take (provider 5 s + Booking 3 s + database). If the service stops mid-payment,
// the lease runs out and a later run takes the payment again.
const LEASE_MS = 2 * 60_000;

const secondsAgo = (now, seconds) => new Date(now.getTime() - seconds * 1000);
const later = (now, ms) => new Date(now.getTime() + ms);

// Doubles from PAYMENT_JOB_INTERVAL_SECONDS after each failure in a row, up to PAYMENT_RETRY_MAX_SECONDS.
function backoffMs(attempts, permanent) {
  const { intervalSeconds, retryMaxSeconds } = config.jobs;
  const seconds = permanent ? retryMaxSeconds : Math.min(intervalSeconds * 2 ** (attempts - 1), retryMaxSeconds);
  return seconds * 1000;
}

const GROUPS = {
  verify: {
    query(now) {
      return {
        provider: provider.name,
        now,
        expiresAfter: secondsAgo(now, config.jobs.lateCheckMinutes * 60),
        checkedBefore: secondsAgo(now, config.jobs.intervalSeconds),
      };
    },
    find: (query, limit) => model.findDueForVerification({ ...query, limit }),
    claim: (query, paymentId, leaseUntil) => model.claimForVerification({ ...query, paymentId, leaseUntil }),
  },
  notify: {
    query: (now) => ({ now }),
    find: (query, limit) => model.findDueForNotification({ ...query, limit }),
    claim: (query, paymentId, leaseUntil) => model.claimForNotification({ ...query, paymentId, leaseUntil }),
  },
};

// Handles one listed payment. Returns { result: 'skipped' | 'done' | 'failed', providerDown, bookingDown }.
async function handle(group, query, item) {
  const paymentId = item.payment_id;
  if (!(await group.claim(query, paymentId, later(query.now, LEASE_MS)))) return { result: 'skipped' };

  const requestId = `job-${randomUUID()}`;
  const log = { requestId, paymentId };
  let failure = null; // { permanent, code }
  let providerDown = false;
  let bookingDown = false;
  try {
    const { bookingOutcome } = await verification.processPayment({ paymentId, requestId });
    // RETRY and ERROR were already logged by the verification service.
    if (bookingOutcome === PAYMENT_RESULT.RETRY) {
      failure = { permanent: false, code: 'BOOKING_RETRY' };
      bookingDown = true;
    } else if (bookingOutcome === PAYMENT_RESULT.ERROR) {
      failure = { permanent: true, code: 'BOOKING_ERROR' };
    }
  } catch (err) {
    // Provider errors were already logged by the verification service; this adds the retry decision. The provider
    // says whether its error is permanent (wait the longest backoff, log an error) or an outage (stop the verify
    // group for this run). Any other error (the database, for example) is neither.
    const code = err?.providerCode ?? err?.code ?? err?.name;
    failure = { permanent: err?.permanent === true, code };
    providerDown = err?.outage === true;
  }

  const attempts = failure ? item.job_attempts + 1 : 0;
  const nextAttemptAt = failure ? later(clock.now(), backoffMs(attempts, failure.permanent)) : null;
  if (failure) {
    const level = failure.permanent ? 'error' : 'warn';
    logger[level]({ ...log, errorCode: failure.code, attempts, nextAttemptAt }, 'Background payment check failed');
  }
  try {
    await model.finishJobAttempt({ paymentId, attempts, nextAttemptAt });
  } catch (err) {
    // The lease still holds the payment back; a later run takes it again.
    logger.error({ ...log, errorCode: err?.code }, 'Could not save the background check result');
  }
  return { result: failure ? 'failed' : 'done', providerDown, bookingDown };
}

async function runGroup(name, state, shouldStop) {
  const group = GROUPS[name];
  const counts = { listed: 0, done: 0, failed: 0, skipped: 0 };
  const query = group.query(clock.now());

  let items;
  try {
    items = await group.find(query, config.jobs.batchSize);
  } catch (err) {
    logger.error({ group: name, errorCode: err?.code }, 'Background payment query failed');
    return counts;
  }
  counts.listed = items.length;

  // A provider that is down stops the verify group; a Booking that is down stops the notify group (verifying,
  // and so recording real money, goes on). A failure of one payment stops nothing.
  const groupDown = () => (name === 'verify' ? state.providerDown : state.bookingDown);
  for (const item of items) {
    if (shouldStop() || groupDown()) break;
    let outcome;
    try {
      outcome = await handle(group, query, item);
    } catch (err) {
      // For example the database is down while claiming: the next payment may still work.
      logger.error({ group: name, paymentId: item.payment_id, errorCode: err?.code }, 'Background payment failed');
      outcome = { result: 'failed' };
    }
    counts[outcome.result] += 1;
    state.providerDown ||= Boolean(outcome.providerDown);
    state.bookingDown ||= Boolean(outcome.bookingDown);
  }
  return counts;
}

let active = false;

// One run: the verify group, then the notify group. Never two runs at once in this process (returns null).
async function runOnce({ shouldStop = () => false } = {}) {
  if (active) return null;
  active = true;
  try {
    const state = { providerDown: false, bookingDown: false };
    const summary = { verify: await runGroup('verify', state, shouldStop) };
    summary.notify = await runGroup('notify', state, shouldStop);
    summary.providerDown = state.providerDown;
    summary.bookingDown = state.bookingDown;
    if (summary.verify.listed + summary.notify.listed > 0) logger.info(summary, 'Background payment run');
    return summary;
  } finally {
    active = false;
  }
}

module.exports = { runOnce, backoffMs };
