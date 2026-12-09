'use strict';

const duplicate = () => Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });

function createPaymentsTable(model) {
  let rows = [];
  const queues = new Map(); // bookingId -> promise of the transaction holding the lock
  const hooks = {}; // optional test hooks: onLock(bookingId), onInsert(payment), onExpire(paymentId)

  const copy = (row) => (row ? { ...row } : null);
  const find = (paymentId) => rows.find((row) => row.payment_id === paymentId);

  function add(payment, status = 'PENDING', extra = {}) {
    rows.push({
      payment_id: payment.paymentId,
      payment_reference: payment.paymentReference,
      booking_id: payment.bookingId,
      booking_reference: payment.bookingReference,
      user_id: payment.userId,
      amount: payment.amount,
      currency: payment.currency,
      status,
      provider: payment.provider,
      qr_string: payment.qrString,
      md5: payment.md5,
      transaction_hash: null,
      needs_reconciliation: 0,
      booking_notified: 0,
      expires_at: payment.expiresAt,
      paid_at: null,
      created_at: payment.createdAt,
      provider_checked_at: null,
      next_attempt_at: null,
      job_attempts: 0,
      ...extra,
    });
  }

  const tx = {
    findById: async (paymentId) => copy(find(paymentId)),
    insert: async (payment) => {
      await hooks.onInsert?.(payment);
      const pendingTaken = rows.some((row) => row.booking_id === payment.bookingId && row.status === 'PENDING');
      const referenceTaken = rows.some((row) => row.payment_reference === payment.paymentReference);
      if (pendingTaken || referenceTaken) throw duplicate();
      add(payment);
    },
    expire: async (paymentId) => {
      await hooks.onExpire?.(paymentId);
      const row = find(paymentId);
      if (row?.status !== 'PENDING') return false;
      row.status = 'EXPIRED';
      return true;
    },
    markFailed: async (paymentId) => {
      const row = find(paymentId);
      if (row?.status !== 'PENDING') return false;
      row.status = 'FAILED';
      return true;
    },
    // Like the SQL: PENDING -> FAILED, EXPIRED stays EXPIRED, both flagged; nothing else matches.
    markMismatch: async (paymentId) => {
      const row = find(paymentId);
      if (!row || !['PENDING', 'EXPIRED'].includes(row.status)) return false;
      if (row.status === 'PENDING') row.status = 'FAILED';
      row.needs_reconciliation = 1;
      return true;
    },
    markPaid: async ({ paymentId, transactionHash, paidAt, needsReconciliation }) => {
      if (rows.some((row) => row.transaction_hash === transactionHash)) throw duplicate();
      const row = find(paymentId);
      if (!row || !['PENDING', 'EXPIRED'].includes(row.status)) return false;
      Object.assign(row, {
        status: 'PAID',
        transaction_hash: transactionHash,
        paid_at: paidAt,
        needs_reconciliation: needsReconciliation ? 1 : 0,
      });
      return true;
    },
  };

  function install() {
    rows = [];
    queues.clear();
    for (const name of Object.keys(hooks)) delete hooks[name];

    model.findById.mockImplementation(async (paymentId) => copy(find(paymentId)));
    // Like the SQL: only a PAID row matches; flags are only ever set; true on a repeat (FOUND_ROWS).
    model.markBookingNotified.mockImplementation(async ({ paymentId, needsReconciliation = false }) => {
      const row = find(paymentId);
      if (row?.status !== 'PAID') return false;
      row.booking_notified = 1;
      if (needsReconciliation) row.needs_reconciliation = 1;
      return true;
    });

    // Provider checks and the job: the same conditions as the SQL in models/payment.model.js.
    const checkable = (row) => row && ['PENDING', 'EXPIRED'].includes(row.status);
    const due = (row, now) => row.next_attempt_at == null || row.next_attempt_at <= now;
    const toVerify = (row, q) =>
      checkable(row) &&
      row.provider === q.provider &&
      (row.status === 'PENDING' || row.expires_at > q.expiresAfter) &&
      !row.needs_reconciliation &&
      (row.provider_checked_at == null || row.provider_checked_at <= q.checkedBefore) &&
      due(row, q.now);
    const toNotify = (row, q) =>
      row?.status === 'PAID' && !row.booking_notified && !row.needs_reconciliation && due(row, q.now);
    const listed = (rows, key, limit) =>
      rows
        .sort((a, b) => a[key] - b[key])
        .slice(0, Number(limit))
        .map((row) => ({ payment_id: row.payment_id, job_attempts: row.job_attempts }));
    const claim = (condition) => async (q) => {
      const row = find(q.paymentId);
      if (!condition(row, q)) return false;
      row.next_attempt_at = q.leaseUntil;
      return true;
    };

    model.claimProviderCheck.mockImplementation(async ({ paymentId, now, checkedBefore }) => {
      const row = find(paymentId);
      if (!checkable(row) || (row.provider_checked_at != null && row.provider_checked_at > checkedBefore)) return false;
      row.provider_checked_at = now;
      return true;
    });
    model.findDueForVerification.mockImplementation(async (q) =>
      listed(
        rows.filter((row) => toVerify(row, q)),
        'expires_at',
        q.limit,
      ),
    );
    model.findDueForNotification.mockImplementation(async (q) =>
      listed(
        rows.filter((row) => toNotify(row, q)),
        'paid_at',
        q.limit,
      ),
    );
    model.claimForVerification.mockImplementation(claim(toVerify));
    model.claimForNotification.mockImplementation(claim(toNotify));
    model.finishJobAttempt.mockImplementation(async ({ paymentId, attempts, nextAttemptAt }) => {
      const row = find(paymentId);
      if (row) Object.assign(row, { job_attempts: attempts, next_attempt_at: nextAttemptAt });
    });
    model.withBookingLock.mockImplementation(async (bookingId, work) => {
      const previous = queues.get(bookingId) || Promise.resolve();
      let release;
      const done = new Promise((resolve) => (release = resolve));
      queues.set(
        bookingId,
        previous.then(() => done),
      );
      await previous;

      const snapshot = rows.map(copy);
      try {
        await hooks.onLock?.(bookingId);
        const locked = rows.filter((row) => row.booking_id === bookingId).map(copy);
        return await work({ rows: locked, ...tx });
      } catch (err) {
        rows = snapshot; // rollback
        throw err;
      } finally {
        release();
      }
    });
  }

  return {
    install,
    add,
    hooks,
    tx,
    get rows() {
      return rows;
    },
  };
}

module.exports = { createPaymentsTable, duplicate };
