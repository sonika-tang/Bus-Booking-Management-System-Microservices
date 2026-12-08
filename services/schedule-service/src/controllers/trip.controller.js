'use strict';

const AppError = require('../utils/AppError');
const tripService = require('../services/trip.service');
const { isValidDate, parseIsoDateTime } = require('../utils/time');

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

const MAX_FARE = 4294967295; //int unsigned

async function createTrip(req, res) {
  const body = req.body ?? {};
  const errors = {};

  if (typeof body.busId !== 'string' || !UUID_PATTERN.test(body.busId)) errors.busId = 'Must be a valid ID.';
  if (typeof body.routeId !== 'string' || !UUID_PATTERN.test(body.routeId)) errors.routeId = 'Must be a valid ID.';

  const departureTime = parseIsoDateTime(body.departureTime);
  if (!departureTime) errors.departureTime = 'Required, ISO 8601 with a timezone, e.g. 2026-12-05T01:00:00Z.';
  else if (departureTime <= new Date()) errors.departureTime = 'Must be in the future.';

  let arrivalTime = null;
  if (body.arrivalTime !== undefined && body.arrivalTime !== null) {
    arrivalTime = parseIsoDateTime(body.arrivalTime);
    if (!arrivalTime) errors.arrivalTime = 'Must be ISO 8601 with a timezone.';
    else if (departureTime && arrivalTime <= departureTime) errors.arrivalTime = 'Must be after departureTime.';
  }

  if (!Number.isInteger(body.fare) || body.fare <= 0 || body.fare > MAX_FARE) {
    errors.fare = 'Must be a whole number of riel greater than 0.';
  }
  if (Object.keys(errors).length > 0) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', errors);

  const trip = await tripService.createTrip({
    busId: body.busId,
    routeId: body.routeId,
    departureTime,
    arrivalTime,
    fare: body.fare,
  });
  res.status(201).json({ data: trip });
}

async function listTripsByDate(req, res) {
  const { date } = req.query;
  if (typeof date !== 'string' || !isValidDate(date)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', { date: 'Required, YYYY-MM-DD.' });
  }
  res.json({ data: await tripService.listTripsByDate(date) });
}

async function changeTripStatus(req, res) {
  const { tripId } = req.params;
  if (!UUID_PATTERN.test(tripId)) throw new AppError(404, 'NOT_FOUND', 'Trip not found.');

  const { status } = req.body ?? {};
  if (typeof status !== 'string' || status.trim() === '') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', { status: 'Required.' });
  }
  res.json({ data: await tripService.changeTripStatus(tripId, status.trim()) });
}

module.exports = { searchTrips, getTrip, createTrip, listTripsByDate, changeTripStatus };
