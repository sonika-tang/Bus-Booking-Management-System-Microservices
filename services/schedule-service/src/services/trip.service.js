'use strict';

const config = require('../config');
const AppError = require('../utils/AppError');
const tripModel = require('../models/trip.model');
const { phnomPenhDayRange, toIsoUtc } = require('../utils/time');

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

module.exports = { searchTrips, getTrip, toTrip };
