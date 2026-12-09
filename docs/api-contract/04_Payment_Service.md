# Payment Service — Bakong KHQR

| | |
|---|---|
| **Owner** | Member 4 — Kem Veysean |
| **Port** | 3004 |
| **Database** | `payment_db` |
| **Gateway prefix** | `/api/payments/` |
| **Calls** | Booking, Bakong Open API |
| **Called by** | No other service |

Shared rules are in [00_Common.md](00_Common.md).

**Owns:** payment attempts, KHQR data and MD5 hashes, and payment status.

## Endpoints

| Method | Path | Auth | P | Purpose |
|---|---|---|---|---|
| POST | `/api/payments` | PASSENGER | P1 | Create a payment attempt and return the KHQR |
| GET | `/api/payments/:paymentId` | Owner or ADMIN | P1 | Stored status (doesn't call Bakong) |
| POST | `/api/payments/:paymentId/check` | Owner | P1 | Check with Bakong now, and confirm the booking if paid |

There is no `mock-pay` endpoint: the mock provider was removed, and a payment is paid only in a real (SIT or production) Bakong banking app. `POST /api/payments/:paymentId/mock-pay` answers `404 NOT_FOUND` like any unknown route.
| GET | `/api/payments?bookingId=` | Owner or ADMIN | P2 | Payments for a booking |

## Create payment

**Request:** `{ "bookingId": "c1d2..." }`
**Response:** `201` with the Payment object, or `200` with the existing one (step 5). Only `bookingId` is read from the body.

1. **Get the booking** from Booking with `GET /internal/bookings/:bookingId`. Its `userId` must match the token's `sub`, or the response is `404`.
2. **Check it can be paid.** The booking must be `PENDING_PAYMENT` with an unexpired hold, or the response is `409 BOOKING_NOT_PAYABLE`. The hold is checked again just before the QR is made; if it has run out by then, the response is also `409` and no payment is stored.
3. **Take the amount from the booking.** `amount` and `currency` come from the booking, **never from the client**.
4. **End the QR before the hold, at most 10 minutes.** `expiresAt` is `PAYMENT_QR_HOLD_BUFFER_SECONDS` (default 60) before the booking's `holdExpiresAt`, or 10 minutes after the payment is created if that is earlier. The buffer lets a payment made at the last moment be seen, and dated (`paidAt`), before the hold ends. With less than the buffer left on the hold, the response is `409 BOOKING_NOT_PAYABLE`. NBC requires that "the QR code time-out shall not exceed 10 mins". The KHQR carries the same expiry.
5. **Don't create duplicates.** If an unexpired `PENDING` payment already exists for this booking, return it (`200`). The database enforces this for simultaneous requests. A pending legacy `MOCK` payment (stored before the mock provider was removed) is not returned: it becomes `EXPIRED` and a new `BAKONG` payment is created (`201`).

If the booking already has a `PAID` payment, the response is `409 BOOKING_NOT_PAYABLE`, even when Booking hasn't been told about it yet. The passenger must not be charged twice.

| Situation | Response |
|---|---|
| `bookingId` is missing or isn't a UUID | `400 VALIDATION_ERROR` |
| The booking doesn't exist or belongs to someone else | `404 NOT_FOUND` |
| Not pending, hold expired, or already paid | `409 BOOKING_NOT_PAYABLE` |
| Booking is down or returns invalid data | `503 DEPENDENCY_UNAVAILABLE` |

## Payment object

```json
{
  "paymentId": "9a8b7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d",
  "paymentReference": "PAY-K7Q2M9XD",
  "bookingId": "c1d2...",
  "bookingReference": "BK-7F3K9Q",
  "amount": 100000,
  "currency": "KHR",
  "status": "PENDING",
  "provider": "BAKONG",
  "qrString": "00020101021229...6304ABCD",
  "qrImage": "data:image/png;base64,...",
  "expiresAt": "2026-12-01T02:20:00.000Z",
  "paidAt": null,
  "createdAt": "2026-12-01T02:16:10.000Z"
}
```

- `qrString` is a dynamic KHQR (EMVCo) string; `qrImage` is a PNG of it.
- `provider` is always `"BAKONG"` for new payments (`"MOCK"` only on legacy rows created before the mock was removed).
- Times keep milliseconds, so `expiresAt` is exactly `PAYMENT_QR_HOLD_BUFFER_SECONDS` before the booking's `holdExpiresAt` (unless `PAYMENT_QR_EXPIRY_MINUTES`, default 10, ends it earlier). A QR never lives longer than 10 minutes.

The response from `check` also includes `bookingNotified` (`true` once Booking has answered for this payment) and `bookingStatus`: `"CONFIRMED"` once Booking accepted this payment, otherwise `null`.

## Check payment

The client calls this about every 5 seconds until the status is `PAID`, `FAILED` or `EXPIRED`.

1. **Ask Bakong:** call `checkStatus(md5)` through the adapter, with the stored md5 of this payment attempt. A legacy `MOCK` payment is never sent to Bakong; its stored state is returned.
2. **Paid with the correct amount and currency:**
   1. Mark the payment `PAID`.
   2. Call Booking with `POST /internal/bookings/:bookingId/payment-result`.
   3. Return `bookingStatus` in the response.
3. **`NOT_FOUND`:** the payment stays `PENDING`. Once `expiresAt` passes, it becomes `EXPIRED`.
4. **Booking returns `409`** (a late payment): set `needsReconciliation = true` and log a `warn`.
5. **Booking can't be reached:** set `bookingNotified = false`. The next `check` retries the notification.
6. **`FAILED`, or the wrong amount or currency:** a `PENDING` payment becomes `FAILED`; an `EXPIRED` one stays `EXPIRED`. A wrong amount is real money received: log a `warn`, and staff refund it by hand.

- No body is read. `404` for a payment that isn't the passenger's; `503 DEPENDENCY_UNAVAILABLE` if Bakong fails, times out, rate-limits (`429`), refuses the token or answers something unexpected (nothing changes).
- A `PAID` payment is never checked with the provider again.
- At most one provider call per payment every `PAYMENT_PROVIDER_MIN_CHECK_SECONDS` (default 3). A check inside that window returns the stored payment.
- A background job does the same check for payments nobody is polling, until `PAYMENT_LATE_CHECK_MINUTES` after `expiresAt`, and retries telling Booking, with backoff.

**Wrong amount or currency:** Bakong reports a success whose amount or currency differs from the stored one: the payment is never `PAID`; a `PENDING` one becomes `FAILED` (an `EXPIRED` one stays `EXPIRED`) with `needsReconciliation = true`, and Booking is not told.

## Statuses

`PENDING` → `PAID`, `FAILED` (Bakong reports a failure or the amount doesn't match) or `EXPIRED`.

Each booking can have at most one `PENDING` payment. It can have more than one `PAID` payment: if the passenger pays an old QR and then a new one, both are real money and both are recorded. Every `PAID` payment after the first gets `needsReconciliation = true`, and staff refund it by hand. The same bank transaction is never recorded twice.

## Adapter (Bakong only)

```text
createQr({ amount, currency, billNumber, expiresAt }) -> { qrString, md5 }
checkStatus(md5) -> { result: "PAID", amount, currency, transactionHash, paidAt? } | { result: "NOT_FOUND" | "FAILED" }
```

- Bakong KHQR is the only provider. There is no mock and no fallback: the service refuses to start without its `BAKONG_*` settings.
- `createQr` uses the official KHQR SDK (`bakong-khqr`) without a network call: an individual account (`BAKONG_ACCOUNT_TYPE=individual`, KHQR tag 29) or a merchant account (`merchant`, tag 30, with `BAKONG_MERCHANT_ID` and `BAKONG_ACQUIRING_BANK`). Amount in whole riel, currency KHR, the payment reference as bill number, and an expiry timestamp (milliseconds).
- `md5` is the MD5 of the exact QR string; the service recomputes it and refuses a mismatch.
- The QR contains its creation time, so building it again gives a different MD5. The QR and its MD5 are stored once and never regenerated.

**Bakong check API (for #9, from the NBC QR Payment Integration guide and Open API document):** `POST {BAKONG_API_URL}/v1/check_transaction_by_md5`, headers `Authorization: Bearer <token>` and `Content-Type: application/json`, body `{ "md5": "..." }`. SIT: `https://sit-api-bakong.nbc.org.kh`; production: `https://api-bakong.nbc.gov.kh`.

- `responseCode: 0` with `data { hash, fromAccountId, toAccountId, currency, amount, description }` is a success. `hash` is the transaction hash.
- `responseCode: 1`, `data: null`, by `errorCode`: `1` not found (not paid yet) → `NOT_FOUND`; `3` failed → `FAILED`. The guide's older sample answers a failed transaction with `errorCode: 1` and the message "Transaction failed.": only that exact message is `FAILED`, so a payment is never marked `FAILED` by mistake.
- Other `errorCode`s are errors (`503`, nothing changes): `2` static QR, `5` missing fields, `6` unauthorized, `9` Bakong cannot connect, `10` not registered. HTTP `429` (rate limited), `401`/`403`, other `4xx`/`5xx`, timeouts and anything undocumented are errors too.
- Payment time: when the answer has `acknowledgedDateMs` (else `createdDateMs`), not in the future, that is `paidAt`; otherwise the time the success was first seen.
- `amount` is a float: compare it with the stored amount as a number, and `currency` with the stored currency.
- The NBC sample shows `toAccountId: "bridge_account@devb"`, not the merchant's account. Check what `toAccountId` contains with SIT credentials before requiring it to equal `BAKONG_ACCOUNT_ID`.
- The token expires after 90 days; NBC emails a reminder 3 days before.

## Security

- `BAKONG_API_TOKEN` lives in environment variables only. It never goes into Git, logs or responses.
- The MD5 hash is stored in the database but never returned to the client.
- A QR scan or a screenshot is never proof of payment. Only a verified result from the provider counts.

## Metrics

| Metric | Labels |
|---|---|
| `payments_total` | `status`, `provider` |
| `payment_provider_requests_total` | `provider`, `result` |
| `payment_provider_request_duration_seconds` | `provider` |

## Environment variables

`BOOKING_SERVICE_URL`, `BAKONG_API_URL` (https), `BAKONG_API_TOKEN`, `BAKONG_ACCOUNT_ID`, `BAKONG_MERCHANT_NAME` (at most 25 characters), `BAKONG_MERCHANT_CITY` (at most 15), `CURRENCY=KHR`, plus the shared variables. `BAKONG_ACCOUNT_TYPE` (`individual`, default, or `merchant`); with `merchant`, also `BAKONG_MERCHANT_ID` and `BAKONG_ACQUIRING_BANK` (at most 32 characters each).

Optional, with defaults: `PAYMENT_QR_EXPIRY_MINUTES=10` (1 to 10), `PAYMENT_PROVIDER_MIN_CHECK_SECONDS=3`, `PAYMENT_JOB_INTERVAL_SECONDS=30`, `PAYMENT_JOB_BATCH_SIZE=20`, `PAYMENT_LATE_CHECK_MINUTES=15`, `PAYMENT_RETRY_MAX_SECONDS=3600`.

The service refuses to start if any required `BAKONG_*` variable is missing or invalid. `PAYMENT_PROVIDER` was removed: any value other than `bakong` (for example a leftover `mock`) stops the service at startup.
