'use strict';
// Settings from environment variables (set in docker-compose.yml from the root .env).

const { required, optional, integer } = require('./env');

function boundedInteger(name, fallback, min, max) {
  const value = integer(name, fallback);
  if (value < min || value > max) throw new Error(`Environment variable ${name} must be from ${min} to ${max}`);
  return value;
}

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
  // The expiry sweep marks an unpaid booking EXPIRED this long after its hold ends, not at once, so a payment made
  // before the hold ended can still confirm it when Payment's result arrives late (Booking busy or briefly down).
  // Seats are not kept for it: once the hold has ended, another booking can take them at any time.
  expirySweepGraceSeconds: boundedInteger('EXPIRY_SWEEP_GRACE_SECONDS', 120, 0, 3600),
  maxSeatsPerBooking: integer('MAX_SEATS_PER_BOOKING', 5),
  cancelCutoffHours: integer('CANCEL_CUTOFF_HOURS', 2),
  currency: optional('CURRENCY', 'KHR'),
};
