# providers/ (payment-service only)

The payment provider adapter. Bakong KHQR is the **only** provider: there is no mock provider, no provider switch and no fallback. The rest of the service uses only `index.js`.

| File | What it does |
|---|---|
| `index.js` | Exports the Bakong provider and logs which Bakong environment (`sit`, `production` or `custom`) and account type are in use. Never the token. |
| `bakong.provider.js` | KHQR generation with the official SDK (`bakong-khqr`), and the Open API call "check transaction by MD5" |

Interface (contract `04_Payment_Service.md`, "Adapter"):

```text
name: 'BAKONG'
createQr({ amount, currency, billNumber, expiresAt }) -> { qrString, md5 }
checkStatus(md5) -> { result: 'PAID', amount, currency, transactionHash, paidAt? } | { result: 'NOT_FOUND' | 'FAILED' }
```

## createQr: a dynamic KHQR, made locally

- `BAKONG_ACCOUNT_TYPE=individual` (default): `IndividualInfo` + `generateIndividual()` (KHQR tag 29).
- `BAKONG_ACCOUNT_TYPE=merchant`: `MerchantInfo` + `generateMerchant()` (tag 30), with `BAKONG_MERCHANT_ID` and `BAKONG_ACQUIRING_BANK`.
- Amount: whole riel from Booking. Currency: KHR (`116`). Bill number: the unique payment reference (`PAY-XXXXXXXX`). Expiry: `expiresAt` in milliseconds, at most `PAYMENT_QR_EXPIRY_MINUTES` (≤ 10, NBC rule) and never after the seat hold.
- `md5` is the MD5 of the **exact** QR string (CRC included). The provider recomputes it and refuses a QR whose SDK md5 differs. The QR contains its creation time, so every QR has a different md5: it is stored with the payment and never regenerated.
- No network call: generation is local.

## checkStatus: POST {BAKONG_API_URL}/v1/check_transaction_by_md5

Bearer token, body `{ "md5": "..." }`, 5-second timeout, no redirects (the token is never sent on), its own `fetch`: never `utils/httpClient.js`, which would send `X-Internal-Key`.

| Bakong answer | Result |
|---|---|
| HTTP 200, `responseCode 0`, data with `hash`, `amount` (number), `currency` | `PAID` (+ `paidAt` from `acknowledgedDateMs`, else `createdDateMs`, when present) |
| HTTP 200, `responseCode 1`, `errorCode 1` | `NOT_FOUND` (not paid yet). The guide's older sample with the exact message `Transaction failed.` is `FAILED`. |
| HTTP 200, `responseCode 1`, `errorCode 3` | `FAILED` |
| `errorCode 2` (static QR), `5` (missing fields) | throws: permanent |
| `errorCode 6` (unauthorized), `10` (not registered) | throws: permanent and outage |
| `errorCode 9` (Bakong cannot connect) | throws: outage |
| HTTP 429 | throws `BAKONG_RATE_LIMITED`: outage |
| HTTP 401, 403 | throws `BAKONG_HTTP_401/403`: permanent and outage (usually an expired token) |
| other HTTP 4xx | throws `BAKONG_HTTP_<n>`: permanent |
| HTTP 5xx, timeout, network error | throws: outage |
| anything else (other codes, bad shape, not JSON) | throws `BAKONG_INVALID_RESPONSE`: decides nothing |

- A thrown error becomes `503` for the passenger and **never** changes a payment.
- `permanent: true`: retrying soon won't help, so the background job waits the longest backoff. `outage: true`: Bakong is down or refusing every request, so the job stops checking for the rest of the run. Neither: normal exponential backoff.
- What a `PAID` answer must still pass (in `services/verification.service.js`, not here): the amount and currency must equal the stored ones (otherwise flagged for reconciliation, never `PAID`); the transaction hash must not be recorded on another payment (unique key); the payment must still be `PENDING` or `EXPIRED`. The md5 sent is the stored md5 of that payment attempt, so the answer belongs to that attempt.
- Never log the md5, the token or the transaction hash here. The payer's account and the description are not returned.

## Legacy MOCK rows

`provider ENUM('MOCK','BAKONG')` keeps `MOCK` only for rows stored before the mock was removed. Such a row is never sent to Bakong, never listed by the job, and a pending one is replaced (expired) on the next `POST /api/payments`.

Official Bakong documents (National Bank of Cambodia):
- [Bakong / KHQR documentation](https://bakong.nbc.gov.kh/en/)
- [QR Payment Integration guide (PDF)](https://bakong.nbc.gov.kh/en/download/QR%20Payment%20Integration.pdf)
- [Open API, SIT (testing)](https://sit-api-bakong.nbc.org.kh/) · [Open API, production](https://api-bakong.nbc.gov.kh/)
