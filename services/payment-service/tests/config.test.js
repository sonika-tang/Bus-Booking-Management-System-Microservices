'use strict';

const BAKONG = [
  'BAKONG_API_URL',
  'BAKONG_API_TOKEN',
  'BAKONG_ACCOUNT_ID',
  'BAKONG_MERCHANT_NAME',
  'BAKONG_MERCHANT_CITY',
];
const original = { ...process.env };

function load(changes) {
  Object.assign(process.env, changes);
  jest.resetModules();
  return require('../src/config');
}

afterEach(() => {
  for (const name of Object.keys(process.env)) if (!(name in original)) delete process.env[name];
  Object.assign(process.env, original);
});

// Bakong is the only provider: every Bakong setting is required, there is no mock and no fallback.
describe('Bakong settings (always required)', () => {
  it('starts when every setting is valid, with the Bakong provider', () => {
    const config = load({});
    expect(config).not.toHaveProperty('paymentProvider');
    expect(config.bakong).toMatchObject({ accountType: 'individual', merchantId: null, acquiringBank: null });
    expect(require('../src/providers').name).toBe('BAKONG');
  });

  it.each(BAKONG)('refuses to start without %s (no mock fallback)', (name) => {
    expect(() => load({ [name]: '' })).toThrow(`Missing required environment variable: ${name}`);
  });

  it('refuses to start with every Bakong setting blank', () => {
    const blank = Object.fromEntries(BAKONG.map((name) => [name, '']));
    expect(() => load(blank)).toThrow('BAKONG_');
  });

  it.each([
    ['BAKONG_MERCHANT_NAME', 25],
    ['BAKONG_MERCHANT_CITY', 15],
  ])('rejects a %s longer than KHQR allows, and accepts the maximum', (name, max) => {
    expect(() => load({ [name]: 'x'.repeat(max + 1) })).toThrow(`${max} characters`);
    expect(load({ [name]: 'x'.repeat(max) }).bakong).toBeDefined();
  });

  it.each(['kem_veysean@aclb', 'a.b-c@devb', 'x@y'])('accepts the account ID %s', (id) => {
    expect(load({ BAKONG_ACCOUNT_ID: id }).bakong.accountId).toBe(id);
  });

  it.each(['kem_veysean', 'kem@', '@aclb', 'kem@ac@lb', 'kem veysean@aclb', ` kem@aclb`, `${'x'.repeat(28)}@aclb`])(
    'rejects the malformed account ID %j without echoing it',
    (id) => {
      let error;
      try {
        load({ BAKONG_ACCOUNT_ID: id });
      } catch (err) {
        error = err;
      }
      expect(error.message).toMatch(/BAKONG_ACCOUNT_ID must be a Bakong account ID like name@bank/);
      expect(error.message).not.toContain(id.trim());
    },
  );

  it.each([
    'not a url',
    'ftp://bakong.test',
    'bakong.test',
    'http://sit-api-bakong.nbc.org.kh', // the token would travel in clear text
    'http://bakong.test',
    'https://user:secret@bakong.test',
  ])('rejects the API URL %j', (url) => {
    expect(() => load({ BAKONG_API_URL: url })).toThrow('BAKONG_API_URL');
  });

  it.each(['http://localhost:4010', 'http://127.0.0.1:4010'])('accepts plain http for a local stub: %s', (url) => {
    expect(load({ BAKONG_API_URL: url }).bakong.apiUrl).toBe(url);
  });

  it.each([
    ['https://sit-api-bakong.nbc.org.kh', 'sit'],
    ['https://api-bakong.nbc.gov.kh', 'production'],
    ['https://bakong.test', 'custom'],
  ])('names the Bakong environment of %s: %s', (url, environment) => {
    expect(load({ BAKONG_API_URL: url }).bakong.environment).toBe(environment);
  });

  it('never puts the API token in an error message', () => {
    expect(() => load({ BAKONG_ACCOUNT_ID: 'bad' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(process.env.BAKONG_API_TOKEN) }),
    );
  });
});

describe('BAKONG_ACCOUNT_TYPE', () => {
  it('merchant: needs BAKONG_MERCHANT_ID and BAKONG_ACQUIRING_BANK', () => {
    const merchant = {
      BAKONG_ACCOUNT_TYPE: 'merchant',
      BAKONG_MERCHANT_ID: 'M-001',
      BAKONG_ACQUIRING_BANK: 'Test Bank',
    };
    expect(load(merchant).bakong).toMatchObject({
      accountType: 'merchant',
      merchantId: 'M-001',
      acquiringBank: 'Test Bank',
    });
    expect(() => load({ ...merchant, BAKONG_MERCHANT_ID: '' })).toThrow('BAKONG_MERCHANT_ID');
    expect(() => load({ ...merchant, BAKONG_ACQUIRING_BANK: '' })).toThrow('BAKONG_ACQUIRING_BANK');
    expect(() => load({ ...merchant, BAKONG_MERCHANT_ID: 'x'.repeat(33) })).toThrow('32 characters');
  });

  it('individual: the merchant settings are ignored', () => {
    const config = load({ BAKONG_ACCOUNT_TYPE: 'individual', BAKONG_MERCHANT_ID: 'M-001' });
    expect(config.bakong.merchantId).toBeNull();
  });

  it.each(['Merchant', 'shop'])('rejects %s', (type) => {
    expect(() => load({ BAKONG_ACCOUNT_TYPE: type })).toThrow('BAKONG_ACCOUNT_TYPE');
  });
});

// A stale PAYMENT_PROVIDER=mock from an old .env must not silently switch someone to real Bakong.
describe('PAYMENT_PROVIDER (removed)', () => {
  it.each(['mock', 'MOCK', 'Bakong', 'anything'])(
    'PAYMENT_PROVIDER=%s stops the service with a clear error',
    (value) => {
      expect(() => load({ PAYMENT_PROVIDER: value })).toThrow(
        /PAYMENT_PROVIDER is no longer supported: the mock provider was removed and Bakong is the only provider/,
      );
    },
  );

  it('unset, empty or bakong: accepted (Bakong either way)', () => {
    delete process.env.PAYMENT_PROVIDER;
    expect(load({}).bakong).toBeDefined();
    expect(load({ PAYMENT_PROVIDER: '' }).bakong).toBeDefined();
    expect(load({ PAYMENT_PROVIDER: 'bakong' }).bakong).toBeDefined();
  });
});

describe('PAYMENT_QR_EXPIRY_MINUTES', () => {
  it('defaults to 10, the NBC maximum', () => {
    expect(load({}).qrExpiryMinutes).toBe(10);
  });

  it.each(['0', '11', 'ten'])('refuses %s (1 to 10 only)', (value) => {
    expect(() => load({ PAYMENT_QR_EXPIRY_MINUTES: value })).toThrow('PAYMENT_QR_EXPIRY_MINUTES');
  });

  it('accepts a shorter lifetime', () => {
    expect(load({ PAYMENT_QR_EXPIRY_MINUTES: '5' }).qrExpiryMinutes).toBe(5);
  });
});

describe('PAYMENT_QR_HOLD_BUFFER_SECONDS', () => {
  it('defaults to 60', () => {
    expect(load({}).qrHoldBufferSeconds).toBe(60);
  });

  it.each(['-1', '121', 'a minute'])('refuses %s (0 to 120 only)', (value) => {
    expect(() => load({ PAYMENT_QR_HOLD_BUFFER_SECONDS: value })).toThrow('PAYMENT_QR_HOLD_BUFFER_SECONDS');
  });

  it.each([
    ['0', 0],
    ['120', 120],
  ])('accepts %s', (value, expected) => {
    expect(load({ PAYMENT_QR_HOLD_BUFFER_SECONDS: value }).qrHoldBufferSeconds).toBe(expected);
  });
});

it('still checks the general settings', () => {
  expect(() => load({ BOOKING_SERVICE_URL: '' })).toThrow('BOOKING_SERVICE_URL');
  expect(() => load({ JWT_SECRET: '' })).toThrow('JWT_SECRET');
});

describe('provider checks and the background job', () => {
  it('conservative defaults', () => {
    const config = load({});
    expect(config.providerMinCheckSeconds).toBe(3);
    expect(config.jobs).toEqual({ intervalSeconds: 30, batchSize: 20, lateCheckMinutes: 15, retryMaxSeconds: 3600 });
  });

  it.each([
    ['PAYMENT_JOB_INTERVAL_SECONDS', '4'],
    ['PAYMENT_JOB_BATCH_SIZE', '0'],
    ['PAYMENT_JOB_BATCH_SIZE', '101'],
    ['PAYMENT_LATE_CHECK_MINUTES', '-1'],
    ['PAYMENT_RETRY_MAX_SECONDS', '10'],
    ['PAYMENT_PROVIDER_MIN_CHECK_SECONDS', '301'],
    ['PAYMENT_JOB_BATCH_SIZE', 'many'],
  ])('refuses to start with %s=%s', (name, value) => {
    expect(() => load({ [name]: value })).toThrow(name);
  });

  it('accepts values within range', () => {
    const config = load({ PAYMENT_JOB_BATCH_SIZE: '100', PAYMENT_PROVIDER_MIN_CHECK_SECONDS: '0' });
    expect(config.jobs.batchSize).toBe(100);
    expect(config.providerMinCheckSeconds).toBe(0);
  });
});

// KHR only (contract 00_Common.md): whole riel; amounts are integers everywhere, so USD would need a schema and
// contract change, not a setting.
describe('CURRENCY', () => {
  it('defaults to KHR', () => {
    delete process.env.CURRENCY;
    expect(load({}).currency).toBe('KHR');
  });

  it.each(['USD', 'khr', 'EUR'])('%s stops the service at startup', (currency) => {
    expect(() => load({ CURRENCY: currency })).toThrow('Environment variable CURRENCY must be one of: KHR');
  });
});
