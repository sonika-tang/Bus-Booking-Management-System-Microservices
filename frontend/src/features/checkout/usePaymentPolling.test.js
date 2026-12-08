import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { usePaymentPolling } from './usePaymentPolling.js';
import { ApiError } from '../../api/ApiError.js';

const NOW = Date.parse('2026-12-08T02:00:00.000Z');

function pendingPayment(overrides = {}) {
  return {
    paymentId: '9a8b7c6d-5e4f-4a3b-8c1d-0e9f8a7b6c5d',
    paymentReference: 'PAY-K7Q2M9XD',
    bookingId: 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f',
    bookingReference: 'BK-7F3K9Q',
    amount: 100000,
    currency: 'KHR',
    status: 'PENDING',
    provider: 'MOCK',
    qrString: 'MOCK-KHQR|PAY-K7Q2M9XD|100000|KHR',
    qrImage: 'data:image/png;base64,AAAA',
    expiresAt: new Date(NOW + 5 * 60 * 1000).toISOString(),
    paidAt: null,
    createdAt: new Date(NOW).toISOString(),
    ...overrides,
  };
}

const result = (payment, status, bookingStatus) => ({ ...payment, status, bookingStatus });

async function advance(ms) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

describe('usePaymentPolling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('checks every 5 seconds and stops once the booking is CONFIRMED', async () => {
    const payment = pendingPayment();
    const check = vi
      .fn()
      .mockResolvedValueOnce(result(payment, 'PENDING', 'PENDING_PAYMENT'))
      .mockResolvedValueOnce(result(payment, 'PAID', 'CONFIRMED'));
    const { result: hook } = renderHook(() => usePaymentPolling(payment, { check }));

    expect(hook.current.phase).toBe('waiting');
    await advance(4999);
    expect(check).not.toHaveBeenCalled();
    await advance(1);
    expect(check).toHaveBeenCalledTimes(1);
    expect(hook.current.phase).toBe('waiting');
    await advance(5000);
    expect(check).toHaveBeenCalledTimes(2);
    expect(hook.current).toMatchObject({ phase: 'confirmed', bookingStatus: 'CONFIRMED', isPolling: false });
    await advance(30_000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['EXPIRED', 'expired'],
    ['FAILED', 'failed'],
  ])('stops when the payment becomes %s', async (status, phase) => {
    const payment = pendingPayment();
    const check = vi.fn().mockResolvedValue(result(payment, status, 'PENDING_PAYMENT'));
    const { result: hook } = renderHook(() => usePaymentPolling(payment, { check }));
    await advance(5000);
    expect(hook.current.phase).toBe(phase);
    await advance(60_000);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('keeps checking through a temporary outage', async () => {
    const payment = pendingPayment();
    const outage = new ApiError({ status: 503, code: 'DEPENDENCY_UNAVAILABLE', message: 'down' });
    const check = vi
      .fn()
      .mockRejectedValueOnce(outage)
      .mockResolvedValueOnce(result(payment, 'PAID', 'CONFIRMED'));
    const { result: hook } = renderHook(() => usePaymentPolling(payment, { check }));
    await advance(5000);
    expect(hook.current).toMatchObject({ phase: 'waiting', transientError: outage });
    await advance(5000);
    expect(hook.current.phase).toBe('confirmed');
  });

  it('stops on an error that will not fix itself', async () => {
    const payment = pendingPayment();
    const notFound = new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Payment not found.' });
    const check = vi.fn().mockRejectedValue(notFound);
    const { result: hook } = renderHook(() => usePaymentPolling(payment, { check }));
    await advance(5000);
    expect(hook.current).toMatchObject({ phase: 'error', error: notFound });
    await advance(30_000);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it('stops by itself if the server never reports the expiry', async () => {
    const payment = pendingPayment({ expiresAt: new Date(NOW + 10_000).toISOString() });
    const check = vi.fn().mockResolvedValue(result(payment, 'PENDING', 'PENDING_PAYMENT'));
    const { result: hook } = renderHook(() => usePaymentPolling(payment, { check, expiryGraceMs: 15_000 }));
    await advance(30_000);
    expect(hook.current.phase).toBe('expired');
    const calls = check.mock.calls.length;
    await advance(30_000);
    expect(check).toHaveBeenCalledTimes(calls);
  });

  it('keeps checking a PAID payment until the booking is confirmed, then gives up politely', async () => {
    const payment = pendingPayment();
    const check = vi.fn().mockResolvedValue(result(payment, 'PAID', 'PENDING_PAYMENT'));
    const { result: hook } = renderHook(() => usePaymentPolling(payment, { check, confirmAttempts: 3 }));
    await advance(5000);
    expect(hook.current).toMatchObject({ phase: 'confirming', isPolling: true });
    await advance(10_000);
    expect(hook.current).toMatchObject({ phase: 'paidUnconfirmed', isPolling: false });
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('checks immediately on request (after a simulated payment)', async () => {
    const payment = pendingPayment();
    const check = vi.fn().mockResolvedValue(result(payment, 'PAID', 'CONFIRMED'));
    const { result: hook } = renderHook(() => usePaymentPolling(payment, { check }));
    await act(async () => hook.current.checkNow());
    expect(check).toHaveBeenCalledTimes(1);
    expect(hook.current.phase).toBe('confirmed');
  });

  it('stops checking when the page closes', async () => {
    const payment = pendingPayment();
    const check = vi.fn().mockResolvedValue(result(payment, 'PENDING', 'PENDING_PAYMENT'));
    const { unmount } = renderHook(() => usePaymentPolling(payment, { check }));
    await advance(5000);
    unmount();
    await advance(60_000);
    expect(check).toHaveBeenCalledTimes(1);
  });
});
