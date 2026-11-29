'use strict';

const { client, register } = require('./metrics');

const bookingsCreated = new client.Counter({
  name: 'bookings_created_total',
  help: 'Booking creation attempts that reached the service.',
  labelNames: ['result'],
  registers: [register],
});

for (const result of ['success', 'seat_conflict', 'trip_not_bookable', 'error']) bookingsCreated.inc({ result }, 0);

module.exports = { bookingsCreated };
