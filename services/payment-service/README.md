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

4. Import [payment.postman_collection.json](../../postman/payment.postman_collection.json), set `passengerToken`, and run the requests in order. To scan the QR, paste `qrImage` into a browser's address bar.

## Notes

- **`npm audit`** reports `axios`, which `bakong-khqr` uses only in its deep-link and account-check helpers. This service doesn't call them.
- **SQL:** use `pool.execute` in `models/`. With `pool.query`, a failed statement would put the MD5 in the logs.
- **Existing volume:** `db/init` runs only on an empty one. Reset it, or apply the file by hand (see [db/README.md](db/README.md)).

## Tasks (P1 first, mock before Bakong)

- [x] `payments` table (with `md5`, `needs_reconciliation` and `booking_notified`)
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
- `BAKONG_API_TOKEN` and the account ID live in `.env` only. Never put them in Git, logs, responses or screenshots.
- Mock payments are always labelled (`provider: "MOCK"`, `MOCK-KHQR|...`). Say so openly in the demo and the report.
- `mock-pay` must answer `404` when `PAYMENT_PROVIDER=bakong`. Add that guard to the route, with a test.
- With `PAYMENT_PROVIDER=bakong`, the service must refuse to start if a Bakong setting is missing. Add the check in `config/index.js`.

## Done when

The mock flow `create → mock-pay → check` gives a `PAID` payment and a `CONFIRMED` booking, a late payment sets `needsReconciliation`, the tests pass, the Postman folder is complete, and `/health/payment` returns 200 in Docker Compose.
