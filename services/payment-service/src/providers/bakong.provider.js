'use strict';
// Real KHQR for an individual Bakong account, built locally by the official SDK (no network call).

const { BakongKHQR, IndividualInfo, khqrData } = require('bakong-khqr');
const config = require('../config');

// The SDK reports errors as { status: { code: 1 } } instead of throwing.
// The QR contains its creation time, so a new call gives a new md5: store the result, never regenerate it.
async function createQr({ amount, currency, billNumber, expiresAt }) {
  const currencyCode = khqrData.currency[currency.toLowerCase()];
  if (!currencyCode) throw new Error(`KHQR does not support the currency ${currency}`);

  const { accountId, merchantName, merchantCity } = config.bakong;
  // Argument order from the SDK source. The SDK README shows an outdated order (currency second).
  const info = new IndividualInfo(accountId, merchantName, merchantCity, {
    currency: currencyCode,
    amount,
    billNumber,
    expirationTimestamp: expiresAt.getTime(),
  });

  const { status, data } = new BakongKHQR().generateIndividual(info);
  if (status.code !== 0) throw new Error(`KHQR generation failed: ${status.message} (SDK error ${status.errorCode})`);
  return { qrString: data.qr, md5: data.md5 };
}

module.exports = { name: 'BAKONG', createQr };
