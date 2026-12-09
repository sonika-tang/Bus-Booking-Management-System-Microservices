'use strict';
// LOCAL ONLY. Stands in for Booking's internal API, to try Payment without the other services:
//   GET  /internal/bookings/:bookingId                  any booking ID is a pending 100-riel booking, held for
//                                                       5 minutes from the first request for it
//   POST /internal/bookings/:bookingId/payment-result   200 CONFIRMED for the first payment of a booking, and
//                                                       again for the same one; 409 for another payment
//   node services/payment-service/tests/fixtures/booking.js     (needs INTERNAL_API_KEY)
// Nothing is checked beyond that (not the amount or the hold): the real Booking does.

const http = require('node:http');

const PORT = 33004;
const USER_ID = '3f6c1a52-8d0e-4b7a-9c41-5e2f7d8a9b10';
const holds = new Map();
const confirmedBy = new Map(); // bookingId -> paymentId

const server = http.createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const match = /^\/internal\/bookings\/([0-9a-f-]{36})(\/payment-result)?$/.exec(req.url);
  const isResult = Boolean(match?.[2]);
  if (!match || req.method !== (isResult ? 'POST' : 'GET')) {
    return send(404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
  }
  if (!process.env.INTERNAL_API_KEY || req.headers['x-internal-key'] !== process.env.INTERNAL_API_KEY) {
    return send(403, { error: { code: 'FORBIDDEN', message: 'Internal endpoint.' } });
  }

  const bookingId = match[1];
  if (isResult) {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      let paymentId;
      try {
        ({ paymentId } = JSON.parse(body));
      } catch {
        return send(400, { error: { code: 'VALIDATION_ERROR', message: 'Invalid JSON.' } });
      }
      if (!confirmedBy.has(bookingId)) confirmedBy.set(bookingId, paymentId);
      if (confirmedBy.get(bookingId) !== paymentId) {
        return send(409, { error: { code: 'BOOKING_NOT_PAYABLE', message: 'This booking cannot be paid.' } });
      }
      return send(200, { data: { bookingId, status: 'CONFIRMED' } });
    });
    return undefined;
  }

  if (!holds.has(bookingId)) holds.set(bookingId, new Date(Date.now() + 5 * 60_000).toISOString());
  return send(200, {
    data: {
      bookingId,
      bookingReference: 'BK-7F3K9Q',
      userId: USER_ID,
      status: 'PENDING_PAYMENT',
      totalAmount: 100,
      currency: 'KHR',
      holdExpiresAt: holds.get(bookingId),
    },
  });
});

server.listen(PORT, '127.0.0.1', () => {
  process.stdout.write(`Booking stand-in on http://127.0.0.1:${PORT}. Bookings belong to user ${USER_ID}\n`);
});
