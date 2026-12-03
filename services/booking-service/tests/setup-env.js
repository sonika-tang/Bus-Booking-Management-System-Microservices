'use strict';
// Test-only environment, so src/config loads without a .env file. Never real secrets.

Object.assign(process.env, {
  LOG_LEVEL: 'silent',
  DB_HOST: 'localhost',
  DB_NAME: 'booking_db',
  DB_USER: 'test',
  DB_PASSWORD: 'test',
  JWT_SECRET: 'test-jwt-secret',
  INTERNAL_API_KEY: 'test-internal-key',
  IDENTITY_SERVICE_URL: 'http://identity-service:3001',
  SCHEDULE_SERVICE_URL: 'http://schedule-service:3002',
  CANCEL_CUTOFF_HOURS: '2',
});
