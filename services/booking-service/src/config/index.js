'use strict';
// Settings from environment variables (set in docker-compose.yml from the root .env).

const { required, optional, integer } = require('./env');

module.exports = {
  serviceName: 'booking-service',
  port: integer('PORT', 3003),
  logLevel: optional('LOG_LEVEL', 'info'),
  db: {
    host: required('DB_HOST'),
    port: integer('DB_PORT', 3306),
    database: required('DB_NAME'),
    user: required('DB_USER'),
    password: required('DB_PASSWORD'),
  },
  jwtSecret: required('JWT_SECRET'),
  internalApiKey: required('INTERNAL_API_KEY'),

  // Booking only
  identityServiceUrl: required('IDENTITY_SERVICE_URL'),
  scheduleServiceUrl: required('SCHEDULE_SERVICE_URL'),
  seatHoldMinutes: integer('SEAT_HOLD_MINUTES', 5),
  maxSeatsPerBooking: integer('MAX_SEATS_PER_BOOKING', 5),
  cancelCutoffHours: integer('CANCEL_CUTOFF_HOURS', 2),
  currency: optional('CURRENCY', 'KHR'),
};
