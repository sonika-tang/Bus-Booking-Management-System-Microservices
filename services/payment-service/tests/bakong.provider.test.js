'use strict';
// bakong.provider.checkStatus with fetch stubbed: the real Bakong API is never called.
// The three GUIDE_* answers are the sample responses of NBC's "QR Payment Integration" guide, section
// "Check transaction by md5", copied as they are. The error codes are those of the "Bakong Open API Document".

const bakong = require('../src/providers/bakong.provider');
const logger = require('../src/utils/logger');

const GUIDE_SUCCESS = {
  responseCode: 0,
  responseMessage: 'Getting transaction successfully.',
  data: {
    hash: '8465d722d7d5065f2886f0a474a4d34dc6a7855355b611836f7b6111228893e9',
    fromAccountId: 'rieu_dhqj_1984@devb',
    toAccountId: 'bridge_account@devb',
    currency: 'USD',
    amount: 1.0,
    description: 'testing bakong generator',
  },
};
const GUIDE_FAILED = { data: null, errorCode: 1, responseCode: 1, responseMessage: 'Transaction failed.' };
const GUIDE_NOT_FOUND = {
  data: null,
  errorCode: 1,
  responseCode: 1,
  responseMessage: 'Transaction could not be found. Please check and try again.',
};

const md5 = '0123456789abcdef0123456789abcdef';
const token = process.env.BAKONG_API_TOKEN;
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let fetchMock;
beforeEach(() => {
  jest.restoreAllMocks();
  fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(json(GUIDE_NOT_FOUND));
});

// Never the token or the md5, in the error's message, code or properties.
async function expectProviderError(code) {
  const error = await bakong.checkStatus(md5).catch((err) => err);
  expect(error).toBeInstanceOf(Error);
  expect(error.code).toBe(code);
  const text = JSON.stringify({ message: error.message, ...error });
  expect(text).not.toContain(token);
  expect(text).not.toContain(md5);
  return error;
}

describe('request', () => {
  it('POSTs { md5 } as JSON to {BAKONG_API_URL}/v1/check_transaction_by_md5 with the Bearer token', async () => {
    await bakong.checkStatus(md5);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${process.env.BAKONG_API_URL}/v1/check_transaction_by_md5`);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({ md5 });
  });

  it('never sends X-Internal-Key or X-Request-Id to Bakong', async () => {
    await bakong.checkStatus(md5);
    const headerNames = Object.keys(fetchMock.mock.calls[0][1].headers).map((name) => name.toLowerCase());
    expect(headerNames).not.toContain('x-internal-key');
    expect(headerNames).not.toContain('x-request-id');
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(process.env.INTERNAL_API_KEY);
  });

  it('has a timeout, and refuses redirects (the token is never sent on)', async () => {
    await bakong.checkStatus(md5);
    const init = fetchMock.mock.calls[0][1];
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.redirect).toBe('error');
  });

  it('a trailing slash in BAKONG_API_URL gives the same URL', async () => {
    const config = require('../src/config');
    jest.replaceProperty(config.bakong, 'apiUrl', `${process.env.BAKONG_API_URL}/`);
    await bakong.checkStatus(md5);
    expect(fetchMock.mock.calls[0][0]).toBe(`${process.env.BAKONG_API_URL}/v1/check_transaction_by_md5`);
  });

  it.each([
    ['too short', 'abc'],
    ['uppercase', md5.toUpperCase()],
    ['not hex', 'z'.repeat(32)],
    ['not a string', 12345],
    ['missing', undefined],
  ])('rejects an invalid md5 (%s) without calling Bakong', async (_name, value) => {
    const error = await bakong.checkStatus(value).catch((err) => err);
    expect(error.code).toBe('BAKONG_INVALID_MD5');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('missing URL or token: BAKONG_NOT_CONFIGURED, Bakong is not called', async () => {
    const config = require('../src/config');
    jest.replaceProperty(config.bakong, 'apiToken', '');
    await expectProviderError('BAKONG_NOT_CONFIGURED');
    jest.replaceProperty(config.bakong, 'apiToken', token);
    jest.replaceProperty(config.bakong, 'apiUrl', '');
    await expectProviderError('BAKONG_NOT_CONFIGURED');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('documented answers', () => {
  it('success (responseCode 0): PAID with the amount, currency and hash, and no paid time', async () => {
    fetchMock.mockResolvedValue(json(GUIDE_SUCCESS));
    expect(await bakong.checkStatus(md5)).toEqual({
      result: 'PAID',
      amount: 1,
      currency: 'USD',
      transactionHash: GUIDE_SUCCESS.data.hash,
    });
  });

  it('success: the payer’s account and the description are not returned', async () => {
    fetchMock.mockResolvedValue(json(GUIDE_SUCCESS));
    const text = JSON.stringify(await bakong.checkStatus(md5));
    expect(text).not.toContain('rieu_dhqj_1984@devb');
    expect(text).not.toContain('testing bakong generator');
  });

  it('a KHR success in the same shape: the amount stays a number (compared by the verification service)', async () => {
    fetchMock.mockResolvedValue(
      json({ ...GUIDE_SUCCESS, data: { ...GUIDE_SUCCESS.data, currency: 'KHR', amount: 100000.0 } }),
    );
    expect(await bakong.checkStatus(md5)).toMatchObject({ result: 'PAID', amount: 100_000, currency: 'KHR' });
  });

  it('"Transaction failed." -> FAILED', async () => {
    fetchMock.mockResolvedValue(json(GUIDE_FAILED));
    expect(await bakong.checkStatus(md5)).toEqual({ result: 'FAILED' });
  });

  it('"Transaction could not be found..." -> NOT_FOUND', async () => {
    fetchMock.mockResolvedValue(json(GUIDE_NOT_FOUND));
    expect(await bakong.checkStatus(md5)).toEqual({ result: 'NOT_FOUND' });
  });

  it('errorCode 3 ("Transaction failed.") -> FAILED, whatever the message', async () => {
    fetchMock.mockResolvedValue(json({ data: null, errorCode: 3, responseCode: 1, responseMessage: 'Failed' }));
    expect(await bakong.checkStatus(md5)).toEqual({ result: 'FAILED' });
  });

  it('success with acknowledgedDateMs: paidAt is that time (createdDateMs when it is missing)', async () => {
    const acknowledged = Date.parse('2026-12-01T02:18:00.000Z');
    const created = acknowledged - 2000;
    const data = { ...GUIDE_SUCCESS.data, createdDateMs: created, acknowledgedDateMs: acknowledged };
    fetchMock.mockResolvedValue(json({ ...GUIDE_SUCCESS, data }));
    expect((await bakong.checkStatus(md5)).paidAt).toEqual(new Date(acknowledged));

    fetchMock.mockResolvedValue(json({ ...GUIDE_SUCCESS, data: { ...data, acknowledgedDateMs: null } }));
    expect((await bakong.checkStatus(md5)).paidAt).toEqual(new Date(created));
  });

  it.each([
    ['a text', '1796000000000'],
    ['zero', 0],
    ['negative', -1],
    ['a fraction', 1.5],
  ])('a transaction time that is %s is ignored (no paidAt)', async (_name, value) => {
    const data = { ...GUIDE_SUCCESS.data, createdDateMs: value, acknowledgedDateMs: value };
    fetchMock.mockResolvedValue(json({ ...GUIDE_SUCCESS, data }));
    expect(await bakong.checkStatus(md5)).not.toHaveProperty('paidAt');
  });

  it('another message with the same failure shape -> NOT_FOUND, never FAILED by mistake', async () => {
    fetchMock.mockResolvedValue(json({ ...GUIDE_FAILED, responseMessage: 'Something else.' }));
    expect(await bakong.checkStatus(md5)).toEqual({ result: 'NOT_FOUND' });
  });
});

describe('anything else decides nothing: BAKONG_INVALID_RESPONSE', () => {
  it.each([
    ['success without data', { responseCode: 0, responseMessage: 'ok', data: null }],
    ['success without a hash', { ...GUIDE_SUCCESS, data: { ...GUIDE_SUCCESS.data, hash: undefined } }],
    ['success with an empty hash', { ...GUIDE_SUCCESS, data: { ...GUIDE_SUCCESS.data, hash: ' ' } }],
    ['success with a text amount', { ...GUIDE_SUCCESS, data: { ...GUIDE_SUCCESS.data, amount: '1.0' } }],
    ['success without a currency', { ...GUIDE_SUCCESS, data: { ...GUIDE_SUCCESS.data, currency: undefined } }],
    ['responseCode as text', { ...GUIDE_SUCCESS, responseCode: '0' }],
    ['an undocumented errorCode', { ...GUIDE_NOT_FOUND, errorCode: 7 }],
    ['errorCode 3 with data', { ...GUIDE_FAILED, errorCode: 3, data: {} }],
    ['errorCode as text', { ...GUIDE_NOT_FOUND, errorCode: '1' }],
    ['a responseCode 0 with a non-finite amount', { ...GUIDE_SUCCESS, data: { ...GUIDE_SUCCESS.data, amount: null } }],
    ['a failure with data', { ...GUIDE_FAILED, data: {} }],
    ['an unknown responseCode', { responseCode: 2, data: null }],
    ['an array', []],
    ['null', null],
  ])('%s', async (_name, body) => {
    fetchMock.mockResolvedValue(json(body));
    await expectProviderError('BAKONG_INVALID_RESPONSE');
  });

  it('a body that is not JSON', async () => {
    fetchMock.mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 200 }));
    await expectProviderError('BAKONG_INVALID_RESPONSE');
  });
});

describe('Bakong error codes (responseCode 1, data null)', () => {
  it.each([
    [2, 'BAKONG_STATIC_QR'],
    [5, 'BAKONG_MISSING_FIELDS'],
    [6, 'BAKONG_UNAUTHORIZED'],
    [9, 'BAKONG_UNAVAILABLE'],
    [10, 'BAKONG_NOT_REGISTERED'],
  ])('errorCode %i -> %s (an error, never a payment answer)', async (errorCode, code) => {
    fetchMock.mockResolvedValue(json({ data: null, errorCode, responseCode: 1, responseMessage: 'refused' }));
    const error = await expectProviderError(code);
    expect(error.message).toContain(`error ${errorCode}`);
  });
});

describe('HTTP and network errors', () => {
  it.each([400, 401, 403, 404])('HTTP %i -> BAKONG_HTTP_%i, even with a documented body', async (status) => {
    fetchMock.mockResolvedValue(json(GUIDE_SUCCESS, status));
    await expectProviderError(`BAKONG_HTTP_${status}`);
  });

  it('HTTP 429 (rate limited) -> BAKONG_RATE_LIMITED, even with a documented body', async () => {
    fetchMock.mockResolvedValue(json(GUIDE_SUCCESS, 429));
    await expectProviderError('BAKONG_RATE_LIMITED');
  });

  it.each([500, 502, 503])('HTTP %i -> BAKONG_HTTP_%i', async (status) => {
    fetchMock.mockResolvedValue(new Response('error', { status }));
    await expectProviderError(`BAKONG_HTTP_${status}`);
  });

  it('timeout -> BAKONG_TIMEOUT', async () => {
    fetchMock.mockRejectedValue(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    await expectProviderError('BAKONG_TIMEOUT');
  });

  it('network error -> BAKONG_NETWORK, without the underlying message', async () => {
    fetchMock.mockRejectedValue(new TypeError(`fetch failed for ${process.env.BAKONG_API_URL} with ${token}`));
    const error = await expectProviderError('BAKONG_NETWORK');
    expect(error.message).not.toContain('fetch failed');
  });
});

// The background job's retry decision comes from these two hints (services/background.service.js).
describe('retry hints: permanent and outage', () => {
  const fail = {
    400: () => fetchMock.mockResolvedValue(new Response('', { status: 400 })),
    401: () => fetchMock.mockResolvedValue(new Response('', { status: 401 })),
    403: () => fetchMock.mockResolvedValue(new Response('', { status: 403 })),
    404: () => fetchMock.mockResolvedValue(new Response('', { status: 404 })),
    429: () => fetchMock.mockResolvedValue(new Response('', { status: 429 })),
    500: () => fetchMock.mockResolvedValue(new Response('', { status: 500 })),
    503: () => fetchMock.mockResolvedValue(new Response('', { status: 503 })),
    timeout: () => fetchMock.mockRejectedValue(new DOMException('timeout', 'TimeoutError')),
    network: () => fetchMock.mockRejectedValue(new TypeError('fetch failed')),
    invalid: () => fetchMock.mockResolvedValue(json({ responseCode: 7 })),
    ...Object.fromEntries(
      [2, 5, 6, 9, 10].map((errorCode) => [
        `errorCode ${errorCode}`,
        () => fetchMock.mockResolvedValue(json({ data: null, errorCode, responseCode: 1, responseMessage: 'x' })),
      ]),
    ),
  };

  it.each([
    ['400', 'BAKONG_HTTP_400', true, false],
    ['401', 'BAKONG_HTTP_401', true, true],
    ['403', 'BAKONG_HTTP_403', true, true],
    ['404', 'BAKONG_HTTP_404', true, false],
    ['429', 'BAKONG_RATE_LIMITED', false, true],
    ['500', 'BAKONG_HTTP_500', false, true],
    ['503', 'BAKONG_HTTP_503', false, true],
    ['timeout', 'BAKONG_TIMEOUT', false, true],
    ['network', 'BAKONG_NETWORK', false, true],
    ['invalid', 'BAKONG_INVALID_RESPONSE', false, false],
    ['errorCode 2', 'BAKONG_STATIC_QR', true, false],
    ['errorCode 5', 'BAKONG_MISSING_FIELDS', true, false],
    ['errorCode 6', 'BAKONG_UNAUTHORIZED', true, true],
    ['errorCode 9', 'BAKONG_UNAVAILABLE', false, true],
    ['errorCode 10', 'BAKONG_NOT_REGISTERED', true, true],
  ])('%s -> %s: permanent %s, outage %s', async (name, code, permanent, outage) => {
    fail[name]();
    expect(await expectProviderError(code)).toMatchObject({ permanent, outage });
  });

  it('a bad md5 is permanent, not an outage', async () => {
    const error = await bakong.checkStatus('not-an-md5').catch((err) => err);
    expect(error).toMatchObject({ code: 'BAKONG_INVALID_MD5', permanent: true, outage: false });
  });

  it('missing configuration is both permanent and an outage', async () => {
    const config = require('../src/config');
    jest.replaceProperty(config.bakong, 'apiToken', '');
    expect(await expectProviderError('BAKONG_NOT_CONFIGURED')).toMatchObject({ permanent: true, outage: true });
  });
});

it('logs nothing itself: no token or md5 can reach the logs from here', async () => {
  const spies = ['debug', 'info', 'warn', 'error'].map((level) => jest.spyOn(logger, level));
  for (const answer of [json(GUIDE_SUCCESS), json(GUIDE_FAILED), json({}, 401)]) {
    fetchMock.mockResolvedValueOnce(answer);
    await bakong.checkStatus(md5).catch(() => {});
  }
  fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
  await bakong.checkStatus(md5).catch(() => {});
  spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
});
