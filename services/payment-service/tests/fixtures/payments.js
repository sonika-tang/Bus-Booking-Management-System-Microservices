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
      if (row?.status === 'PENDING') row.status = 'EXPIRED';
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
