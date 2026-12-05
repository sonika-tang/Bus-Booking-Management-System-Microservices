'use strict';

const config = require('../config');
const bookings = require('../services/booking.service');
const AppError = require('../utils/AppError');

// Any UUID version (contract decision 1): Schedule's seed data uses MySQL UUID(), which creates version 1 IDs.
// Same pattern as Schedule's trip controller.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_MESSAGE = 'Must be a UUID.';
const validTripId = (value) => typeof value === 'string' && UUID.test(value);
const invalid = (details) => new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', details);

async function getAvailability(req, res) {
  const { tripId } = req.params;
  if (!validTripId(tripId)) throw invalid({ tripId: UUID_MESSAGE });
  res.json({ data: await bookings.getAvailability(tripId.toLowerCase(), req.id) });
}

async function createBooking(req, res) {
  const { tripId, seatNumbers } = req.body ?? {};
  const errors = {};
  if (!validTripId(tripId)) errors.tripId = UUID_MESSAGE;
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

module.exports = { getAvailability, createBooking };
