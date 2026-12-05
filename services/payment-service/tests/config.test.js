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

it('mock mode needs no Bakong setting', () => {
  const blank = Object.fromEntries(BAKONG.map((name) => [name, '']));
  expect(load({ PAYMENT_PROVIDER: 'mock', ...blank }).paymentProvider).toBe('mock');
});

it('bakong mode starts when every setting is present, and selects the Bakong provider', () => {
  load({ PAYMENT_PROVIDER: 'bakong' });
  expect(require('../src/providers').name).toBe('BAKONG');
});

it.each(BAKONG)('bakong mode refuses to start without %s', (name) => {
  expect(() => load({ PAYMENT_PROVIDER: 'bakong', [name]: '' })).toThrow(name);
});

it('rejects an unknown provider', () => {
  expect(() => load({ PAYMENT_PROVIDER: 'Bakong' })).toThrow('PAYMENT_PROVIDER');
});

it.each([
  ['BAKONG_MERCHANT_NAME', 25],
  ['BAKONG_MERCHANT_CITY', 15],
])('rejects a %s longer than KHQR allows', (name, max) => {
  expect(() => load({ PAYMENT_PROVIDER: 'bakong', [name]: 'x'.repeat(max + 1) })).toThrow(`${max} characters`);
});
