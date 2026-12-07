# Payment Service: Bakong KHQR

| | |
|---|---|
| **Owner** | Member 4, Kem Veysean |
| **Port** | 3004 |
| **Database** | `payment_db` |
| **Contract** | [04_Payment_Service.md](../../docs/api-contract/04_Payment_Service.md) |

**Owns:** payment attempts, payment references, KHQR data and MD5 hashes, verification results and expiry.

**Doesn't own:** booking status or seats. It tells Booking about a verified payment through Booking's API.

**Calls:** Booking, and Bakong (or the mock). **Called by:** nothing.

## Folder structure

The four responsibilities live in separate places on purpose:

```text
payment-service/
├── src/
│   ├── config/        index.js (settings), env.js, db.js           provided
│   ├── routes/        payment.routes.js (TODO #9: check, mock-pay guard)
│   ├── controllers/   payment.controller.js, health.controller.js
│   ├── services/      payment.service.js (TODO #9: separate verification service)
│   ├── providers/     mock and Bakong adapters (TODO #9: checkStatus)
│   ├── clients/       booking.client.js (TODO #9: payment-result)
│   ├── models/        payment.model.js, SQL on payment_db
│   ├── middleware/    request ID, logging, auth, errors            shared
│   ├── utils/         AppError, logger, metrics, httpClient        shared
│   └── app.js, server.js                                           shared
├── tests/             one file per feature; fixtures/booking.js stands in for Booking
├── db/init/           001_init.sql, payments table
└── Dockerfile, package.json                                        provided
```

## Run and test

```bash
npm test && npm run lint     # in this folder, after `npm install` at the repo root; no database needed

# from the repo root
docker compose up --build -d payment-service
docker compose logs -f payment-service
curl http://localhost:8080/health/payment
```

## Try it without Booking (until issue #7 is merged)

`tests/fixtures/booking.js` stands in for Booking: any booking ID is a pending 100-riel booking with a 5-minute hold. You need a `payment_db` with `db/init/001_init.sql` loaded. The dev override publishes one on port 3310.

1. In PowerShell, at the repo root, start the stand-in:

   ```powershell
   $env:INTERNAL_API_KEY = 'local-test-key'
   node services/payment-service/tests/fixtures/booking.js
   ```

2. In a second terminal, start Payment. Use your own database password:

   ```powershell
   $env:DB_HOST = '127.0.0.1'; $env:DB_PORT = '3310'; $env:DB_NAME = 'payment_db'
   $env:DB_USER = 'payment_user'; $env:DB_PASSWORD = '<your password>'
   $env:JWT_SECRET = 'local-test-secret'; $env:INTERNAL_API_KEY = 'local-test-key'
   $env:BOOKING_SERVICE_URL = 'http://127.0.0.1:33004'
   npm.cmd --prefix services/payment-service start
   ```

   For a real KHQR, also set `PAYMENT_PROVIDER=bakong` and the five `BAKONG_*` variables before starting.

3. In a third terminal, make a token for the stand-in's passenger:

   ```powershell
   $env:JWT_SECRET = 'local-test-secret'
   node scripts/dev-token.js PASSENGER 3f6c1a52-8d0e-4b7a-9c41-5e2f7d8a9b10
   ```

4. Import [payment.postman_collection.json](../../postman/payment.postman_collection.json), set `passengerToken` and `useBookingStandIn` = `true`, and run the collection. Each run uses a new booking ID, so it can be run again. To scan the QR, paste `qrImage` into a browser's address bar.

   With the whole stack running (`docker compose up`), keep `useBookingStandIn` = `false` and use a real passenger's token: each run finds a trip, books a free seat, pays it, and cancels the booking at the end to free the seat.

## Notes

- **`axios`:** `bakong-khqr` asks for `axios@^0.24`, which has known vulnerabilities. The `overrides` entry in `package.json` gives it `axios@^1.22.0` instead; the SDK only calls `axios.post` (in its deep-link and account-check helpers, which this service doesn't use). Check with `npm ls axios` and `npm audit`.
- **SQL:** use `pool.execute` in `models/`. With `pool.query`, a failed statement would put the MD5 in the logs.
- **Existing volume:** `db/init` runs only on an empty one. Reset it, or apply the file by hand (see [db/README.md](db/README.md)). A `payment_db` created from an earlier version of this branch keeps its data with:

  ```sql
  ALTER TABLE payments DROP INDEX uq_payments_paid_booking, DROP COLUMN paid_booking_id,
    ADD UNIQUE KEY uq_payments_transaction (transaction_hash);
  ```

- **More than one `PAID` payment per booking is allowed.** A passenger can pay an old QR at the last second and then a new one: both are real money, so both are recorded. `recordVerifiedPayment` (in `payment.service.js`, for #9) locks the booking's payments, never overwrites a `PAID` one, records a transaction hash only once, and sets `needs_reconciliation` on every extra `PAID` payment. Staff refund it by hand.
- **Creating a payment** runs in one transaction that locks the booking's payments, so it can't race a confirmation. The hold is checked again just before the QR is made: if it has run out, the answer is `409 BOOKING_NOT_PAYABLE` and nothing is stored.
- **QR lifetime:** at most 10 minutes (NBC rule). With the default 5-minute hold the QR expires with the hold; with a longer hold it expires 10 minutes after creation, and the next `POST /api/payments` makes a new one.
- **Bakong token lifetime:** 90 days. NBC emails a reminder 3 days before; renew it on the Bakong Open API site and update `.env`.
- **Switching provider:** with `PAYMENT_PROVIDER=bakong`, a pending `MOCK` payment is never returned. It is marked `EXPIRED` (kept as history) and a `BAKONG` one is made. A pending `BAKONG` payment is always kept, even in mock mode: it is a real QR.

## Tasks (P1 first, mock before Bakong)

- [x] `payments` table (with `md5`, `needs_reconciliation` and `booking_notified`; several `PAID` payments per booking allowed)
- [x] Recording a verified payment: locked, idempotent, flags an extra `PAID` payment (`recordVerifiedPayment`, called by #9)
- [x] Booking client for `GET /internal/bookings/:bookingId`
- [ ] Booking client for `POST .../payment-result` (#9)
- [x] Mock provider: labelled QR
- [ ] Mock provider: `checkStatus` (#9)
- [x] `POST /api/payments`: the 5 steps in the contract (owner check, payable, amount from the booking, expiry, no duplicates)
- [x] `GET /api/payments/:paymentId`
- [ ] `POST .../check` (in a separate verification service), `POST .../mock-pay` (#9)
- [ ] Metrics `payments_total`, `payment_provider_requests_total` and `payment_provider_request_duration_seconds` (#9)
- [x] Tests and Postman requests for payment creation
- [ ] Tests and Postman requests for verification (#9)
- [x] Bakong provider: KHQR and MD5 from the official SDK
- [ ] Scan the KHQR with a banking app and check the merchant and amount
- [ ] Bakong provider: check a transaction by MD5 (#9)
- [ ] P2: `GET /api/payments?bookingId=`

## Security rules (not optional)

- **Only the verification service marks a payment `PAID`, and only after the provider confirms the matching amount and currency.** A QR scan or a screenshot is never proof.
- The amount always comes from Booking, **never from the client**.
- **`BAKONG_API_TOKEN` is secret.** It lives in `.env` on the server only. Never send it to the frontend or put it in Git, logs, responses or screenshots. A token that ever leaked must be replaced, not only deleted.
- **`BAKONG_ACCOUNT_ID` is not secret.** It is inside every KHQR payload, so anyone who scans a QR can read it, together with the merchant name and city. Keep it in `.env` like the other settings, but it gives no access to the account.
- Mock payments are always labelled (`provider: "MOCK"`, `MOCK-KHQR|...`). Say so openly in the demo and the report.
- `mock-pay` must answer `404` when `PAYMENT_PROVIDER=bakong`. Add that guard to the route, with a test.
- With `PAYMENT_PROVIDER=bakong`, the service refuses to start if a Bakong setting is missing or invalid (`config/index.js`): `BAKONG_API_URL` must be an http(s) URL, `BAKONG_ACCOUNT_ID` must look like `name@bank` (at most 32 characters), `BAKONG_MERCHANT_NAME` at most 25 characters, `BAKONG_MERCHANT_CITY` at most 15. The error names the variable, never its value. In mock mode these settings are neither required nor checked.

## Done when

The mock flow `create → mock-pay → check` gives a `PAID` payment and a `CONFIRMED` booking, a late payment sets `needsReconciliation`, the tests pass, the Postman folder is complete, and `/health/payment` returns 200 in Docker Compose.
