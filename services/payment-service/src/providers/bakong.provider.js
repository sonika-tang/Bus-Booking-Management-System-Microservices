'use strict';
// Bakong KHQR: the only payment provider.
//   createQr     builds a dynamic KHQR locally with the official SDK (bakong-khqr), no network call.
//   checkStatus  asks the Bakong Open API whether that QR was paid (POST /v1/check_transaction_by_md5).
// Never logs; never puts the token or the md5 in an error. Errors carry a code (BAKONG_*) and two retry hints.

const { createHash } = require('node:crypto');
const { BakongKHQR, IndividualInfo, MerchantInfo, khqrData } = require('bakong-khqr');
const config = require('../config');

// ---------- KHQR generation ----------
// individual: IndividualInfo(accountId, name, city, optional) and generateIndividual().
// merchant:   MerchantInfo(accountId, name, city, merchantId, acquiringBank, optional) and generateMerchant().
// Argument order from the SDK source (the SDK README shows an outdated order for IndividualInfo).
// The QR contains its creation time, so a new call gives a new md5: store the result, never regenerate it.

const md5Of = (text) => createHash('md5').update(text).digest('hex');

function khqrInfo({ amount, currencyCode, billNumber, expiresAt }) {
  const { accountType, accountId, merchantName, merchantCity, merchantId, acquiringBank } = config.bakong;
  const optional = { currency: currencyCode, amount, billNumber, expirationTimestamp: expiresAt.getTime() };
  if (accountType === 'merchant') {
    return new MerchantInfo(accountId, merchantName, merchantCity, merchantId, acquiringBank, optional);
  }
  return new IndividualInfo(accountId, merchantName, merchantCity, optional);
}

async function createQr({ amount, currency, billNumber, expiresAt }) {
  const currencyCode = khqrData.currency[currency.toLowerCase()];
  if (!currencyCode) throw new Error(`KHQR does not support the currency ${currency}`);

  let result;
  try {
    const info = khqrInfo({ amount, currencyCode, billNumber, expiresAt });
    const khqr = new BakongKHQR();
    result = config.bakong.accountType === 'merchant' ? khqr.generateMerchant(info) : khqr.generateIndividual(info);
  } catch (err) {
    // The SDK sometimes throws a plain string. Keep its reason (about the QR's public fields; never the token).
    throw new Error(`KHQR generation failed: ${typeof err === 'string' ? err : err?.message}`, { cause: err });
  }
  // The SDK reports most errors as { status: { code: 1 } } instead of throwing.
  const { status, data } = result;
  if (status.code !== 0) throw new Error(`KHQR generation failed: ${status.message} (SDK error ${status.errorCode})`);

  const md5 = md5Of(data.qr);
  if (data.md5 !== md5) throw new Error('KHQR generation failed: the SDK md5 does not match the QR string');
  return { qrString: data.qr, md5 };
}

// ---------- Check transaction by md5 (Bakong Open API) ----------

const CHECK_PATH = '/v1/check_transaction_by_md5';
const TIMEOUT_MS = 5000; // shorter than the client's 5-second polling, longer than the 3-second internal calls
const MD5 = /^[0-9a-f]{32}$/; // the SDK's md5 (lowercase hex)
const FAILED_MESSAGE = 'Transaction failed.'; // the guide's sample message for a failed transaction

const PERMANENT = new Set([
  'BAKONG_NOT_CONFIGURED',
  'BAKONG_INVALID_MD5',
  'BAKONG_STATIC_QR', // errorCode 2
  'BAKONG_MISSING_FIELDS', // errorCode 5
  'BAKONG_UNAUTHORIZED', // errorCode 6
  'BAKONG_NOT_REGISTERED', // errorCode 10
]);
const OUTAGE = new Set([
  'BAKONG_NOT_CONFIGURED',
  'BAKONG_TIMEOUT',
  'BAKONG_NETWORK',
  'BAKONG_RATE_LIMITED', // HTTP 429
  'BAKONG_UNAUTHORIZED',
  'BAKONG_NOT_REGISTERED',
  'BAKONG_UNAVAILABLE', // errorCode 9
  'BAKONG_HTTP_401',
  'BAKONG_HTTP_403',
]);
const isPermanent = (code) => PERMANENT.has(code) || /^BAKONG_HTTP_4\d\d$/.test(code);
const isOutage = (code) => OUTAGE.has(code) || /^BAKONG_HTTP_5\d\d$/.test(code);

function providerError(code, message) {
  return Object.assign(new Error(message), { code, permanent: isPermanent(code), outage: isOutage(code) });
}

// errorCode (with responseCode 1) -> a thrown code. 1 and 3 are answers, not errors: see toStatus.
const ERROR_CODES = {
  2: 'BAKONG_STATIC_QR',
  5: 'BAKONG_MISSING_FIELDS',
  6: 'BAKONG_UNAUTHORIZED',
  9: 'BAKONG_UNAVAILABLE',
  10: 'BAKONG_NOT_REGISTERED',
};

async function post(md5) {
  const { apiUrl, apiToken } = config.bakong;
  if (!apiUrl || !apiToken) throw providerError('BAKONG_NOT_CONFIGURED', 'Bakong API URL or token is not set');

  try {
    return await fetch(`${apiUrl.replace(/\/+$/, '')}${CHECK_PATH}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ md5 }),
      redirect: 'error', // never send the token on to another address
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    if (err?.name === 'TimeoutError') throw providerError('BAKONG_TIMEOUT', 'Bakong did not answer in time');
    throw providerError('BAKONG_NETWORK', 'Bakong could not be reached');
  }
}

function transactionTime(data) {
  const ms = [data.acknowledgedDateMs, data.createdDateMs].find((value) => Number.isSafeInteger(value) && value > 0);
  return ms === undefined ? undefined : new Date(ms);
}

function toStatus(body) {
  const invalid = () => providerError('BAKONG_INVALID_RESPONSE', 'Unexpected answer from Bakong');
  if (body === null || typeof body !== 'object') throw invalid();

  if (body.responseCode === 0) {
    const { data } = body;
    const valid =
      data !== null &&
      typeof data === 'object' &&
      typeof data.hash === 'string' &&
      data.hash.trim() !== '' &&
      typeof data.currency === 'string' &&
      typeof data.amount === 'number' &&
      Number.isFinite(data.amount);
    if (!valid) throw invalid();
    const status = { result: 'PAID', amount: data.amount, currency: data.currency, transactionHash: data.hash };
    const paidAt = transactionTime(data);
    return paidAt ? { ...status, paidAt } : status;
  }

  if (body.responseCode === 1 && (body.data === null || body.data === undefined)) {
    if (body.errorCode === 3) return { result: 'FAILED' };
    if (body.errorCode === 1) {
      return { result: body.responseMessage?.trim() === FAILED_MESSAGE ? 'FAILED' : 'NOT_FOUND' };
    }
    const code = ERROR_CODES[body.errorCode];
    if (code) throw providerError(code, `Bakong refused the check (error ${body.errorCode})`);
  }
  throw invalid(); // another code or shape: not documented, so it decides nothing
}

async function checkStatus(md5) {
  if (typeof md5 !== 'string' || !MD5.test(md5)) throw providerError('BAKONG_INVALID_MD5', 'Invalid md5');

  const response = await post(md5);
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    const code = response.status === 429 ? 'BAKONG_RATE_LIMITED' : `BAKONG_HTTP_${response.status}`;
    throw providerError(code, `Bakong answered HTTP ${response.status}`);
  }

  let body;
  try {
    body = JSON.parse(await response.text());
  } catch {
    throw providerError('BAKONG_INVALID_RESPONSE', 'Bakong answered with something that is not JSON');
  }
  return toStatus(body);
}

module.exports = { name: 'BAKONG', createQr, checkStatus };
