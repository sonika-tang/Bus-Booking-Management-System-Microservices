'use strict';
// Local and demo payments. Not a real KHQR: the MOCK-KHQR label makes that visible to anyone who scans it.

const { createHash } = require('node:crypto');

async function createQr({ amount, currency, billNumber }) {
  const qrString = `MOCK-KHQR|${billNumber}|${amount}|${currency}`;
  return { qrString, md5: createHash('md5').update(qrString).digest('hex') };
}

module.exports = { name: 'MOCK', createQr };
