'use strict';
// Test-only environment, so src/config loads without a .env file. Never real secrets.

Object.assign(process.env, {
  LOG_LEVEL: 'silent',
  DB_HOST: 'localhost',
  DB_NAME: 'payment_db',
  DB_USER: 'test',
  DB_PASSWORD: 'test',
  JWT_SECRET: 'test-jwt-secret',
  INTERNAL_API_KEY: 'test-internal-key',
  BOOKING_SERVICE_URL: 'http://booking-service:3003',
});
