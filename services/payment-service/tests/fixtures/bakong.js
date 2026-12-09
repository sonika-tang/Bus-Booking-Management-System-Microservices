'use strict';
// A fake Bakong Open API for tests: replaces globalThis.fetch for POST /v1/check_transaction_by_md5 only, and
// answers with the documented response shapes. No test ever reaches a real Bakong server.
//
//   const bakong = installBakongStub();      // in beforeEach, after jest.restoreAllMocks()
//   bakong.pay({ md5, amount, currency });   // the QR with this md5 is paid (responseCode 0)
//   bakong.fail(md5);                        // errorCode 3, "Transaction failed."
//   bakong.respond(() => ({ status: 429 })); // any other answer, for every following call
//   bakong.calls                             // [{ url, md5, authorization }]
// Anything else answers errorCode 1 (not found: not paid yet).

const CHECK_PATH = '/v1/check_transaction_by_md5';

const notFound = () => ({
  responseCode: 1,
  responseMessage: 'Transaction could not be found. Please check and try again.',
  errorCode: 1,
  data: null,
});
const failed = () => ({ responseCode: 1, responseMessage: 'Transaction failed.', errorCode: 3, data: null });
const paid = ({ hash, amount, currency, paidAt }) => ({
  responseCode: 0,
  responseMessage: 'Getting transaction successfully.',
  errorCode: null,
  data: {
    hash,
    fromAccountId: 'payer@bank',
    toAccountId: 'test_account@test',
    currency,
    amount,
    description: '',
    ...(paidAt ? { createdDateMs: paidAt.getTime(), acknowledgedDateMs: paidAt.getTime() } : {}),
  },
});

function installBakongStub() {
  const transactions = new Map(); // md5 -> answer body
  const calls = [];
  let override = null; // ({ md5 }) -> { status, body } | Promise | undefined (then the normal answer)
  let hashes = 0;

  const answer = (status, body) =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  const fetchStub = jest.fn(async (url, init = {}) => {
    if (!String(url).endsWith(CHECK_PATH)) throw new Error(`Unexpected fetch in a test: ${url}`);
    const { md5 } = JSON.parse(init.body);
    calls.push({ url: String(url), md5, authorization: init.headers?.Authorization });
    if (override) {
      const custom = await override({ md5, init });
      if (custom) return answer(custom.status ?? 200, custom.body ?? '');
    }
    return answer(200, transactions.get(md5) ?? notFound());
  });
  jest.spyOn(globalThis, 'fetch').mockImplementation(fetchStub);

  return {
    calls,
    fetch: globalThis.fetch,
    // The passenger pays the QR with this md5. Returns the transaction hash Bakong will report.
    pay({ md5, amount, currency = 'KHR', hash, paidAt }) {
      hashes += 1;
      const transactionHash = hash ?? `tx${String(hashes).padStart(6, '0')}${'a'.repeat(56)}`;
      transactions.set(md5, paid({ hash: transactionHash, amount, currency, paidAt }));
      return transactionHash;
    },
    fail(md5) {
      transactions.set(md5, failed());
    },
    respond(fn) {
      override = fn;
    },
    reset() {
      transactions.clear();
      calls.length = 0;
      override = null;
    },
  };
}

module.exports = { installBakongStub, CHECK_PATH, bodies: { notFound, failed, paid } };
