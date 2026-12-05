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
    MAX_SEATS_PER_BOOKING: '5',
    CURRENCY: 'KHR',
  });

  const db = require('../src/config/db');
  const server = createServer(require('../src/app'));
  try {
    const url = await listen(server);
    const query = async (sql, args) => (await db.pool.execute(sql, args))[0];
    async function create(tripId, seatNumbers, userId = IDS.passengerA) {
      const response = await fetch(url + '/api/bookings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + auth(userId),
          'X-Request-Id': requestId,
        },
        body: JSON.stringify({ tripId, seatNumbers, totalAmount: 1 }),
        signal: AbortSignal.timeout(10_000),
      });
      assert.equal(response.headers.get('x-request-id'), requestId);
      return { status: response.status, body: await response.json() };
    }

    async function createOk(tripId, seats, userId) {
      const response = await create(tripId, seats, userId);
      assert.equal(response.status, 201, JSON.stringify(response.body));
      return response.body.data;
    }

    async function availability(tripId) {
      const response = await fetch(url + '/api/bookings/trips/' + tripId + '/availability', {
        headers: { 'X-Request-Id': requestId },
        signal: AbortSignal.timeout(10_000),
      });
      assert.equal(response.status, 200);
      return (await response.json()).data;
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
    ]) {
      const row = index(name);
      assert.ok(row, 'missing index ' + name);
      assert.equal(row.columns, columns);
      assert.equal(Number(row.non_unique ?? row.NON_UNIQUE), unique ? 0 : 1);
    }
    process.stdout.write('PASS bookings indexes for history, trip lists and the expiry sweep\n');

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

    const expiredTrip = addTrip();
    const old = await createOk(expiredTrip, [14, 15]);
    await query('UPDATE seat_allocations SET hold_expires_at = UTC_TIMESTAMP(3) WHERE booking_id = ?', [old.bookingId]);
    await query('UPDATE bookings SET hold_expires_at = UTC_TIMESTAMP(3) WHERE booking_id = ?', [old.bookingId]);
    assert.deepEqual((await availability(expiredTrip)).unavailableSeats, []);
    const reclaimed = await createOk(expiredTrip, [14, 15], IDS.passengerB);
    await checkRows(expiredTrip, 2, 4, [14, 15]);
    await query('UPDATE seat_allocations SET hold_expires_at = NULL WHERE booking_id = ?', [reclaimed.bookingId]);
    assert.deepEqual((await availability(expiredTrip)).unavailableSeats, [14, 15]);
    assert.ok(dependencies.calls.every((call) => call.requestId === requestId && call.key === INTERNAL_KEY));
    process.stdout.write('PASS expired-hold reclamation, confirmed-seat availability and dependency headers\n');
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
