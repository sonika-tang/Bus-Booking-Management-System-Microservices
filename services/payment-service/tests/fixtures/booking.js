'use strict';
// LOCAL ONLY. Stands in for Booking's GET /internal/bookings/:bookingId until issue #7 is merged.
//   node services/payment-service/tests/fixtures/booking.js     (needs INTERNAL_API_KEY)
// Any booking ID is a pending 100-riel booking, held for 5 minutes from the first request for it.

const http = require('node:http');

const PORT = 33004;
const USER_ID = '3f6c1a52-8d0e-4b7a-9c41-5e2f7d8a9b10';
const holds = new Map();

const server = http.createServer((req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const match = /^\/internal\/bookings\/([0-9a-f-]{36})$/.exec(req.url);
  if (req.method !== 'GET' || !match) return send(404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
  if (!process.env.INTERNAL_API_KEY || req.headers['x-internal-key'] !== process.env.INTERNAL_API_KEY) {
    return send(403, { error: { code: 'FORBIDDEN', message: 'Internal endpoint.' } });
  }

  const bookingId = match[1];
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
