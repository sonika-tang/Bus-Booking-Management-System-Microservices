'use strict';

const { pool } = require('../config/db');

async function transaction(work) {
  const connection = await pool.getConnection();
  try {
    // Keep the expired-hold cleanup from gap-locking seats with no current allocation.
    await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      connection.destroy();
    }
    throw error;
  } finally {
    connection.release();
  }
}

async function currentTime(connection) {
  const [[{ now }]] = await connection.execute('SELECT UTC_TIMESTAMP(3) AS now');
  return now;
}

async function deleteExpiredAllocations(connection, tripId, seatNumbers) {
  const placeholders = seatNumbers.map(() => '?').join(', ');
  await connection.execute(
    `DELETE FROM seat_allocations
     WHERE trip_id = ? AND seat_number IN (${placeholders}) AND hold_expires_at <= UTC_TIMESTAMP(3)`,
    [tripId, ...seatNumbers],
  );
}

async function insertBooking(connection, booking) {
  const {
    bookingId,
    bookingReference,
    userId,
    tripId,
    tripSnapshot,
    passengerName,
    passengerPhone,
    totalAmount,
    currency,
    status,
    holdExpiresAt,
    createdAt,
    seatNumbers,
  } = booking;
  await connection.execute(
    `INSERT INTO bookings (
      booking_id, booking_reference, user_id, trip_id, origin, destination, departure_time, bus_name,
      passenger_name, passenger_phone, total_amount, currency, status, hold_expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      bookingId,
      bookingReference,
      userId,
      tripId,
      tripSnapshot.origin,
      tripSnapshot.destination,
      tripSnapshot.departureTime,
      tripSnapshot.busName,
      passengerName,
      passengerPhone,
      totalAmount,
      currency,
      status,
      holdExpiresAt,
      createdAt,
    ],
  );
  for (const seatNumber of seatNumbers) {
    await connection.execute('INSERT INTO booking_seats (booking_id, seat_number) VALUES (?, ?)', [
      bookingId,
      seatNumber,
    ]);
  }
}

async function insertAllocation(connection, booking, seatNumber) {
  await connection.execute(
    'INSERT INTO seat_allocations (trip_id, seat_number, booking_id, hold_expires_at) VALUES (?, ?, ?, ?)',
    [booking.tripId, seatNumber, booking.bookingId, booking.holdExpiresAt],
  );
}

async function findUnavailableSeats(tripId) {
  const [rows] = await pool.execute(
    `SELECT seat_number FROM seat_allocations WHERE trip_id = ?
     AND (hold_expires_at IS NULL OR hold_expires_at > UTC_TIMESTAMP(3)) ORDER BY seat_number`,
    [tripId],
  );
  return rows.map((row) => row.seat_number);
}

module.exports = {
  transaction,
  currentTime,
  deleteExpiredAllocations,
  insertBooking,
  insertAllocation,
  findUnavailableSeats,
};
