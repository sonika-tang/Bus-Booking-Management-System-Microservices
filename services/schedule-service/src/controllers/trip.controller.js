'use strict';

const AppError = require('../utils/AppError');
const tripService = require('../services/trip.service');
const { isValidDate } = require('../utils/time');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEARCH_FIELDS = ['origin', 'destination', 'date'];

async function searchTrips(req, res) {
  const errors = {};
  const input = {};
  for (const field of SEARCH_FIELDS) {
    const value = req.query[field];
    if (typeof value !== 'string' || value.trim() === '') errors[field] = 'Required.';
    else input[field] = value.trim();
  }
  if (input.date && !isValidDate(input.date)) errors.date = 'Must be a date in YYYY-MM-DD format.';
  if (Object.keys(errors).length > 0) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', errors);

  res.json({ data: await tripService.searchTrips(input) });
}

// Used by both the public details route and GET /internal/trips/:tripId.
async function getTrip(req, res) {
  const { tripId } = req.params;
  if (!UUID_PATTERN.test(tripId)) throw new AppError(404, 'NOT_FOUND', 'Trip not found.');
  res.json({ data: await tripService.getTrip(tripId) });
}

module.exports = { searchTrips, getTrip };
