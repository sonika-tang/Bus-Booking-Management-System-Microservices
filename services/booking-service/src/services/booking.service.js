'use strict';

const { randomInt, randomUUID } = require('node:crypto');
const config = require('../config');
const identity = require('../clients/identity.client');
const schedule = require('../clients/schedule.client');
const model = require('../models/booking.model');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const { bookingsCreated } = require('../utils/serviceMetrics');

const MAX_AMOUNT = 4_294_967_295;
const REFERENCE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const notBookable = () => new AppError(409, 'TRIP_NOT_BOOKABLE', 'Trip is not open for booking.');
const seatConflict = (unavailableSeats) =>
  new AppError(409, 'SEAT_CONFLICT', 'The seats could not be reserved.', { unavailableSeats });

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

async function reserve(connection, draft) {
  await model.deleteExpiredAllocations(connection, draft.tripId, draft.seatNumbers);
  const createdAt = await model.currentTime(connection);
  if (draft.tripSnapshot.departureTime <= createdAt) throw notBookable();
  const booking = {
    ...draft,
    createdAt,
    holdExpiresAt: new Date(createdAt.getTime() + config.seatHoldMinutes * 60_000),
  };
  await model.insertBooking(connection, booking);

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

async function reserveSeats(draft) {
  try {
    return await model.transaction((connection) => reserve(connection, draft));
  } catch (error) {
    if (!['ER_LOCK_DEADLOCK', 'ER_DUP_ENTRY'].includes(error.code)) throw error;
    throw seatConflict([]);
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
    const booking = await reserveSeats({
      bookingId: randomUUID(),
      bookingReference: newReference(),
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
    });
    bookingsCreated.inc({ result: 'success' });
    return booking;
  } catch (error) {
    const results = { SEAT_CONFLICT: 'seat_conflict', TRIP_NOT_BOOKABLE: 'trip_not_bookable' };
    bookingsCreated.inc({ result: results[error.code] ?? 'error' });
    throw error;
  }
}

module.exports = { getAvailability, createBooking };
