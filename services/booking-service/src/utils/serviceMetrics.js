'use strict';

const { client, register } = require('./metrics');

const bookingsCreated = new client.Counter({
  name: 'bookings_created_total',
  help: 'Booking creation attempts that reached the service.',
  labelNames: ['result'],
  registers: [register],
});

for (const result of ['success', 'seat_conflict', 'trip_not_bookable', 'error']) bookingsCreated.inc({ result }, 0);

const bookingStatusChanges = new client.Counter({
  name: 'booking_status_changes_total',
  help: 'Committed booking status changes.',
  labelNames: ['to'],
  registers: [register],
});

for (const to of ['CONFIRMED', 'CANCELLED', 'EXPIRED']) bookingStatusChanges.inc({ to }, 0);

module.exports = { bookingsCreated, bookingStatusChanges };
