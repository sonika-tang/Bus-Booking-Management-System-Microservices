'use strict';
// Settings from environment variables (set in docker-compose.yml from the root .env).

const { required, optional, integer } = require('./env');

const PROVIDERS = ['mock', 'bakong'];
const paymentProvider = optional('PAYMENT_PROVIDER', 'mock');
if (!PROVIDERS.includes(paymentProvider)) {
  throw new Error(`Environment variable PAYMENT_PROVIDER must be one of: ${PROVIDERS.join(', ')}`);
}

// Bakong settings are read and checked only with the real provider: mock mode needs none of them.
// With PAYMENT_PROVIDER=bakong, a missing or wrong value stops the service at startup instead of
// failing on the first payment. Error messages name the variable, never its value.
const isBakong = paymentProvider === 'bakong';

function bakongSetting(name, { valid = () => true, rule } = {}) {
  if (!isBakong) return optional(name, '');
  const value = required(name);
  if (!valid(value)) throw new Error(`Environment variable ${name} must be ${rule}`);
  return value;
}

const maxLength = (max) => ({ valid: (value) => value.length <= max, rule: `at most ${max} characters` });

const ACCOUNT_ID = /^[^\s@]+@[^\s@]+$/;
const accountId = {
  valid: (value) => ACCOUNT_ID.test(value) && value.length <= 32,
  rule: 'a Bakong account ID like name@bank, at most 32 characters',
};

const httpUrl = {
  valid: (value) => URL.canParse(value) && ['https:', 'http:'].includes(new URL(value).protocol),
  rule: 'an http(s) URL',
};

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

  // Payment only. BAKONG_API_TOKEN is a secret: never log it. The account ID is public (it is inside every QR).
  bookingServiceUrl: required('BOOKING_SERVICE_URL'),
  currency: optional('CURRENCY', 'KHR'),
  paymentProvider, // 'mock' | 'bakong'
  bakong: {
    apiUrl: bakongSetting('BAKONG_API_URL', httpUrl),
    apiToken: bakongSetting('BAKONG_API_TOKEN'),
    accountId: bakongSetting('BAKONG_ACCOUNT_ID', accountId),
    merchantName: bakongSetting('BAKONG_MERCHANT_NAME', maxLength(25)),
    merchantCity: bakongSetting('BAKONG_MERCHANT_CITY', maxLength(15)),
  },
};
