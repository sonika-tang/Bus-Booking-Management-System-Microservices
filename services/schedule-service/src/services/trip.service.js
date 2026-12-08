'use strict';

const config = require('../config');
const AppError = require('../utils/AppError');
const tripModel = require('../models/trip.model');
const { phnomPenhDayRange, toIsoUtc } = require('../utils/time');
const { randomUUID } = require('node:crypto');
const busModel = require('../models/bus.model');
const busRouteModel = require('../models/busRoute.model');

// Row -> Trip object (cross-service contract: Booking reads status, departureTime, fare, bus.seatCapacity).
function toTrip(row) {
  return {
    tripId: row.trip_id,
    status: row.status,
    route: { routeId: row.route_id, origin: row.origin, destination: row.destination },
    bus: { busId: row.bus_id, name: row.bus_name, plateNumber: row.plate_number, seatCapacity: row.seat_capacity },
    departureTime: toIsoUtc(row.departure_time),
    arrivalTime: row.arrival_time ? toIsoUtc(row.arrival_time) : null,
    fare: row.fare,
    currency: config.currency,
  };
}

async function searchTrips({ origin, destination, date }, now = new Date()) {
  const { from, to } = phnomPenhDayRange(date);
  const rows = await tripModel.searchScheduled({ origin, destination, from, to, now });
  return rows.map(toTrip);
}

async function getTrip(tripId) {
  const row = await tripModel.findById(tripId);
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Trip not found.');
  return toTrip(row);
}

async function createTrip({ busId, routeId, departureTime, arrivalTime, fare }) {
  const [bus, route] = await Promise.all([busModel.findById(busId), busRouteModel.findById(routeId)]);
  const errors = {};
  if (!bus) errors.busId = 'Bus not found.';
  if (!route) errors.routeId = 'Route not found.';
  if (Object.keys(errors).length > 0) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', errors);

  const tripId = randomUUID();
  try {
    await tripModel.insert({ tripId, busId, routeId, departureTime, arrivalTime, fare });
  } catch (err) {
    // Database rule: arrival_time > departure_time (fare > 0 is already checked by the controller).
    if (err.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', { arrivalTime: 'Must be after departureTime.' });
    }
    throw err;
  }
  return getTrip(tripId);
}

async function listTripsByDate(date) {
  const rows = await tripModel.findByDepartureRange(phnomPenhDayRange(date));
  return rows.map(toTrip);
}

// Contract: the only allowed change is SCHEDULED to CANCELLED. Anything else is 409.
async function changeTripStatus(tripId, status) {
  if (status === 'CANCELLED' && (await tripModel.cancelScheduled(tripId))) return getTrip(tripId);

  const row = await tripModel.findById(tripId);
  if (!row) throw new AppError(404, 'NOT_FOUND', 'Trip not found.');
  throw new AppError(409, 'INVALID_STATUS_CHANGE', `A ${row.status} trip cannot be changed to ${status}.`);
}

module.exports = { searchTrips, getTrip, toTrip, createTrip, listTripsByDate, changeTripStatus };
