'use strict';
// recordVerifiedPayment: recording a payment the provider confirmed. Every real payment is kept;
// an extra one for the same booking is flagged with needs_reconciliation.

jest.mock('../src/models/payment.model');
jest.mock('../src/clients/booking.client');
jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));

const model = require('../src/models/payment.model');
const bookingClient = require('../src/clients/booking.client');
const logger = require('../src/utils/logger');
const { createPayment } = require('../src/services/payment.service');
const { recordVerifiedPayment } = require('../src/services/verification.service');
const { createPaymentsTable } = require('./fixtures/payments');

const userId = '3f6c1a52-8d0e-4b7a-9c41-5e2f7d8a9b10';
const bookingId = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';
const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const paidAt = new Date('2026-12-01T02:18:00.000Z');

const table = createPaymentsTable(model);

function payment(paymentId, reference, overrides = {}) {
  return {
    paymentId,
    paymentReference: reference,
    bookingId,
    bookingReference: 'BK-7F3K9Q',
    userId,
    amount: 100_000,
    currency: 'KHR',
    provider: 'BAKONG',
    qrString: `khqr-${reference}`,
    md5: reference.padEnd(32, '0').slice(0, 32),
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    ...overrides,
  };
}

const record = (paymentId, transactionHash) =>
  recordVerifiedPayment({ paymentId, transactionHash, paidAt, requestId: 'record-test-id' });
const row = (paymentId) => table.rows.find((r) => r.payment_id === paymentId);

beforeEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
  table.install();
});

it('one successful payment: PAID with its transaction, no reconciliation', async () => {
  table.add(payment(first, 'PAY-AAAAAAAA'));
  const result = await record(first, 'tx-1');
  expect(result.outcome).toBe('RECORDED');
  expect(row(first)).toMatchObject({
    status: 'PAID',
    transaction_hash: 'tx-1',
    paid_at: paidAt,
    needs_reconciliation: 0,
  });
  expect(result.payment.status).toBe('PAID');
});

it('two distinct successful payments for one booking: both kept, the second flagged for reconciliation', async () => {
  // The old QR was paid at the last second (its payment had already expired), and the new one too.
  table.add(payment(first, 'PAY-AAAAAAAA'), 'EXPIRED');
  table.add(payment(second, 'PAY-BBBBBBBB'));
  const warn = jest.spyOn(logger, 'warn');

  expect((await record(first, 'tx-1')).outcome).toBe('RECORDED');
  expect((await record(second, 'tx-2')).outcome).toBe('RECORDED');

  expect(table.rows).toHaveLength(2);
  expect(row(first)).toMatchObject({ status: 'PAID', transaction_hash: 'tx-1', needs_reconciliation: 0 });
  expect(row(second)).toMatchObject({ status: 'PAID', transaction_hash: 'tx-2', needs_reconciliation: 1 });
  expect(warn).toHaveBeenCalledWith(
    expect.objectContaining({ paymentId: second, needsReconciliation: true }),
    'Payment recorded as paid',
  );
});

it('the same transaction processed again: ALREADY_RECORDED, nothing changes', async () => {
  table.add(payment(first, 'PAY-AAAAAAAA'));
  await record(first, 'tx-1');
  const before = { ...row(first) };

  const again = await record(first, 'tx-1');
  expect(again.outcome).toBe('ALREADY_RECORDED');
  expect(row(first)).toEqual(before);
  expect(table.rows).toHaveLength(1);
});

it('a transaction hash already recorded on another payment is not recorded twice', async () => {
  table.add(payment(first, 'PAY-AAAAAAAA'));
  table.add(payment(second, 'PAY-BBBBBBBB'), 'EXPIRED');
  await record(first, 'tx-1');

  const result = await record(second, 'tx-1');
  expect(result.outcome).toBe('DUPLICATE_TRANSACTION');
  expect(row(second)).toMatchObject({ status: 'EXPIRED', transaction_hash: null });
  expect(row(first)).toMatchObject({ status: 'PAID', transaction_hash: 'tx-1' });
});

it('concurrent: two payments of one booking confirmed at once give exactly one flagged payment', async () => {
  table.add(payment(first, 'PAY-AAAAAAAA'), 'EXPIRED');
  table.add(payment(second, 'PAY-BBBBBBBB'));

  const results = await Promise.all([record(first, 'tx-1'), record(second, 'tx-2')]);
  expect(results.map((r) => r.outcome)).toEqual(['RECORDED', 'RECORDED']);
  expect(table.rows.map((r) => r.status)).toEqual(['PAID', 'PAID']);
  expect(table.rows.filter((r) => r.needs_reconciliation === 1)).toHaveLength(1);
});

it('concurrent: the same confirmation processed 5 times at once is recorded once', async () => {
  table.add(payment(first, 'PAY-AAAAAAAA'));
  const results = await Promise.all(Array.from({ length: 5 }, () => record(first, 'tx-1')));
  expect(results.map((r) => r.outcome).sort()).toEqual([
    'ALREADY_RECORDED',
    'ALREADY_RECORDED',
    'ALREADY_RECORDED',
    'ALREADY_RECORDED',
    'RECORDED',
  ]);
  expect(row(first)).toMatchObject({ status: 'PAID', needs_reconciliation: 0 });
});

it('never overwrites a PAID payment and never loses one', async () => {
  table.add(payment(first, 'PAY-AAAAAAAA'), 'PAID', { transaction_hash: 'tx-1', paid_at: paidAt });
  table.add(payment(second, 'PAY-BBBBBBBB'));
  await record(second, 'tx-2');
  await record(first, 'tx-other');
  expect(row(first)).toMatchObject({ status: 'PAID', transaction_hash: 'tx-1', needs_reconciliation: 0 });
  expect(row(second)).toMatchObject({ status: 'PAID', transaction_hash: 'tx-2', needs_reconciliation: 1 });
});

it('NOT_FOUND for an unknown payment, NOT_PAYABLE for a FAILED one', async () => {
  expect((await record(first, 'tx-1')).outcome).toBe('NOT_FOUND');
  table.add(payment(first, 'PAY-AAAAAAAA'), 'FAILED');
  expect((await record(first, 'tx-1')).outcome).toBe('NOT_PAYABLE');
  expect(row(first).status).toBe('FAILED');
});

describe('after Booking answers: markBookingNotified', () => {
  const notify = (paymentId, needsReconciliation) => model.markBookingNotified({ paymentId, needsReconciliation });
  const recorded = async () => {
    table.add(payment(first, 'PAY-AAAAAAAA'));
    await record(first, 'tx-1');
    return { ...row(first) };
  };
  const unchangedPaymentData = (before) => ({
    status: 'PAID',
    amount: before.amount,
    transaction_hash: 'tx-1',
    paid_at: paidAt,
  });

  it('Booking confirmed: the PAID payment is marked notified, nothing else changes', async () => {
    const before = await recorded();
    expect(await notify(first)).toBe(true);
    expect(row(first)).toMatchObject({ ...unchangedPaymentData(before), booking_notified: 1, needs_reconciliation: 0 });
  });

  it('Booking conflict: notified and flagged for reconciliation', async () => {
    const before = await recorded();
    expect(await notify(first, true)).toBe(true);
    expect(row(first)).toMatchObject({ ...unchangedPaymentData(before), booking_notified: 1, needs_reconciliation: 1 });
  });

  it('an existing reconciliation flag is kept when Booking later answers 200', async () => {
    table.add(payment(first, 'PAY-AAAAAAAA'), 'PAID', { transaction_hash: 'tx-0', paid_at: paidAt });
    table.add(payment(second, 'PAY-BBBBBBBB'));
    await record(second, 'tx-2'); // flagged: the booking already had a PAID payment
    expect(row(second).needs_reconciliation).toBe(1);

    expect(await notify(second, false)).toBe(true);
    expect(row(second)).toMatchObject({ booking_notified: 1, needs_reconciliation: 1 });
  });

  it('repeated and simultaneous notifications are safe: same result, same row', async () => {
    await recorded();
    await notify(first, true);
    const after = { ...row(first) };
    const results = await Promise.all([notify(first), notify(first, false), notify(first, true)]);
    expect(results).toEqual([true, true, true]);
    expect(row(first)).toEqual(after);
  });

  it('false for an unknown payment, and the table is unchanged', async () => {
    await recorded();
    const before = table.rows.map((r) => ({ ...r }));
    expect(await notify(second, true)).toBe(false);
    expect(table.rows).toEqual(before);
  });

  it.each(['PENDING', 'EXPIRED', 'FAILED'])('false for a %s payment: only a PAID one is notified', async (status) => {
    table.add(payment(first, 'PAY-AAAAAAAA'), status);
    expect(await notify(first, true)).toBe(false);
    expect(row(first)).toMatchObject({ status, booking_notified: 0, needs_reconciliation: 0 });
  });
});

describe('status changes under the booking lock: markFailed and expire', () => {
  const inLock = (work) => model.withBookingLock(bookingId, work);
  const fail = (paymentId) => inLock((tx) => tx.markFailed(paymentId));
  const expire = (paymentId) => inLock((tx) => tx.expire(paymentId));

  it('a PENDING payment becomes FAILED', async () => {
    table.add(payment(first, 'PAY-AAAAAAAA'));
    expect(await fail(first)).toBe(true);
    expect(row(first).status).toBe('FAILED');
  });

  it('a PAID payment never becomes FAILED', async () => {
    table.add(payment(first, 'PAY-AAAAAAAA'));
    await record(first, 'tx-1');
    expect(await fail(first)).toBe(false);
    expect(row(first)).toMatchObject({ status: 'PAID', transaction_hash: 'tx-1' });
  });

  it('an EXPIRED payment never becomes FAILED: it can still be paid late', async () => {
    table.add(payment(first, 'PAY-AAAAAAAA'), 'EXPIRED');
    expect(await fail(first)).toBe(false);
    expect(row(first).status).toBe('EXPIRED');
    expect((await record(first, 'tx-1')).outcome).toBe('RECORDED');
  });

  it('FAILED is final: failing again is false, and it is never recorded as PAID', async () => {
    table.add(payment(first, 'PAY-AAAAAAAA'));
    await fail(first);
    expect(await fail(first)).toBe(false);
    expect(await expire(first)).toBe(false);
    expect((await record(first, 'tx-1')).outcome).toBe('NOT_PAYABLE');
    expect(row(first).status).toBe('FAILED');
  });

  it('a PAID payment never becomes EXPIRED', async () => {
    table.add(payment(first, 'PAY-AAAAAAAA'));
    await record(first, 'tx-1');
    expect(await expire(first)).toBe(false);
    expect(row(first).status).toBe('PAID');
  });

  it('a PENDING payment expires once: the second time is false', async () => {
    table.add(payment(first, 'PAY-AAAAAAAA'));
    expect(await expire(first)).toBe(true);
    expect(await expire(first)).toBe(false);
    expect(row(first).status).toBe('EXPIRED');
  });

  it('false for an unknown payment', async () => {
    expect(await fail(first)).toBe(false);
    expect(await expire(first)).toBe(false);
    expect(table.rows).toHaveLength(0);
  });

  // Whichever takes the lock first wins; the other sees the result and changes nothing.
  it.each([
    ['confirmation started first', (a, b) => [a(), b()]],
    ['failure started first', (a, b) => [b(), a()].reverse()],
  ])('recorded and failed at the same time (%s): exactly one wins, consistently', async (_name, start) => {
    table.add(payment(first, 'PAY-AAAAAAAA'));
    const [recordedResult, failed] = await Promise.all(
      start(
        () => record(first, 'tx-1'),
        () => fail(first),
      ),
    );
    if (failed) {
      expect(recordedResult.outcome).toBe('NOT_PAYABLE');
      expect(row(first)).toMatchObject({ status: 'FAILED', transaction_hash: null });
    } else {
      expect(recordedResult.outcome).toBe('RECORDED');
      expect(row(first)).toMatchObject({ status: 'PAID', transaction_hash: 'tx-1' });
    }
  });

  it('failed first, then a confirmation: the confirmation is refused, nothing is recorded', async () => {
    table.add(payment(first, 'PAY-AAAAAAAA'));
    expect(await fail(first)).toBe(true);
    expect((await record(first, 'tx-1')).outcome).toBe('NOT_PAYABLE');
    expect(row(first)).toMatchObject({ status: 'FAILED', transaction_hash: null });
  });
});

it('a payment confirmed while a new one is being created: the new one is refused (409)', async () => {
  table.add(payment(first, 'PAY-AAAAAAAA', { provider: 'BAKONG', expiresAt: new Date(Date.now() - 1000) }));
  bookingClient.getBooking.mockResolvedValue({
    bookingId,
    bookingReference: 'BK-7F3K9Q',
    userId,
    status: 'PENDING_PAYMENT',
    totalAmount: 100_000,
    currency: 'KHR',
    holdExpiresAt: new Date(Date.now() + 60_000).toISOString(),
  });

  const [recorded, created] = await Promise.allSettled([
    record(first, 'tx-1'),
    createPayment({ bookingId, userId, requestId: 'r' }),
  ]);
  expect(recorded.value.outcome).toBe('RECORDED');
  expect(created.reason).toMatchObject({ status: 409, code: 'BOOKING_NOT_PAYABLE' });
  expect(table.rows).toHaveLength(1);
});
