'use strict';
// Settings from environment variables (set in docker-compose.yml from the root .env).

const { required, optional, integer } = require('./env');

// Bakong is the only payment provider: there is no mock and no fallback. PAYMENT_PROVIDER is no longer read, but a
// leftover PAYMENT_PROVIDER=mock from an old .env stops the service, so nobody who expects fake payments is
// silently switched to real Bakong (possibly production) instead.
const legacyProvider = optional('PAYMENT_PROVIDER', '');
if (legacyProvider !== '' && legacyProvider !== 'bakong') {
  throw new Error(
    'Environment variable PAYMENT_PROVIDER is no longer supported: the mock provider was removed and Bakong is the ' +
      'only provider. Remove PAYMENT_PROVIDER from .env and set the BAKONG_* settings (SIT for development).',
  );
}

// KHR only (contract 00_Common.md: whole riel, one currency for the whole system). Amounts are whole numbers
// everywhere (INT UNSIGNED, Booking's totalAmount, Bakong's amount compared as a number), so a currency with
// decimals such as USD would need a schema and contract change first, not just a different setting.
const SUPPORTED_CURRENCIES = ['KHR'];
const currency = optional('CURRENCY', 'KHR');
if (!SUPPORTED_CURRENCIES.includes(currency)) {
  throw new Error(`Environment variable CURRENCY must be one of: ${SUPPORTED_CURRENCIES.join(', ')} (whole riel only)`);
}

// Bakong settings are always required: a missing or invalid value stops the service at startup instead of
// failing on the first payment. Error messages name the variable, never its value.
function bakongSetting(name, { valid = () => true, rule } = {}) {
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

function bounded(name, fallback, min, max) {
  const value = integer(name, fallback);
  if (value < min || value > max) throw new Error(`Environment variable ${name} must be from ${min} to ${max}`);
  return value;
}

// The token travels in the Authorization header, so only https is accepted. http is allowed for a local stub
// (localhost) only, never for a real Bakong host.
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const bakongUrl = {
  valid: (value) => {
    if (!URL.canParse(value)) return false;
    const { protocol, hostname, username, password } = new URL(value);
    if (username || password) return false;
    return protocol === 'https:' || (protocol === 'http:' && LOOPBACK.has(hostname));
  },
  rule: 'an https URL without credentials (http only for localhost), e.g. https://sit-api-bakong.nbc.org.kh',
};

// Known Bakong Open API hosts, only to say which one is in use (logged at startup; never a default).
const BAKONG_HOSTS = { 'sit-api-bakong.nbc.org.kh': 'sit', 'api-bakong.nbc.gov.kh': 'production' };

// KHQR type of the receiving account. individual: a Bakong account ID only. merchant: also the merchant ID and
// acquiring bank given by the bank that registered the merchant (KHQR merchant-presented QR).
const ACCOUNT_TYPES = ['individual', 'merchant'];
const accountType = optional('BAKONG_ACCOUNT_TYPE', 'individual');
if (!ACCOUNT_TYPES.includes(accountType)) {
  throw new Error(`Environment variable BAKONG_ACCOUNT_TYPE must be one of: ${ACCOUNT_TYPES.join(', ')}`);
}
const merchantSetting = (name) => (accountType === 'merchant' ? bakongSetting(name, maxLength(32)) : null);

const apiUrl = bakongSetting('BAKONG_API_URL', bakongUrl);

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
  currency,

  // QR lifetime in minutes, also capped by the booking's seat hold. NBC: a QR may not live longer than 10 minutes.
  qrExpiryMinutes: bounded('PAYMENT_QR_EXPIRY_MINUTES', 10, 1, 10),
  // The QR stops being payable this many seconds before the seat hold ends, so a payment made at the last moment
  // is still verified, recorded (paidAt) and sent to Booking while the hold runs (issue #9 audit, E1).
  qrHoldBufferSeconds: bounded('PAYMENT_QR_HOLD_BUFFER_SECONDS', 60, 0, 120),
  // At most one provider check per payment in this many seconds: POST .../check, the job and every replica together.
  providerMinCheckSeconds: bounded('PAYMENT_PROVIDER_MIN_CHECK_SECONDS', 3, 0, 300),
  // Background job (src/jobs): checks payments nobody is polling any more, and retries telling Booking.
  jobs: {
    intervalSeconds: bounded('PAYMENT_JOB_INTERVAL_SECONDS', 30, 5, 3600), // also: one job check per payment per run
    batchSize: bounded('PAYMENT_JOB_BATCH_SIZE', 20, 1, 100), // per group and per run
    lateCheckMinutes: bounded('PAYMENT_LATE_CHECK_MINUTES', 15, 0, 1440), // keep checking after the QR expires
    retryMaxSeconds: bounded('PAYMENT_RETRY_MAX_SECONDS', 3600, 30, 86_400), // backoff cap after failures
  },
  bakong: {
    apiUrl,
    environment: BAKONG_HOSTS[new URL(apiUrl).hostname] ?? 'custom', // 'sit' | 'production' | 'custom'
    apiToken: bakongSetting('BAKONG_API_TOKEN'),
    accountType, // 'individual' | 'merchant'
    accountId: bakongSetting('BAKONG_ACCOUNT_ID', accountId),
    merchantName: bakongSetting('BAKONG_MERCHANT_NAME', maxLength(25)),
    merchantCity: bakongSetting('BAKONG_MERCHANT_CITY', maxLength(15)),
    merchantId: merchantSetting('BAKONG_MERCHANT_ID'), // merchant type only
    acquiringBank: merchantSetting('BAKONG_ACQUIRING_BANK'), // merchant type only
  },
};
