'use strict';
// Settings from environment variables (set in docker-compose.yml from the root .env).

const { required, optional, integer } = require('./env');

module.exports = {
  serviceName: 'payment-service',
  port: integer('PORT', 3004),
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

  // Payment only. Bakong values are secrets: never log them.
  bookingServiceUrl: required('BOOKING_SERVICE_URL'),
  currency: optional('CURRENCY', 'KHR'),
  paymentProvider: optional('PAYMENT_PROVIDER', 'mock'), // 'mock' | 'bakong'
  bakong: {
    apiUrl: optional('BAKONG_API_URL', ''),
    apiToken: optional('BAKONG_API_TOKEN', ''),
    accountId: optional('BAKONG_ACCOUNT_ID', ''),
  },
};
