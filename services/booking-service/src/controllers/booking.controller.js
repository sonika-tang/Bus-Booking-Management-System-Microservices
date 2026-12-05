'use strict';

const config = require('../config');
const bookings = require('../services/booking.service');
const AppError = require('../utils/AppError');

// Any UUID version: Schedule seeds trips with MySQL UUID() (v1) and creates others with randomUUID() (v4).
// Same pattern as Schedule and Payment.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_MESSAGE = 'Must be a UUID.';
const validId = (value) => typeof value === 'string' && UUID.test(value);
const invalid = (details) => new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', details);

function pathId(req, name) {
  const value = req.params[name];
  if (!validId(value)) throw invalid({ [name]: UUID_MESSAGE });
  return value.toLowerCase();
}

async function getAvailability(req, res) {
  res.json({ data: await bookings.getAvailability(pathId(req, 'tripId'), req.id) });
}

async function createBooking(req, res) {
  const { tripId, seatNumbers } = req.body ?? {};
  const errors = {};
  if (!validId(tripId)) errors.tripId = UUID_MESSAGE;
  const max = config.maxSeatsPerBooking;
  if (
    !Array.isArray(seatNumbers) ||
    seatNumbers.length < 1 ||
    seatNumbers.length > max ||
    seatNumbers.some((seat) => !Number.isSafeInteger(seat) || seat < 1) ||
    new Set(seatNumbers).size !== seatNumbers.length
  ) {
    errors.seatNumbers = 'Use 1 to ' + max + ' unique positive seat numbers.';
  }
  if (Object.keys(errors).length) throw invalid(errors);

  const data = await bookings.createBooking({
    tripId: tripId.toLowerCase(),
    seatNumbers,
    userId: req.user.userId,
    requestId: req.id,
  });
  res.status(201).json({ data });
}

async function listMyBookings(req, res) {
  res.json({ data: await bookings.listMyBookings(req.user.userId) });
}

async function listTripBookings(req, res) {
  res.json({ data: await bookings.listTripBookings(pathId(req, 'tripId')) });
}

async function getBooking(req, res) {
  res.json({ data: await bookings.getBooking(pathId(req, 'bookingId'), req.user) });
}

async function cancelBooking(req, res) {
  res.json({ data: await bookings.cancelBooking(pathId(req, 'bookingId'), req.user.userId) });
}

module.exports = { getAvailability, createBooking, listMyBookings, listTripBookings, getBooking, cancelBooking };
