'use strict';
// recordVerifiedPayment: recording a payment the provider confirmed. Every real payment is kept;
// an extra one for the same booking is flagged with needs_reconciliation.

jest.mock('../src/models/payment.model');
jest.mock('../src/clients/booking.client');
jest.mock('../src/config/db', () => ({ ping: jest.fn(), close: jest.fn(), pool: {} }));

const model = require('../src/models/payment.model');
const bookingClient = require('../src/clients/booking.client');
const logger = require('../src/utils/logger');
const { recordVerifiedPayment, createPayment } = require('../src/services/payment.service');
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

it('a payment confirmed while a new one is being created: the new one is refused (409)', async () => {
  table.add(payment(first, 'PAY-AAAAAAAA', { provider: 'MOCK', expiresAt: new Date(Date.now() - 1000) }));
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
