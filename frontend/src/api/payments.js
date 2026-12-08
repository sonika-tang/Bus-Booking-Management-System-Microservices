import { api } from './client.js';

// Payment service (docs/api-contract/04_Payment_Service.md).
const id = (value) => encodeURIComponent(value);

/**
 * POST /api/payments -> Payment. 201 for a new KHQR, 200 for the booking's existing unexpired
 * PENDING payment, so calling it again (refresh, "continue payment") is safe.
 */
export function createPayment(bookingId) {
  return api.post('/api/payments', { bookingId });
}

/** GET /api/payments/:paymentId -> Payment as stored (does not ask Bakong). */
export function getPayment(paymentId) {
  return api.get(`/api/payments/${id(paymentId)}`);
}

/** POST /api/payments/:paymentId/check -> Payment + bookingStatus. The server asks Bakong (or the mock). */
export function checkPayment(paymentId) {
  return api.post(`/api/payments/${id(paymentId)}/check`);
}

/** POST /api/payments/:paymentId/mock-pay. MOCK provider only: simulates the passenger paying. */
export function mockPay(paymentId) {
  return api.post(`/api/payments/${id(paymentId)}/mock-pay`);
}
