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

async function readBookings(connection, filter, params) {
  const [rows] = await connection.execute(
    `SELECT b.*, s.seat_number FROM bookings b
     JOIN booking_seats s ON s.booking_id = b.booking_id
     WHERE ${filter}
     ORDER BY b.created_at DESC, b.booking_id, s.seat_number`,
    params,
  );
  const bookings = new Map();
  for (const row of rows) {
    if (!bookings.has(row.booking_id)) {
      bookings.set(row.booking_id, {
        bookingId: row.booking_id,
        bookingReference: row.booking_reference,
        userId: row.user_id,
        tripId: row.trip_id,
        tripSnapshot: {
          origin: row.origin,
          destination: row.destination,
          departureTime: row.departure_time,
          busName: row.bus_name,
        },
        seatNumbers: [],
        passengerName: row.passenger_name,
        passengerPhone: row.passenger_phone,
        totalAmount: row.total_amount,
        currency: row.currency,
        status: row.status,
        holdExpiresAt: row.hold_expires_at,
        createdAt: row.created_at,
        confirmedAt: row.confirmed_at,
        cancelledAt: row.cancelled_at,
      });
    }
    bookings.get(row.booking_id).seatNumbers.push(row.seat_number);
  }
  return [...bookings.values()];
}

function findByUser(userId) {
  return readBookings(pool, 'b.user_id = ?', [userId]);
}

function findByTrip(tripId) {
  return readBookings(pool, 'b.trip_id = ?', [tripId]);
}

async function findBooking(bookingId, userId, connection = pool) {
  const [booking] =
    userId === undefined
      ? await readBookings(connection, 'b.booking_id = ?', [bookingId])
      : await readBookings(connection, 'b.booking_id = ? AND b.user_id = ?', [bookingId, userId]);
  return booking;
}

async function lockOwnedBooking(connection, bookingId, userId) {
  const [[booking]] = await connection.execute(
    `SELECT status, hold_expires_at, departure_time FROM bookings
     WHERE booking_id = ? AND user_id = ? FOR UPDATE`,
    [bookingId, userId],
  );
  return booking;
}

async function setCancelled(connection, bookingId, cancelledAt) {
  await connection.execute("UPDATE bookings SET status = 'CANCELLED', cancelled_at = ? WHERE booking_id = ?", [
    cancelledAt,
    bookingId,
  ]);
}

async function lockBookingForPayment(connection, bookingId) {
  const [[booking]] = await connection.execute(
    `SELECT status, hold_expires_at, created_at, total_amount, currency, payment_id,
       (SELECT COUNT(*) FROM booking_seats s WHERE s.booking_id = b.booking_id) AS seat_count
     FROM bookings b WHERE booking_id = ? FOR UPDATE`,
    [bookingId],
  );
  return booking;
}

async function confirmAllocations(connection, bookingId, heldAt) {
  const [result] = await connection.execute(
    'UPDATE seat_allocations SET hold_expires_at = NULL WHERE booking_id = ? AND hold_expires_at > ?',
    [bookingId, heldAt],
  );
  return result.affectedRows;
}

async function setConfirmed(connection, bookingId, { paymentId, paymentReference, paidAt }, confirmedAt) {
  await connection.execute(
    `UPDATE bookings SET status = 'CONFIRMED', confirmed_at = ?, payment_id = ?, payment_reference = ?, paid_at = ?
     WHERE booking_id = ?`,
    [confirmedAt, paymentId, paymentReference, paidAt, bookingId],
  );
}

async function findExpiredHoldIds(graceSeconds) {
  const [rows] = await pool.execute(
    `SELECT booking_id FROM bookings
     WHERE status = 'PENDING_PAYMENT' AND hold_expires_at <= UTC_TIMESTAMP(3) - INTERVAL ? SECOND`,
    [graceSeconds],
  );
  return rows.map((row) => row.booking_id);
}

async function setExpiredIfDue(connection, bookingId, graceSeconds) {
  const [result] = await connection.execute(
    `UPDATE bookings SET status = 'EXPIRED', expired_at = UTC_TIMESTAMP(3)
     WHERE booking_id = ? AND status = 'PENDING_PAYMENT' AND hold_expires_at <= UTC_TIMESTAMP(3) - INTERVAL ? SECOND`,
    [bookingId, graceSeconds],
  );
  return result.affectedRows === 1;
}

async function releaseAllocations(connection, bookingId) {
  await connection.execute('DELETE FROM seat_allocations WHERE booking_id = ?', [bookingId]);
}

module.exports = {
  transaction,
  currentTime,
  deleteExpiredAllocations,
  insertBooking,
  insertAllocation,
  findUnavailableSeats,
  findByUser,
  findByTrip,
  findBooking,
  lockOwnedBooking,
  setCancelled,
  lockBookingForPayment,
  confirmAllocations,
  setConfirmed,
  findExpiredHoldIds,
  setExpiredIfDue,
  releaseAllocations,
};
