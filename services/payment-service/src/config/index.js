'use strict';
// Settings from environment variables (set in docker-compose.yml from the root .env).

const { required, optional, integer } = require('./env');

const PROVIDERS = ['mock', 'bakong'];
const paymentProvider = optional('PAYMENT_PROVIDER', 'mock');
if (!PROVIDERS.includes(paymentProvider)) {
  throw new Error(`Environment variable PAYMENT_PROVIDER must be one of: ${PROVIDERS.join(', ')}`);
}

// With the real provider, a missing Bakong setting stops the service at startup.
const bakongSetting = (name) => (paymentProvider === 'bakong' ? required(name) : optional(name, ''));

// KHQR limits. Checked at startup, so a wrong value doesn't fail on the first payment instead.
function limited(name, maxLength) {
  const value = bakongSetting(name);
  if (value.length > maxLength) throw new Error(`Environment variable ${name} must be at most ${maxLength} characters`);
  return value;
}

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
  paymentProvider, // 'mock' | 'bakong'
  bakong: {
    apiUrl: bakongSetting('BAKONG_API_URL'),
    apiToken: bakongSetting('BAKONG_API_TOKEN'),
    accountId: limited('BAKONG_ACCOUNT_ID', 32),
    merchantName: limited('BAKONG_MERCHANT_NAME', 25),
    merchantCity: limited('BAKONG_MERCHANT_CITY', 15),
  },
};
