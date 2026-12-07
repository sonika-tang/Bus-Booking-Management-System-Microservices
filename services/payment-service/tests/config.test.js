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
  Object.assign(process.env, original);
});

describe('mock mode', () => {
  it('needs no Bakong setting', () => {
    const blank = Object.fromEntries(BAKONG.map((name) => [name, '']));
    expect(load({ PAYMENT_PROVIDER: 'mock', ...blank }).paymentProvider).toBe('mock');
  });

  it('skips the Bakong checks: placeholder values do not stop it', () => {
    const config = load({
      PAYMENT_PROVIDER: 'mock',
      BAKONG_API_URL: 'not a url',
      BAKONG_ACCOUNT_ID: 'no-at-sign',
      BAKONG_MERCHANT_NAME: 'x'.repeat(40),
      BAKONG_MERCHANT_CITY: 'x'.repeat(40),
    });
    expect(config.paymentProvider).toBe('mock');
    expect(require('../src/providers').name).toBe('MOCK');
  });

  it('still checks the general settings', () => {
    expect(() => load({ PAYMENT_PROVIDER: 'mock', BOOKING_SERVICE_URL: '' })).toThrow('BOOKING_SERVICE_URL');
    expect(() => load({ PAYMENT_PROVIDER: 'mock', JWT_SECRET: '' })).toThrow('JWT_SECRET');
  });
});

describe('bakong mode', () => {
  it('starts when every setting is valid, and selects the Bakong provider', () => {
    load({ PAYMENT_PROVIDER: 'bakong' });
    expect(require('../src/providers').name).toBe('BAKONG');
  });

  it.each(BAKONG)('refuses to start without %s', (name) => {
    expect(() => load({ PAYMENT_PROVIDER: 'bakong', [name]: '' })).toThrow(name);
  });

  it.each([
    ['BAKONG_MERCHANT_NAME', 25],
    ['BAKONG_MERCHANT_CITY', 15],
  ])('rejects a %s longer than KHQR allows, and accepts the maximum', (name, max) => {
    expect(() => load({ PAYMENT_PROVIDER: 'bakong', [name]: 'x'.repeat(max + 1) })).toThrow(`${max} characters`);
    expect(load({ PAYMENT_PROVIDER: 'bakong', [name]: 'x'.repeat(max) }).paymentProvider).toBe('bakong');
  });

  it.each(['kem_veysean@aclb', 'a.b-c@devb', 'x@y'])('accepts the account ID %s', (id) => {
    expect(load({ PAYMENT_PROVIDER: 'bakong', BAKONG_ACCOUNT_ID: id }).bakong.accountId).toBe(id);
  });

  it.each(['kem_veysean', 'kem@', '@aclb', 'kem@ac@lb', 'kem veysean@aclb', ` kem@aclb`, `${'x'.repeat(28)}@aclb`])(
    'rejects the malformed account ID %j without echoing it',
    (id) => {
      let error;
      try {
        load({ PAYMENT_PROVIDER: 'bakong', BAKONG_ACCOUNT_ID: id });
      } catch (err) {
        error = err;
      }
      expect(error.message).toMatch(/BAKONG_ACCOUNT_ID must be a Bakong account ID like name@bank/);
      expect(error.message).not.toContain(id.trim());
    },
  );

  it.each(['not a url', 'ftp://bakong.test', 'bakong.test'])('rejects the API URL %j', (url) => {
    expect(() => load({ PAYMENT_PROVIDER: 'bakong', BAKONG_API_URL: url })).toThrow('BAKONG_API_URL');
  });

  it('never puts the API token in an error message', () => {
    expect(() => load({ PAYMENT_PROVIDER: 'bakong', BAKONG_ACCOUNT_ID: 'bad' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(process.env.BAKONG_API_TOKEN) }),
    );
  });
});

it('rejects an unknown provider', () => {
  expect(() => load({ PAYMENT_PROVIDER: 'Bakong' })).toThrow('PAYMENT_PROVIDER');
});
