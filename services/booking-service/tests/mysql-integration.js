'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { IDS, JWT_SECRET, INTERNAL_KEY, auth, listen, trip, startDependencies } = require('./fixtures/dependencies');

const requestId = 'booking-integration-request';
const trips = new Map();
function addTrip() {
  const id = randomUUID();
  trips.set(id, trip(id));
  return id;
}

async function main() {
  const dependencies = await startDependencies({ trips });
  Object.assign(process.env, {
    DB_HOST: '127.0.0.1',
    DB_PORT: process.env.BOOKING_INTEGRATION_DB_PORT || '33309',
    DB_NAME: 'booking_integration',
    DB_USER: 'booking_test',
    DB_PASSWORD: 'booking-test-only',
    JWT_SECRET,
    INTERNAL_API_KEY: INTERNAL_KEY,
    IDENTITY_SERVICE_URL: dependencies.url,
    SCHEDULE_SERVICE_URL: dependencies.url,
    LOG_LEVEL: 'silent',
    SEAT_HOLD_MINUTES: '5',
    EXPIRY_SWEEP_GRACE_SECONDS: '0', // the sweep checks below expect a due booking to expire at once
    MAX_SEATS_PER_BOOKING: '5',
    CANCEL_CUTOFF_HOURS: '2',
    CURRENCY: 'KHR',
  });

  const db = require('../src/config/db');
  const { expireUnpaidBookings } = require('../src/services/booking.service');
  const server = createServer(require('../src/app'));
  try {
    const gatewayUrl = process.env.BOOKING_INTEGRATION_GATEWAY_URL;
    const serviceUrl = await listen(server, gatewayUrl ? 3003 : 0);
    const url = gatewayUrl || serviceUrl;
    const query = async (sql, args) => (await db.pool.execute(sql, args))[0];
    const bookingsPath = '/api/bookings';
    const bookingPath = (id) => bookingsPath + '/' + id;
    const passengerA = auth(IDS.passengerA);
    const passengerB = auth(IDS.passengerB);
    const admin = auth(IDS.admin, 'ADMIN');

    async function send(path, { method = 'GET', token, body, key, base = url } = {}) {
      const headers = { 'X-Request-Id': requestId };
      if (token) headers.Authorization = 'Bearer ' + token;
      if (key) headers['X-Internal-Key'] = key;
      if (body) headers['Content-Type'] = 'application/json';
      const response = await fetch(base + path, {
        method,
        headers,
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      assert.equal(response.headers.get('x-request-id'), requestId);
      return { status: response.status, body: await response.json() };
    }

    function create(tripId, seatNumbers, userId = IDS.passengerA) {
      return send(bookingsPath, {
        method: 'POST',
        token: auth(userId),
        body: { tripId, seatNumbers, totalAmount: 1 },
      });
    }

    async function createOk(tripId, seats, userId) {
      const response = await create(tripId, seats, userId);
      assert.equal(response.status, 201, JSON.stringify(response.body));
      return response.body.data;
    }

    async function availability(tripId) {
      const response = await send(bookingsPath + '/trips/' + tripId + '/availability');
      assert.equal(response.status, 200);
      return response.body.data;
    }

    async function detail(id, token) {
      const response = await send(bookingPath(id), { token });
      assert.equal(response.status, 200);
      return response.body.data;
    }

    function cancel(id, token = passengerA) {
      return send(bookingPath(id) + '/cancel', { method: 'PATCH', token });
    }

    // Internal calls go straight to Booking: the gateway never routes them.
    const internalPath = (id) => '/internal/bookings/' + id;
    const internal = (path, options) => send(path, { key: INTERNAL_KEY, base: serviceUrl, ...options });

    function pay(booking, changes) {
      return internal(internalPath(booking.bookingId) + '/payment-result', {
        method: 'POST',
        body: {
          paymentId: randomUUID(),
          paymentReference: 'PAY-K7Q2M9XD',
          status: 'PAID',
          amount: booking.totalAmount,
          currency: booking.currency,
          paidAt: new Date().toISOString(),
          transactionHash: 'integration-test',
          ...changes,
        },
      });
    }

    const bookingRow = async (id) => (await query('SELECT * FROM bookings WHERE booking_id = ?', [id]))[0];
    const allocationRows = (id) =>
      query('SELECT seat_number, hold_expires_at FROM seat_allocations WHERE booking_id = ? ORDER BY seat_number', [
        id,
      ]);

    function checkError(response, status, code) {
      assert.equal(response.status, status);
      assert.equal(response.body.error.code, code);
    }

    async function checkRows(tripId, bookings, history, seats) {
      assert.equal((await query('SELECT booking_id FROM bookings WHERE trip_id = ?', [tripId])).length, bookings);
      const historyRows = await query(
        'SELECT s.seat_number FROM booking_seats s JOIN bookings b USING (booking_id) WHERE b.trip_id = ?',
        [tripId],
      );
      assert.equal(historyRows.length, history);
      const allocations = await query(
        'SELECT seat_number FROM seat_allocations WHERE trip_id = ? ORDER BY seat_number',
        [tripId],
      );
      assert.deepEqual(
        allocations.map((row) => row.seat_number),
        seats,
      );
    }

    const indexes = await query(
      `SELECT index_name, non_unique, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns
       FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'bookings'
       GROUP BY index_name, non_unique`,
    );
    const index = (name) => indexes.find((row) => (row.index_name ?? row.INDEX_NAME) === name);
    for (const [name, columns, unique] of [
      ['ix_bookings_user_created', 'user_id,created_at', false],
      ['ix_bookings_trip', 'trip_id', false],
      ['ix_bookings_status_hold', 'status,hold_expires_at', false],
      ['uq_booking_payment', 'payment_id', true],
    ]) {
      const row = index(name);
      assert.ok(row, 'missing index ' + name);
      assert.equal(row.columns, columns);
      assert.equal(Number(row.non_unique ?? row.NON_UNIQUE), unique ? 0 : 1);
    }
    const columns = await query(
      `SELECT column_name AS name, column_type AS type, is_nullable AS nullable FROM information_schema.columns
       WHERE table_schema = DATABASE() AND table_name = 'bookings'
       AND column_name IN ('payment_id', 'payment_reference', 'paid_at', 'expired_at') ORDER BY column_name`,
    );
    assert.deepEqual(
      columns.map(({ name, type, nullable }) => [name, type, nullable]),
      [
        ['expired_at', 'datetime(3)', 'YES'],
        ['paid_at', 'datetime(3)', 'YES'],
        ['payment_id', 'char(36)', 'YES'],
        ['payment_reference', 'varchar(16)', 'YES'],
      ],
    );
    const paymentId = randomUUID();
    const paidPair = [];
    for (let i = 0; i < 2; i += 1) {
      const seedTrip = addTrip();
      paidPair.push(await createOk(seedTrip, [1]));
    }
    await query('UPDATE bookings SET payment_id = ? WHERE booking_id = ?', [paymentId, paidPair[0].bookingId]);
    await assert.rejects(
      query('UPDATE bookings SET payment_id = ? WHERE booking_id = ?', [paymentId, paidPair[1].bookingId]),
      { code: 'ER_DUP_ENTRY' },
    );
    process.stdout.write('PASS bookings indexes, payment columns and one booking per payment ID\n');

    // MySQL UUID() is version 1: the format of Schedule's seeded trip IDs.
    const [{ v1TripId }] = await query('SELECT UUID() AS v1TripId');
    assert.equal(v1TripId[14], '1');
    trips.set(v1TripId, trip(v1TripId));
    assert.equal((await availability(v1TripId)).seatCapacity, 40);
    const v1Booking = await createOk(v1TripId, [5]);
    assert.equal(v1Booking.tripId, v1TripId);
    assert.deepEqual((await availability(v1TripId)).unavailableSeats, [5]);
    process.stdout.write('PASS version 1 trip IDs from MySQL UUID() are accepted\n');

    const raceTrip = addTrip();
    const responses = await Promise.all([create(raceTrip, [14]), create(raceTrip, [14], IDS.passengerB)]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
    const winner = responses.find((response) => response.status === 201).body.data;
    assert.equal(winner.status, 'PENDING_PAYMENT');
    assert.equal(winner.totalAmount, 50_000);
    assert.equal(Date.parse(winner.holdExpiresAt) - Date.parse(winner.createdAt), 300_000);
    assert.equal(responses.find((response) => response.status === 409).body.error.code, 'SEAT_CONFLICT');
    await checkRows(raceTrip, 1, 1, [14]);
    assert.deepEqual((await availability(raceTrip)).unavailableSeats, [14]);
    process.stdout.write('PASS same-seat race: one 201, one 409 and one saved allocation\n');

    const rollbackTrip = addTrip();
    await createOk(rollbackTrip, [14]);
    const conflict = await create(rollbackTrip, [14, 15], IDS.passengerB);
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error.code, 'SEAT_CONFLICT');
    assert.deepEqual(conflict.body.error.details.unavailableSeats, [14]);
    await checkRows(rollbackTrip, 1, 1, [14]);
    assert.ok((await availability(rollbackTrip)).availableSeats.includes(15));
    const other = await createOk(rollbackTrip, [15], IDS.passengerB);
    await checkRows(rollbackTrip, 2, 2, [14, 15]);
    process.stdout.write('PASS multi-seat rollback: no failed booking, history row or allocation\n');

    const connection = await db.pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.execute('INSERT INTO booking_seats (booking_id, seat_number) VALUES (?, ?)', [
        other.bookingId,
        14,
      ]);
      await assert.rejects(
        connection.execute('INSERT INTO seat_allocations (trip_id, seat_number, booking_id) VALUES (?, ?, ?)', [
          rollbackTrip,
          14,
          other.bookingId,
        ]),
        { code: 'ER_DUP_ENTRY' },
      );
    } finally {
      await connection.rollback();
      connection.release();
    }
    process.stdout.write('PASS MySQL rejects a duplicate trip/seat allocation for a different booking\n');

    await query('UPDATE seat_allocations SET hold_expires_at = NULL WHERE booking_id = ?', [other.bookingId]);
    assert.deepEqual((await availability(rollbackTrip)).unavailableSeats, [14, 15]);

    const expiredTrip = addTrip();
    const old = await createOk(expiredTrip, [14, 15]);
    await query('UPDATE seat_allocations SET hold_expires_at = UTC_TIMESTAMP(3) WHERE booking_id = ?', [old.bookingId]);
    await query('UPDATE bookings SET hold_expires_at = UTC_TIMESTAMP(3) WHERE booking_id = ?', [old.bookingId]);
    assert.deepEqual((await availability(expiredTrip)).unavailableSeats, []);
    const reclaimed = await createOk(expiredTrip, [14, 15], IDS.passengerB);
    await checkRows(expiredTrip, 2, 4, [14, 15]);
    assert.deepEqual((await availability(expiredTrip)).unavailableSeats, [14, 15]);
    assert.ok(dependencies.calls.every((call) => call.requestId === requestId && call.key === INTERNAL_KEY));
    process.stdout.write('PASS expired-hold reclamation, confirmed-seat availability and dependency headers\n');

    const historyTrip = addTrip();
    const first = await createOk(historyTrip, [8, 7]);
    await query('UPDATE bookings SET created_at = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 SECOND) WHERE booking_id = ?', [
      first.bookingId,
    ]);
    const second = await createOk(historyTrip, [9]);
    const third = await createOk(historyTrip, [10], IDS.passengerB);
    const callsBeforeHistory = dependencies.calls.length;
    dependencies.failures.set('trips', 503);
    dependencies.failures.set('users', 503);

    const myHistory = await send(bookingsPath, { token: passengerA });
    assert.equal(myHistory.status, 200);
    assert.ok(myHistory.body.data.every(({ userId }) => userId === IDS.passengerA));
    assert.ok(myHistory.body.data.every((row, i, rows) => i === 0 || rows[i - 1].createdAt >= row.createdAt));
    assert.deepEqual(
      myHistory.body.data.filter(({ tripId }) => tripId === historyTrip).map(({ bookingId }) => bookingId),
      [second.bookingId, first.bookingId],
    );
    assert.deepEqual(await detail(second.bookingId, passengerA), second);
    assert.deepEqual(await detail(second.bookingId, admin), second);
    const hidden = await send(bookingPath(second.bookingId), { token: passengerB });
    const missing = await send(bookingPath(randomUUID()), { token: passengerB });
    checkError(hidden, 404, 'NOT_FOUND');
    assert.deepEqual(hidden, missing);
    checkError(await send(bookingsPath), 401, 'UNAUTHORIZED');
    checkError(await send(bookingsPath, { token: admin }), 403, 'FORBIDDEN');

    const tripPath = bookingsPath + '/trips/' + historyTrip;
    checkError(await send(tripPath, { token: passengerA }), 403, 'FORBIDDEN');
    checkError(await send(tripPath), 401, 'UNAUTHORIZED');
    const tripHistory = await send(tripPath, { token: admin });
    assert.equal(tripHistory.status, 200);
    assert.deepEqual(
      tripHistory.body.data.map(({ bookingId }) => bookingId).sort(),
      [first.bookingId, second.bookingId, third.bookingId].sort(),
    );
    assert.equal(dependencies.calls.length, callsBeforeHistory);
    dependencies.failures.clear();
    process.stdout.write('PASS owner-only newest-first history, owner/admin details and admin-only trip history\n');

    checkError(await cancel(first.bookingId, passengerB), 404, 'NOT_FOUND');
    checkError(await cancel(first.bookingId, admin), 404, 'NOT_FOUND');
    assert.equal((await detail(first.bookingId, passengerA)).status, 'PENDING_PAYMENT');
    const cancellations = await Promise.all([cancel(first.bookingId), cancel(first.bookingId)]);
    const cancelled = cancellations.find(({ status }) => status === 200).body.data;
    checkError(
      cancellations.find(({ status }) => status === 409),
      409,
      'BOOKING_NOT_CANCELLABLE',
    );
    assert.equal(cancelled.status, 'CANCELLED');
    assert.ok(cancelled.cancelledAt);
    assert.deepEqual(cancelled.seatNumbers, [7, 8]);
    assert.deepEqual(await detail(first.bookingId, passengerA), cancelled);
    assert.deepEqual((await availability(historyTrip)).unavailableSeats, [9, 10]);
    await createOk(historyTrip, [7, 8], IDS.passengerB);
    await checkRows(historyTrip, 4, 6, [7, 8, 9, 10]);

    // Seed the confirmed state directly: these checks are about cancellation. Payment results are checked below.
    await query("UPDATE bookings SET status = 'CONFIRMED', confirmed_at = UTC_TIMESTAMP(3) WHERE booking_id = ?", [
      second.bookingId,
    ]);
    await query('UPDATE seat_allocations SET hold_expires_at = NULL WHERE booking_id = ?', [second.bookingId]);
    const confirmed = await cancel(second.bookingId);
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.data.status, 'CANCELLED');
    assert.ok(confirmed.body.data.confirmedAt);
    assert.deepEqual((await availability(historyTrip)).unavailableSeats, [7, 8, 10]);
    await query(
      "UPDATE bookings SET status = 'CONFIRMED', departure_time = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 1 HOUR) WHERE booking_id = ?",
      [third.bookingId],
    );
    await query('UPDATE seat_allocations SET hold_expires_at = NULL WHERE booking_id = ?', [third.bookingId]);
    checkError(await cancel(third.bookingId, passengerB), 409, 'BOOKING_NOT_CANCELLABLE');
    process.stdout.write('PASS owner-only atomic cancellation, confirmed cutoff and seat reuse\n');

    const dueTrip = addTrip();
    const due = await createOk(dueTrip, [20]);
    for (const table of ['bookings', 'seat_allocations']) {
      await query(`UPDATE ${table} SET hold_expires_at = UTC_TIMESTAMP(3) WHERE booking_id = ?`, [due.bookingId]);
    }
    checkError(await cancel(due.bookingId), 409, 'BOOKING_NOT_CANCELLABLE');
    const expiredCount = async () => {
      const [{ count }] = await query("SELECT COUNT(*) AS count FROM bookings WHERE status = 'EXPIRED'");
      return count;
    };
    const expiredBeforeSweep = await expiredCount();
    await Promise.all([expireUnpaidBookings(), expireUnpaidBookings()]);
    const expiredDuringSweep = (await expiredCount()) - expiredBeforeSweep;
    for (const expired of [old, due]) {
      const snapshot = await detail(expired.bookingId, passengerA);
      assert.equal(snapshot.status, 'EXPIRED');
      assert.deepEqual(snapshot.seatNumbers, expired.seatNumbers);
      const [{ expired_at: expiredAt }] = await query('SELECT expired_at FROM bookings WHERE booking_id = ?', [
        expired.bookingId,
      ]);
      assert.ok(expiredAt instanceof Date, 'expired_at is set by the sweep');
    }
    const [{ expired_at: notExpired }] = await query('SELECT expired_at FROM bookings WHERE booking_id = ?', [
      reclaimed.bookingId,
    ]);
    assert.equal(notExpired, null);
    checkError(await cancel(due.bookingId), 409, 'BOOKING_NOT_CANCELLABLE');
    await checkRows(dueTrip, 1, 1, []);
    assert.ok((await availability(dueTrip)).availableSeats.includes(20));
    await createOk(dueTrip, [20], IDS.passengerB);
    const survivingAllocations = await query('SELECT booking_id FROM seat_allocations WHERE trip_id = ?', [
      expiredTrip,
    ]);
    assert.deepEqual(
      survivingAllocations.map(({ booking_id }) => booking_id),
      [reclaimed.bookingId, reclaimed.bookingId],
    );
    assert.deepEqual(await detail(reclaimed.bookingId, passengerB), reclaimed);
    process.stdout.write('PASS expiry preserves seat history and allocations reclaimed by newer bookings\n');

    const payTrip = addTrip();
    const payable = await createOk(payTrip, [1, 2]);
    const stored = await bookingRow(payable.bookingId);
    const forPayment = await internal(internalPath(payable.bookingId));
    assert.deepEqual(forPayment, {
      status: 200,
      body: {
        data: {
          bookingId: stored.booking_id,
          bookingReference: stored.booking_reference,
          userId: stored.user_id,
          status: stored.status,
          totalAmount: stored.total_amount,
          currency: stored.currency,
          holdExpiresAt: stored.hold_expires_at.toISOString(),
        },
      },
    });
    assert.equal(stored.total_amount, 100_000);
    for (const key of [undefined, 'wrong']) {
      checkError(await internal(internalPath(payable.bookingId), { key }), 403, 'FORBIDDEN');
      const denied = { method: 'POST', body: {}, key };
      checkError(await internal(internalPath(payable.bookingId) + '/payment-result', denied), 403, 'FORBIDDEN');
    }
    if (gatewayUrl) {
      const exposed = await send(internalPath(payable.bookingId), { key: INTERNAL_KEY });
      checkError(exposed, 404, 'NOT_FOUND');
    }
    process.stdout.write('PASS internal booking: data envelope, seven stored values and internal key\n');

    checkError(await pay(payable, { amount: 99_999 }), 409, 'BOOKING_NOT_PAYABLE');
    checkError(await pay(payable, { currency: 'USD' }), 409, 'BOOKING_NOT_PAYABLE');
    assert.deepEqual(await bookingRow(payable.bookingId), stored);
    const result = { paymentId: randomUUID(), paidAt: '2026-12-01T02:15:00.123Z' };
    const firstResults = await Promise.all(Array.from({ length: 5 }, () => pay(payable, result)));
    const success = { status: 200, body: { data: { bookingId: payable.bookingId, status: 'CONFIRMED' } } };
    for (const response of firstResults) assert.deepEqual(response, success);
    const paid = await bookingRow(payable.bookingId);
    assert.equal(paid.status, 'CONFIRMED');
    assert.equal(paid.payment_id, result.paymentId);
    assert.equal(paid.payment_reference, 'PAY-K7Q2M9XD');
    assert.equal(paid.paid_at.toISOString(), result.paidAt);
    assert.ok(paid.confirmed_at instanceof Date);
    const kept = [1, 2].map((seat) => ({ seat_number: seat, hold_expires_at: null }));
    assert.deepEqual(await allocationRows(payable.bookingId), kept);
    assert.deepEqual(await pay(payable, result), success);
    checkError(await pay(payable), 409, 'BOOKING_NOT_PAYABLE');
    const reused = await createOk(payTrip, [3]);
    checkError(await pay(reused, { paymentId: result.paymentId }), 409, 'BOOKING_NOT_PAYABLE');
    assert.equal((await bookingRow(reused.bookingId)).status, 'PENDING_PAYMENT');
    assert.ok((await allocationRows(reused.bookingId))[0].hold_expires_at, 'a refused payment rolls back the seats');
    assert.deepEqual(await bookingRow(payable.bookingId), paid);
    assert.deepEqual(await allocationRows(payable.bookingId), kept);
    process.stdout.write('PASS payment result: one confirmation, idempotent retries and refused mismatches\n');

    checkError(await pay(first), 409, 'BOOKING_NOT_PAYABLE'); // cancelled
    checkError(await pay(due), 409, 'BOOKING_NOT_PAYABLE'); // expired
    checkError(await pay({ ...due, bookingId: randomUUID() }), 404, 'NOT_FOUND');
    const partial = await createOk(payTrip, [4, 5]);
    await query('DELETE FROM seat_allocations WHERE booking_id = ? AND seat_number = 5', [partial.bookingId]);
    checkError(await pay(partial), 409, 'BOOKING_NOT_PAYABLE');
    assert.equal((await bookingRow(partial.bookingId)).status, 'PENDING_PAYMENT');
    assert.ok((await allocationRows(partial.bookingId))[0].hold_expires_at);

    // The booking still looks payable, but its expired allocation goes to another passenger at the same moment.
    const reclaimRace = await createOk(payTrip, [6]);
    await query('UPDATE seat_allocations SET hold_expires_at = UTC_TIMESTAMP(3) WHERE booking_id = ?', [
      reclaimRace.bookingId,
    ]);
    const [lateResult, newOwner] = await Promise.all([pay(reclaimRace), createOk(payTrip, [6], IDS.passengerB)]);
    checkError(lateResult, 409, 'BOOKING_NOT_PAYABLE');
    assert.equal((await allocationRows(newOwner.bookingId)).length, 1);

    let confirmations = 1;
    let raceCancellations = 0;
    for (let seat = 11; seat <= 30; seat += 1) {
      const raced = await createOk(payTrip, [seat]);
      const [payResult, cancelResult] = await Promise.all([pay(raced), cancel(raced.bookingId)]);
      // A confirmed booking may still be cancelled, so cancellation always succeeds here.
      assert.equal(cancelResult.status, 200);
      raceCancellations += 1;
      if (payResult.status === 200) confirmations += 1;
      else checkError(payResult, 409, 'BOOKING_NOT_PAYABLE');
      const row = await bookingRow(raced.bookingId);
      assert.equal(row.status, 'CANCELLED');
      assert.equal(row.payment_id !== null, payResult.status === 200);
      assert.deepEqual(await allocationRows(raced.bookingId), []);
    }

    // The hold runs out while payment results and the sweep arrive together.
    for (let round = 0; round < 10; round += 1) {
      const raced = await createOk(payTrip, [31]);
      for (const table of ['bookings', 'seat_allocations']) {
        await query(
          `UPDATE ${table} SET hold_expires_at = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 30000 MICROSECOND) WHERE booking_id = ?`,
          [raced.bookingId],
        );
      }
      await new Promise((resolve) => setTimeout(resolve, round * 5));
      const [payResult] = await Promise.all([pay(raced), expireUnpaidBookings()]);
      await new Promise((resolve) => setTimeout(resolve, 50));
      await expireUnpaidBookings();
      const { status } = await bookingRow(raced.bookingId);
      if (payResult.status === 200) {
        confirmations += 1;
        assert.equal(status, 'CONFIRMED');
        assert.deepEqual(await allocationRows(raced.bookingId), [{ seat_number: 31, hold_expires_at: null }]);
        assert.equal((await cancel(raced.bookingId)).status, 200);
        raceCancellations += 1;
      } else {
        checkError(payResult, 409, 'BOOKING_NOT_PAYABLE');
        assert.equal(status, 'EXPIRED');
        assert.deepEqual(await allocationRows(raced.bookingId), []);
      }
    }
    const expiredTotal = (await expiredCount()) - expiredBeforeSweep;
    process.stdout.write('PASS confirmation never keeps released seats when racing cancellation, expiry or creation\n');

    const scrape = await fetch(serviceUrl + '/metrics', { signal: AbortSignal.timeout(10_000) });
    assert.equal(scrape.status, 200);
    const metrics = await scrape.text();
    assert.match(metrics, /^bookings_created_total\{result="success",service="booking-service"\} [1-9]\d*$/m);
    assert.match(metrics, /^bookings_created_total\{result="seat_conflict",service="booking-service"\} 2$/m);
    assert.ok(expiredDuringSweep >= 2);
    for (const [to, count] of [
      ['CONFIRMED', confirmations],
      ['CANCELLED', 2 + raceCancellations],
      ['EXPIRED', expiredTotal],
    ]) {
      const line = '^booking_status_changes_total[{]to="' + to + '",service="booking-service"[}] ' + count + '$';
      assert.match(metrics, new RegExp(line, 'm'));
    }
    if (gatewayUrl) assert.equal((await fetch(gatewayUrl + '/metrics')).status, 404);
    process.stdout.write('PASS both Booking counters on internal /metrics\n');
  } finally {
    server.close();
    dependencies.server.close();
    await db.close();
  }
}

main().catch((error) => {
  process.stderr.write(error.stack + '\n');
  process.exitCode = 1;
});
