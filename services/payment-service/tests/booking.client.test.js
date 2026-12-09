'use strict';

jest.mock('../src/utils/httpClient');

const { getBooking, postPaymentResult, PAYMENT_RESULT } = require('../src/clients/booking.client');
const { callService } = require('../src/utils/httpClient');
const AppError = require('../src/utils/AppError');
const logger = require('../src/utils/logger');

beforeEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
});

describe('getBooking', () => {
  it('calls the internal endpoint with the request ID and unwraps data', async () => {
    callService.mockResolvedValue({ status: 200, body: { data: { bookingId: 'b1' } } });
    expect(await getBooking('b1', 'request-1')).toEqual({ bookingId: 'b1' });
    expect(callService).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/internal/bookings/b1', requestId: 'request-1' }),
    );
  });

  it('returns null for 404', async () => {
    callService.mockResolvedValue({ status: 404, body: { error: { code: 'NOT_FOUND' } } });
    expect(await getBooking('b1')).toBeNull();
  });

  it.each([
    [403, { error: { code: 'FORBIDDEN' } }],
    [200, null],
    [200, { bookingId: 'b1' }],
  ])('503 for an unexpected answer: %i %j', async (status, body) => {
    callService.mockResolvedValue({ status, body });
    await expect(getBooking('b1')).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
  });
});

describe('postPaymentResult', () => {
  const bookingId = 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f';
  const paymentId = '9a8b7c6d-5e4f-4a3b-8c1d-0e9f8a7b6c5d';
  const transactionHash = 'f0e1d2c3b4a5'.repeat(5);
  const md5 = 'a'.repeat(32);

  // A stored payments row, as models/payment.model.js returns it.
  const paidRow = (overrides = {}) => ({
    payment_id: paymentId,
    payment_reference: 'PAY-K7Q2M9XD',
    booking_id: bookingId,
    booking_reference: 'BK-7F3K9Q',
    user_id: '3f6c1a52-8d0e-4b7a-9c41-5e2f7d8a9b10',
    amount: 100_000,
    currency: 'KHR',
    status: 'PAID',
    provider: 'BAKONG',
    qr_string: 'khqr-string',
    md5,
    transaction_hash: transactionHash,
    needs_reconciliation: 0,
    booking_notified: 0,
    expires_at: new Date('2026-12-01T02:20:00.000Z'),
    paid_at: new Date('2026-12-01T02:18:00.123Z'),
    created_at: new Date('2026-12-01T02:15:00.000Z'),
    ...overrides,
  });

  const confirmed = { status: 200, body: { data: { bookingId, status: 'CONFIRMED' } } };
  const refused = (status, code) => ({ status, body: { error: { code, message: 'x', requestId: 'r' } } });
  const loggedText = (spies) => JSON.stringify(spies.map((spy) => spy.mock.calls));
  const spyLogs = () => ['info', 'warn', 'error'].map((level) => jest.spyOn(logger, level));

  describe('request (HTTP helper mocked)', () => {
    it('POSTs to the payment-result endpoint of the booking, with the request ID', async () => {
      callService.mockResolvedValue(confirmed);
      await postPaymentResult(paidRow(), 'request-1');
      expect(callService).toHaveBeenCalledTimes(1);
      expect(callService).toHaveBeenCalledWith(
        expect.objectContaining({
          service: 'booking-service',
          baseUrl: process.env.BOOKING_SERVICE_URL,
          method: 'POST',
          path: `/internal/bookings/${bookingId}/payment-result`,
          requestId: 'request-1',
        }),
      );
    });

    it('sends exactly the seven fields Booking requires, all taken from the stored row', async () => {
      callService.mockResolvedValue(confirmed);
      await postPaymentResult(paidRow(), 'request-1');
      const { body } = callService.mock.calls[0][0];
      expect(body).toEqual({
        paymentId,
        paymentReference: 'PAY-K7Q2M9XD',
        status: 'PAID',
        amount: 100_000,
        currency: 'KHR',
        paidAt: '2026-12-01T02:18:00.123Z',
        transactionHash,
      });
      // Booking's validation rules (booking-service/src/controllers/booking.controller.js).
      expect(body.paymentReference).toMatch(/^PAY-[2-9A-HJ-NP-Z]{8}$/);
      expect(body.paidAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/);
      expect(Number.isSafeInteger(body.amount)).toBe(true);
    });

    it('never sends the md5, the QR or the user ID', async () => {
      callService.mockResolvedValue(confirmed);
      await postPaymentResult(paidRow(), 'request-1');
      const sent = JSON.stringify(callService.mock.calls[0][0]);
      expect(sent).not.toContain(md5);
      expect(sent).not.toContain('khqr-string');
      expect(sent).not.toContain('3f6c1a52');
    });

    it.each([
      ['a PENDING payment', { status: 'PENDING' }],
      ['an EXPIRED payment', { status: 'EXPIRED' }],
      ['no transaction hash', { transaction_hash: null }],
      ['no paid time', { paid_at: null }],
    ])('refuses %s without calling Booking', async (_name, overrides) => {
      await expect(postPaymentResult(paidRow(overrides), 'request-1')).rejects.toThrow('stored PAID payment');
      expect(callService).not.toHaveBeenCalled();
    });

    it('the refusal error never contains the transaction hash', async () => {
      const error = await postPaymentResult(paidRow({ status: 'PENDING' })).catch((err) => err);
      expect(error.message).not.toContain(transactionHash);
    });
  });

  describe('response mapping (HTTP helper mocked)', () => {
    it('200 CONFIRMED -> CONFIRMED', async () => {
      callService.mockResolvedValue(confirmed);
      expect(await postPaymentResult(paidRow(), 'r')).toBe(PAYMENT_RESULT.CONFIRMED);
    });

    it('409 BOOKING_NOT_PAYABLE -> CONFLICT, logged as a warning with the booking and payment', async () => {
      const warn = jest.spyOn(logger, 'warn');
      callService.mockResolvedValue(refused(409, 'BOOKING_NOT_PAYABLE'));
      expect(await postPaymentResult(paidRow(), 'r')).toBe(PAYMENT_RESULT.CONFLICT);
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ requestId: 'r', bookingId, paymentId, status: 409, code: 'BOOKING_NOT_PAYABLE' }),
        'Booking refused the payment result',
      );
    });

    it('503 (thrown by the helper as DEPENDENCY_UNAVAILABLE) -> RETRY', async () => {
      callService.mockRejectedValue(new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'booking-service is not available.'));
      expect(await postPaymentResult(paidRow(), 'r')).toBe(PAYMENT_RESULT.RETRY);
    });

    it.each([
      [400, 'VALIDATION_ERROR'],
      [403, 'FORBIDDEN'],
      [404, 'NOT_FOUND'],
      [401, 'UNAUTHORIZED'],
    ])('%i %s -> ERROR, logged as an error', async (status, code) => {
      const error = jest.spyOn(logger, 'error');
      callService.mockResolvedValue(refused(status, code));
      expect(await postPaymentResult(paidRow(), 'r')).toBe(PAYMENT_RESULT.ERROR);
      expect(error).toHaveBeenCalledWith(expect.objectContaining({ status, code }), 'Unexpected internal response');
    });

    it.each([null, {}, { data: { status: 'PENDING_PAYMENT' } }])(
      '200 without a CONFIRMED body (%j) -> RETRY (resending is safe)',
      async (body) => {
        callService.mockResolvedValue({ status: 200, body });
        expect(await postPaymentResult(paidRow(), 'r')).toBe(PAYMENT_RESULT.RETRY);
      },
    );

    it('rethrows an unexpected error (a bug, not an unavailable Booking)', async () => {
      callService.mockRejectedValue(new TypeError('boom'));
      await expect(postPaymentResult(paidRow(), 'r')).rejects.toThrow('boom');
    });
  });

  // The real utils/httpClient.js over a stubbed fetch: checks what actually goes on the wire.
  describe('over the real HTTP helper (fetch stubbed, Booking never called)', () => {
    const json = (status, body) =>
      new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    let fetchMock;

    beforeEach(() => {
      callService.mockImplementation(jest.requireActual('../src/utils/httpClient').callService);
      fetchMock = jest.spyOn(globalThis, 'fetch');
    });

    it('POSTs JSON with the internal key and the request ID headers', async () => {
      fetchMock.mockResolvedValue(json(200, confirmed.body));
      expect(await postPaymentResult(paidRow(), 'request-abc-123')).toBe(PAYMENT_RESULT.CONFIRMED);

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(`${process.env.BOOKING_SERVICE_URL}/internal/bookings/${bookingId}/payment-result`);
      expect(init.method).toBe('POST');
      expect(init.headers).toMatchObject({
        'Content-Type': 'application/json',
        'X-Internal-Key': process.env.INTERNAL_API_KEY,
        'X-Request-Id': 'request-abc-123',
      });
      expect(Object.keys(JSON.parse(init.body)).sort()).toEqual(
        ['amount', 'currency', 'paidAt', 'paymentId', 'paymentReference', 'status', 'transactionHash'].sort(),
      );
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it.each([
      [503, 'DEPENDENCY_UNAVAILABLE'],
      [500, 'INTERNAL_ERROR'],
    ])('%i -> RETRY', async (status, code) => {
      fetchMock.mockResolvedValue(json(status, refused(status, code).body));
      expect(await postPaymentResult(paidRow(), 'r')).toBe(PAYMENT_RESULT.RETRY);
    });

    it('timeout -> RETRY', async () => {
      fetchMock.mockRejectedValue(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      expect(await postPaymentResult(paidRow(), 'r')).toBe(PAYMENT_RESULT.RETRY);
    });

    it('network error -> RETRY', async () => {
      fetchMock.mockRejectedValue(new TypeError('fetch failed'));
      expect(await postPaymentResult(paidRow(), 'r')).toBe(PAYMENT_RESULT.RETRY);
    });

    it.each([
      [409, PAYMENT_RESULT.CONFLICT],
      [400, PAYMENT_RESULT.ERROR],
      [403, PAYMENT_RESULT.ERROR],
      [404, PAYMENT_RESULT.ERROR],
    ])('%i -> %s', async (status, expected) => {
      fetchMock.mockResolvedValue(json(status, refused(status, 'X').body));
      expect(await postPaymentResult(paidRow(), 'r')).toBe(expected);
    });

    it.each([
      ['200', () => fetchMock.mockResolvedValue(json(200, confirmed.body))],
      ['409', () => fetchMock.mockResolvedValue(json(409, refused(409, 'BOOKING_NOT_PAYABLE').body))],
      ['403', () => fetchMock.mockResolvedValue(json(403, refused(403, 'FORBIDDEN').body))],
      ['503', () => fetchMock.mockResolvedValue(json(503, refused(503, 'DEPENDENCY_UNAVAILABLE').body))],
      ['a timeout', () => fetchMock.mockRejectedValue(new DOMException('timeout', 'TimeoutError'))],
    ])('logs no transaction hash, md5 or internal key on %s', async (_name, answer) => {
      const spies = spyLogs();
      answer();
      await postPaymentResult(paidRow(), 'r');
      const logged = loggedText(spies);
      expect(logged).not.toContain(transactionHash);
      expect(logged).not.toContain(md5);
      expect(logged).not.toContain(process.env.INTERNAL_API_KEY);
    });
  });
});
