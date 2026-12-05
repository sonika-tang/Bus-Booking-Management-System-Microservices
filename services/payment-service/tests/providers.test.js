'use strict';

const { createHash } = require('node:crypto');
const { BakongKHQR } = require('bakong-khqr');
const bakong = require('../src/providers/bakong.provider');
const mock = require('../src/providers/mock.provider');

const input = (overrides = {}) => ({
  amount: 100,
  currency: 'KHR',
  billNumber: 'PAY-K7Q2M9XD',
  expiresAt: new Date(Date.now() + 5 * 60_000),
  ...overrides,
});
const md5 = (text) => createHash('md5').update(text).digest('hex');

describe('mock', () => {
  it('is labelled MOCK', async () => {
    const { qrString, md5: hash } = await mock.createQr(input());
    expect(mock.name).toBe('MOCK');
    expect(qrString).toBe('MOCK-KHQR|PAY-K7Q2M9XD|100|KHR');
    expect(hash).toBe(md5(qrString));
  });
});

describe('bakong', () => {
  it('builds a valid individual KHQR with the configured merchant and the exact amount', async () => {
    const payment = input();
    const { qrString, md5: hash } = await bakong.createQr(payment);
    expect(bakong.name).toBe('BAKONG');
    expect(BakongKHQR.verify(qrString).isValid).toBe(true);
    expect(BakongKHQR.decode(qrString).data).toMatchObject({
      merchantType: '29', // individual
      pointofInitiationMethod: '12', // dynamic: fixed amount
      bakongAccountID: 'test_account@test',
      merchantName: 'Test Bus Company',
      merchantCity: 'Phnom Penh',
      transactionCurrency: '116', // KHR
      transactionAmount: '100',
      billNumber: 'PAY-K7Q2M9XD',
      expirationTimestamp: String(payment.expiresAt.getTime()),
    });
    expect(hash).toBe(md5(qrString));
  });

  it('never puts the API token in the QR', async () => {
    expect((await bakong.createQr(input())).qrString).not.toContain(process.env.BAKONG_API_TOKEN);
  });

  it('throws when the SDK reports an error or the currency is unknown', async () => {
    const past = new Date(Date.now() - 1000);
    await expect(bakong.createQr(input({ expiresAt: past }))).rejects.toThrow('KHQR generation failed');
    await expect(bakong.createQr(input({ currency: 'EUR' }))).rejects.toThrow('EUR');
  });
});
