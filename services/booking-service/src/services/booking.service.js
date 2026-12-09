'use strict';

const { randomInt, randomUUID } = require('node:crypto');
const config = require('../config');
const identity = require('../clients/identity.client');
const schedule = require('../clients/schedule.client');
const { ROLES } = require('../middleware/auth');
const model = require('../models/booking.model');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const { bookingsCreated, bookingStatusChanges } = require('../utils/serviceMetrics');

const MAX_AMOUNT = 4_294_967_295;
const RESERVE_ATTEMPTS = 3;
const REFERENCE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const notBookable = () => new AppError(409, 'TRIP_NOT_BOOKABLE', 'Trip is not open for booking.');
const seatConflict = (unavailableSeats) =>
  new AppError(409, 'SEAT_CONFLICT', 'The seats could not be reserved.', { unavailableSeats });
const bookingNotFound = () => new AppError(404, 'NOT_FOUND', 'Booking not found.');

function dependencyData({ status, body }, target, resource, valid, requestId) {
  const missing = body?.error;
  const missingEndpoint = typeof missing?.message === 'string' && missing.message.startsWith('No route for ');
  if (status === 404 && missing?.code === 'NOT_FOUND' && !missingEndpoint) {
    throw new AppError(404, 'NOT_FOUND', resource + ' not found.');
  }
  if (status === 200 && body?.data && valid(body.data)) return body.data;

  logger.error({ requestId, target, status }, 'Unexpected internal response');
  throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', target + ' is not available.');
}

const textFits = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;

async function getTrip(tripId, requestId) {
  const valid = (trip) =>
    trip.tripId === tripId &&
    typeof trip.status === 'string' &&
    trip.status.length > 0 &&
    Number.isInteger(trip.bus?.seatCapacity) &&
    trip.bus.seatCapacity >= 1 &&
    trip.bus.seatCapacity <= 60 &&
    textFits(trip.bus.name, 255) &&
    textFits(trip.route?.origin, 255) &&
    textFits(trip.route?.destination, 255) &&
    typeof trip.departureTime === 'string' &&
    Number.isFinite(Date.parse(trip.departureTime)) &&
    Number.isInteger(trip.fare) &&
    trip.fare > 0 &&
    trip.fare <= MAX_AMOUNT &&
    trip.currency === config.currency;
  return dependencyData(await schedule.getTrip(tripId, requestId), 'schedule-service', 'Trip', valid, requestId);
}

async function getPassenger(userId, requestId) {
  const valid = (user) => user.userId === userId && textFits(user.fullName, 255) && textFits(user.phone, 32);
  return dependencyData(await identity.getUser(userId, requestId), 'identity-service', 'Passenger', valid, requestId);
}

function newReference() {
  return 'BK-' + Array.from({ length: 6 }, () => REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)]).join('');
}

async function getAvailability(tripId, requestId) {
  const trip = await getTrip(tripId, requestId);
  const seatCapacity = trip.bus.seatCapacity;
  const unavailable = new Set(await model.findUnavailableSeats(tripId));
  const seats = Array.from({ length: seatCapacity }, (_, index) => index + 1);
  return {
    tripId,
    seatCapacity,
    availableSeats: seats.filter((seat) => !unavailable.has(seat)),
    unavailableSeats: seats.filter((seat) => unavailable.has(seat)),
  };
}

class IdCollision extends Error {}

async function reserve(connection, draft) {
  await model.deleteExpiredAllocations(connection, draft.tripId, draft.seatNumbers);
  const createdAt = await model.currentTime(connection);
  if (draft.tripSnapshot.departureTime <= createdAt) throw notBookable();
  const booking = {
    ...draft,
    createdAt,
    holdExpiresAt: new Date(createdAt.getTime() + config.seatHoldMinutes * 60_000),
  };
  try {
    await model.insertBooking(connection, booking);
  } catch (error) {
    // Seats are unique within a request, so a duplicate here is the generated booking ID or reference.
    if (error.code === 'ER_DUP_ENTRY') throw new IdCollision();
    throw error;
  }

  const unavailableSeats = [];
  // A duplicate rolls back only its INSERT in MySQL. Check subsequent seats so the response can name every conflict.
  for (const seatNumber of booking.seatNumbers) {
    try {
      await model.insertAllocation(connection, booking, seatNumber);
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      unavailableSeats.push(seatNumber);
    }
  }
  if (unavailableSeats.length) throw seatConflict(unavailableSeats);
  return booking;
}

const newIds = () => ({ bookingId: randomUUID(), bookingReference: newReference() });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The database could not finish the transaction. Says nothing about whether the seats are free.
const bookingBusy = () => new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'Booking is temporarily busy. Please try again.');

async function reserveSeats(draft, requestId) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await model.transaction((connection) => reserve(connection, draft));
    } catch (error) {
      const last = attempt === RESERVE_ATTEMPTS;
      if (error instanceof IdCollision) {
        if (last) throw new Error('Could not generate a unique booking ID and reference', { cause: error });
        draft = { ...draft, ...newIds() };
      } else if (error.code === 'ER_LOCK_DEADLOCK') {
        // A deadlock does not mean the seats are taken, so it is never a SEAT_CONFLICT (and never a 500, issue #4).
        if (last) {
          logger.error({ requestId, errorCode: error.code, attempts: attempt }, 'Booking reservation deadlocked');
          throw bookingBusy();
        }
        await pause(randomInt(10, 50) * attempt);
      } else if (error.code === 'ER_LOCK_WAIT_TIMEOUT') {
        // Already waited innodb_lock_wait_timeout: retrying would only hold the request longer.
        logger.error({ requestId, errorCode: error.code }, 'Booking reservation lock wait timeout');
        throw bookingBusy();
      } else if (error.code === 'ER_DUP_ENTRY') {
        // Only the seat keys remain: booking_seats (unique seats per request) and seat_allocations.
        throw seatConflict([]);
      } else {
        throw error;
      }
    }
  }
}

async function createBooking({ tripId, seatNumbers, userId, requestId }) {
  try {
    const trip = await getTrip(tripId, requestId);
    const departureTime = new Date(trip.departureTime);
    if (trip.status !== 'SCHEDULED' || departureTime <= new Date()) throw notBookable();

    if (seatNumbers.some((seat) => seat > trip.bus.seatCapacity)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', {
        seatNumbers: 'Seats must be between 1 and ' + trip.bus.seatCapacity + '.',
      });
    }
    const totalAmount = trip.fare * seatNumbers.length;
    if (totalAmount > MAX_AMOUNT) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', {
        seatNumbers: 'The total for these seats is too large.',
      });
    }

    const passenger = await getPassenger(userId, requestId);
    const booking = await reserveSeats(
      {
        ...newIds(),
        tripId,
        tripSnapshot: {
          origin: trip.route.origin,
          destination: trip.route.destination,
          departureTime,
          busName: trip.bus.name,
        },
        seatNumbers: [...seatNumbers].sort((a, b) => a - b),
        userId,
        passengerName: passenger.fullName,
        passengerPhone: passenger.phone,
        totalAmount,
        currency: config.currency,
        status: 'PENDING_PAYMENT',
        confirmedAt: null,
        cancelledAt: null,
      },
      requestId,
    );
    bookingsCreated.inc({ result: 'success' });
    return booking;
  } catch (error) {
    const results = { SEAT_CONFLICT: 'seat_conflict', TRIP_NOT_BOOKABLE: 'trip_not_bookable' };
    bookingsCreated.inc({ result: results[error.code] ?? 'error' });
    throw error;
  }
}

function listMyBookings(userId) {
  return model.findByUser(userId);
}

function listTripBookings(tripId) {
  return model.findByTrip(tripId);
}

async function getBooking(bookingId, { userId, role }) {
  const booking = await model.findBooking(bookingId, role === ROLES.ADMIN ? undefined : userId);
  if (!booking) throw bookingNotFound();
  return booking;
}

// Only the fields Payment needs: the passenger's name and phone stay in Booking.
async function getInternalBooking(bookingId) {
  const booking = await model.findBooking(bookingId);
  if (!booking) throw bookingNotFound();
  const { bookingReference, userId, status, totalAmount, currency, holdExpiresAt } = booking;
  return { bookingId: booking.bookingId, bookingReference, userId, status, totalAmount, currency, holdExpiresAt };
}

async function cancelBooking(bookingId, userId) {
  const cancelled = await model.transaction(async (connection) => {
    const booking = await model.lockOwnedBooking(connection, bookingId, userId);
    if (!booking) throw bookingNotFound();

    const now = await model.currentTime(connection);
    const activeHold = booking.status === 'PENDING_PAYMENT' && booking.hold_expires_at > now;
    const beforeCutoff =
      booking.status === 'CONFIRMED' && booking.departure_time - now >= config.cancelCutoffHours * 3_600_000;
    if (!activeHold && !beforeCutoff) {
      throw new AppError(409, 'BOOKING_NOT_CANCELLABLE', 'This booking cannot be cancelled.');
    }

    await model.setCancelled(connection, bookingId, now);
    await model.releaseAllocations(connection, bookingId);
    return model.findBooking(bookingId, userId, connection);
  });
  bookingStatusChanges.inc({ to: 'CANCELLED' });
  return cancelled;
}

// The moment the hold is judged at: when the passenger paid, if that is earlier than now. Payment sends paidAt from
// its stored row (Bakong's transaction time, or the time Payment first saw the payment, never later than then), so
// a payment made before the hold ended still counts when the result arrives after it (a slow check, or a retry
// while Booking was busy or down). A paidAt in the future is treated as now: it never extends the hold.
const holdCheckedAt = (payment, now) => (payment.paidAt < now ? payment.paidAt : now);

function notPayableReason(booking, payment, now) {
  if (booking.status === 'CONFIRMED') return 'paid_by_another_payment';
  if (booking.status !== 'PENDING_PAYMENT') return 'status';
  // A KHQR is made only after its booking: an earlier payment time is not a payment for this booking's hold.
  if (payment.paidAt < booking.created_at) return 'paid_before_booking';
  if (booking.hold_expires_at <= holdCheckedAt(payment, now)) return 'hold_expired';
  if (booking.total_amount !== payment.amount) return 'amount';
  if (booking.currency !== payment.currency) return 'currency';
  return null;
}

async function confirmPayment(bookingId, payment, requestId) {
  const log = { requestId, bookingId, paymentId: payment.paymentId };
  const notPayable = (reason) => {
    logger.warn({ ...log, reason }, 'Payment result refused');
    return new AppError(409, 'BOOKING_NOT_PAYABLE', 'This booking cannot be paid.');
  };

  let changed;
  try {
    changed = await model.transaction(async (connection) => {
      // Cancellation and expiry take the same booking row lock first, so only one of the three can win.
      const booking = await model.lockBookingForPayment(connection, bookingId);
      if (!booking) throw bookingNotFound();
      if (booking.status === 'CONFIRMED' && booking.payment_id === payment.paymentId) return false;

      const now = await model.currentTime(connection);
      const reason = notPayableReason(booking, payment, now);
      if (reason) throw notPayable(reason);

      // Creation reclaims expired seats without locking this booking, so count the seats that are really kept: every
      // seat must still be held by this booking, with a hold that was running when the passenger paid. If another
      // booking has taken even one of them, nothing is confirmed (the transaction rolls back).
      const kept = await model.confirmAllocations(connection, bookingId, holdCheckedAt(payment, now));
      if (kept === 0 || kept !== booking.seat_count) throw notPayable('seats_released');
      if (booking.hold_expires_at <= now) logger.info(log, 'Payment made before the hold ended: confirmed late');
      await model.setConfirmed(connection, bookingId, payment, now);
      return true;
    });
  } catch (error) {
    // uq_booking_payment: this payment already confirmed a different booking.
    if (error.code === 'ER_DUP_ENTRY') throw notPayable('payment_used_by_another_booking');
    if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) {
      // Nothing was saved. 503 tells Payment to send the same result again.
      logger.error({ ...log, errorCode: error.code }, 'Booking confirmation could not get its locks');
      throw bookingBusy();
    }
    throw error;
  }
  if (changed) bookingStatusChanges.inc({ to: 'CONFIRMED' });
  return { bookingId, status: 'CONFIRMED' };
}

// Unpaid bookings become EXPIRED EXPIRY_SWEEP_GRACE_SECONDS after their hold ends (see config). Their seats are
// already free for others from the end of the hold: availability and creation ignore expired holds.
async function expireUnpaidBookings() {
  const grace = config.expirySweepGraceSeconds;
  for (const bookingId of await model.findExpiredHoldIds(grace)) {
    const expired = await model.transaction(async (connection) => {
      if (!(await model.setExpiredIfDue(connection, bookingId, grace))) return false;
      // Creation may have already reclaimed the seat for a different booking.
      await model.releaseAllocations(connection, bookingId);
      return true;
    });
    if (expired) bookingStatusChanges.inc({ to: 'EXPIRED' });
  }
}

module.exports = {
  getAvailability,
  createBooking,
  listMyBookings,
  listTripBookings,
  getBooking,
  getInternalBooking,
  cancelBooking,
  confirmPayment,
  expireUnpaidBookings,
};
