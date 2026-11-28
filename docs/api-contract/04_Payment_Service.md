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
| POST | `/api/payments/:paymentId/check` | Owner | P1 | Check with Bakong or the mock now, and confirm the booking if paid |
| POST | `/api/payments/:paymentId/mock-pay` | Owner | P1 | **Mock only:** simulates the passenger paying. Returns `404` when `PAYMENT_PROVIDER=bakong`. |
| GET | `/api/payments?bookingId=` | Owner or ADMIN | P2 | Payments for a booking |

## Create payment

**Request:** `{ "bookingId": "c1d2..." }`
**Response:** `201` with the Payment object.

1. **Get the booking** from Booking with `GET /internal/bookings/:bookingId`. Its `userId` must match the token's `sub`, or the response is `404`.
2. **Check it can be paid.** The booking must be `PENDING_PAYMENT` with an unexpired hold, or the response is `409 BOOKING_NOT_PAYABLE`.
3. **Take the amount from the booking.** `amount` and `currency` come from the booking, **never from the client**.
4. **Match the expiry to the hold.** `expiresAt` is the booking's `holdExpiresAt`.
5. **Don't create duplicates.** If an unexpired `PENDING` payment already exists for this booking, return it (`200`).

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
  "provider": "MOCK",
  "qrString": "MOCK-KHQR|PAY-K7Q2M9XD|100000|KHR",
  "qrImage": "data:image/png;base64,...",
  "expiresAt": "2026-12-01T02:20:00Z",
  "paidAt": null,
  "createdAt": "2026-12-01T02:16:10Z"
}
```

The response from `check` also includes `bookingStatus`, for example `"CONFIRMED"`.

## Check payment

The client calls this about every 5 seconds until the status is `PAID`, `FAILED` or `EXPIRED`.

1. **Ask the provider:** call `checkStatus(md5)` through the adapter.
2. **Paid with the correct amount and currency:**
   1. Mark the payment `PAID`.
   2. Call Booking with `POST /internal/bookings/:bookingId/payment-result`.
   3. Return `bookingStatus` in the response.
3. **`NOT_FOUND`:** the payment stays `PENDING`. Once `expiresAt` passes, it becomes `EXPIRED`.
4. **Booking returns `409`** (a late payment): set `needsReconciliation = true` and log a `warn`.
5. **Booking can't be reached:** set `bookingNotified = false`. The next `check` retries the notification.

## Statuses

`PENDING` → `PAID`, `FAILED` (Bakong reports a failure or the amount doesn't match) or `EXPIRED`.

Each booking can have at most one `PENDING` payment and one `PAID` payment.

## Adapter (`PAYMENT_PROVIDER=mock|bakong`)

```text
createQr({ amount, currency, billNumber, expiresAt }) -> { qrString, md5 }
checkStatus(md5) -> { result: "PAID" | "NOT_FOUND" | "FAILED", amount, currency, transactionHash, paidAt }
```

- **bakong:** uses the official KHQR SDK to create the QR, and the Bakong Open API "check transaction by MD5" call to check it. Exact paths are in the official NBC documentation.
- **mock:**
  - `qrString` starts with `MOCK-KHQR`.
  - `checkStatus` returns `PAID` only after `mock-pay` has been called.
  - Every response says `"provider": "MOCK"`.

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

`BOOKING_SERVICE_URL`, `PAYMENT_PROVIDER`, `BAKONG_API_URL`, `BAKONG_API_TOKEN`, `BAKONG_ACCOUNT_ID`, `CURRENCY=KHR`, plus the shared variables.
