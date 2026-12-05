'use strict';

const requestCount = 20;

async function main() {
  const {
    GATEWAY_URL = 'http://127.0.0.1:8080',
    BOOKING_TOKEN: token,
    BOOKING_TRIP_ID: tripId,
    BOOKING_SEAT_NUMBER: rawSeat,
  } = process.env;
  const seatNumber = Number(rawSeat);
  if (!token || !tripId || !Number.isSafeInteger(seatNumber) || seatNumber < 1) {
    throw new Error('Set BOOKING_TOKEN, BOOKING_TRIP_ID and BOOKING_SEAT_NUMBER. GATEWAY_URL defaults to port 8080.');
  }

  const url = new URL('/api/bookings', GATEWAY_URL);
  const body = JSON.stringify({ tripId, seatNumbers: [seatNumber] });
  const results = await Promise.allSettled(
    Array.from({ length: requestCount }, async () => {
      const response = await fetch(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(20_000),
      });
      const data = await response.json().catch(() => null);
      return { status: response.status, code: data?.error?.code, bookingId: data?.data?.bookingId };
    }),
  );

  const counts = {};
  let bookingId;
  for (const result of results) {
    const response = result.value;
    const key = response ? [response.status, response.code].filter(Boolean).join(' ') : 'request failed';
    counts[key] = (counts[key] ?? 0) + 1;
    if (response?.status === 201) bookingId = response.bookingId;
  }
  console.log(JSON.stringify({ counts, bookingId }));
  if (counts['201'] !== 1 || counts['409 SEAT_CONFLICT'] !== requestCount - 1) {
    throw new Error('Expected exactly one 201, nineteen 409 SEAT_CONFLICT responses and zero 500 responses.');
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
