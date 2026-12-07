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

// Checks against the NBC documents (KHQR SDK Document v2.9, QR Payment Integration guide).
describe('bakong: KHQR fields, CRC and MD5', () => {
  // CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF), as EMVCo QR requires. Written here, not taken from the SDK.
  function crc16(text) {
    let crc = 0xffff;
    for (const byte of Buffer.from(text, 'utf8')) {
      crc ^= byte << 8;
      for (let bit = 0; bit < 8; bit += 1) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
  }

  it('ends with tag 63 (length 04) and a CRC over everything before it', async () => {
    const { qrString } = await bakong.createQr(input());
    expect(qrString.slice(-8, -4)).toBe('6304');
    expect(qrString.slice(-4)).toBe(crc16(qrString.slice(0, -4)));
  });

  it('fails SDK verification when the amount or the CRC is tampered with', async () => {
    const { qrString } = await bakong.createQr(input({ amount: 100 }));
    const crc = qrString.slice(-4);
    const otherCrc = crc === '0000' ? '0001' : '0000';
    expect(BakongKHQR.verify(qrString.slice(0, -4) + otherCrc).isValid).toBe(false);
    const tampered = qrString.replace('5403100', '5403900'); // tag 54, length 03: 100 -> 900
    expect(tampered).not.toBe(qrString);
    expect(BakongKHQR.verify(tampered).isValid).toBe(false);
  });

  it('md5 is the MD5 of the complete QR string, CRC included, and equals the SDK value', async () => {
    const { qrString, md5: hash } = await bakong.createQr(input());
    expect(hash).toMatch(/^[0-9a-f]{32}$/);
    expect(hash).toBe(md5(qrString));
    expect(hash).not.toBe(md5(qrString.slice(0, -4)));
  });

  it('expiration timestamp: 13 digits, in milliseconds, exactly expiresAt', async () => {
    const expiresAt = new Date(Date.now() + 5 * 60_000 + 123);
    const decoded = BakongKHQR.decode((await bakong.createQr(input({ expiresAt }))).qrString).data;
    expect(decoded.expirationTimestamp).toMatch(/^\d{13}$/);
    expect(Number(decoded.expirationTimestamp)).toBe(expiresAt.getTime());
    expect(Number(decoded.creationTimestamp)).toBeLessThanOrEqual(Date.now());
  });

  it('bill number: the payment reference, within the 25-character limit, different per payment', async () => {
    const references = ['PAY-K7Q2M9XD', 'PAY-ZZZZZZZZ'];
    const decoded = await Promise.all(
      references.map(
        async (billNumber) => BakongKHQR.decode((await bakong.createQr(input({ billNumber }))).qrString).data,
      ),
    );
    expect(decoded.map((d) => d.billNumber)).toEqual(references);
    references.forEach((reference) => expect(reference.length).toBeLessThanOrEqual(25));
  });

  it.each([1, 100, 100_000, 4_294_967_295])('KHR amount %i is encoded exactly, without decimals', async (amount) => {
    const decoded = BakongKHQR.decode((await bakong.createQr(input({ amount }))).qrString).data;
    expect(decoded.transactionCurrency).toBe('116');
    expect(decoded.transactionAmount).toBe(String(amount));
  });

  it('two QRs for the same payment data get different MD5s (the creation time is inside)', async () => {
    const first = await bakong.createQr(input());
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await bakong.createQr(input());
    expect(second.md5).not.toBe(first.md5);
  });
});
