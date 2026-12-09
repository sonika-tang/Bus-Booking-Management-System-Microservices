# Payment Service: Bakong KHQR

| | |
|---|---|
| **Owner** | Member 4, Kem Veysean |
| **Port** | 3004 |
| **Database** | `payment_db` |
| **Contract** | [04_Payment_Service.md](../../docs/api-contract/04_Payment_Service.md) |

**Owns:** payment attempts, payment references, KHQR data and MD5 hashes, verification results and expiry.

**Doesn't own:** booking status or seats. It tells Booking about a verified payment through Booking's API.

**Calls:** Booking, and the Bakong Open API (the only payment provider: there is no mock). **Called by:** nothing.

## Folder structure

The four responsibilities live in separate places on purpose:

```text
payment-service/
├── src/
│   ├── config/        index.js (settings), env.js, db.js           provided
│   ├── routes/        payment.routes.js (create, read, check)
│   ├── controllers/   payment.controller.js, health.controller.js
│   ├── services/      payment.service.js (create, read, who may see a payment),
│   │                  verification.service.js (check, the only code that records PAID),
│   │                  background.service.js (the job's rules)
│   ├── providers/     Bakong adapter: createQr (KHQR), checkStatus (Open API)
│   ├── clients/       booking.client.js: getBooking, postPaymentResult
│   ├── models/        payment.model.js, SQL on payment_db
│   ├── jobs/          index.js: runs the background check every PAYMENT_JOB_INTERVAL_SECONDS
│   ├── middleware/    request ID, logging, auth, errors            shared
│   ├── utils/         AppError, logger, metrics, httpClient        shared; serviceMetrics.js, clock.js (payment)
│   └── app.js, server.js                                           shared
├── tests/             one file per feature; fixtures/booking.js stands in for Booking, fixtures/bakong.js
│                      for the Bakong Open API (fetch stub: tests never call Bakong);
│                      integration/ needs a real MySQL (not run by npm test)
├── db/init/           001_init.sql (payments table), 002_payment_checks.sql (job columns)
└── Dockerfile, package.json                                        provided
```

## Setup: Bakong is required

Bakong KHQR is the only payment provider. There is no mock, no fallback and no way to fake a payment: the service **refuses to start** without valid Bakong settings, and a payment is `PAID` only after Bakong confirms it. Set these in the root `.env` (see [.env.example](../../.env.example)):

| Variable | Development and testing (SIT) | Production |
|---|---|---|
| `BAKONG_API_URL` | `https://sit-api-bakong.nbc.org.kh` | `https://api-bakong.nbc.gov.kh`, on the production host only |
| `BAKONG_API_TOKEN` | a SIT token | the production token: never on a laptop, never in Git |
| `BAKONG_ACCOUNT_TYPE` | `individual` (default) or `merchant` | the type of the registered receiving account |
| `BAKONG_ACCOUNT_ID` | a SIT account, `name@bank` | the receiving account |
| `BAKONG_MERCHANT_NAME`, `BAKONG_MERCHANT_CITY` | ≤ 25 and ≤ 15 characters | same |
| `BAKONG_MERCHANT_ID`, `BAKONG_ACQUIRING_BANK` | merchant type only (≤ 32 characters each) | same |
| `PAYMENT_QR_EXPIRY_MINUTES` | optional, 1–10 (default 10) | same |
| `PAYMENT_QR_HOLD_BUFFER_SECONDS` | optional, 0–120 (default 60) | same |

- The token comes from the NBC Open API site (register, then verify by email) and expires after **90 days**.
- `BAKONG_API_URL` must be `https` (plain `http` only for `localhost`, for a local stub), without credentials in it. The startup log names the environment (`sit`, `production` or `custom`), never the token.
- **`PAYMENT_PROVIDER` was removed.** An old `.env` with `PAYMENT_PROVIDER=mock` stops the service with `PAYMENT_PROVIDER is no longer supported`: delete the line and set the `BAKONG_*` values (SIT). This is on purpose, so nobody who expects fake payments is silently switched to real Bakong.
- **Testing without real payments:** the unit and integration tests stub `fetch` (`tests/fixtures/bakong.js`) and never reach Bakong. Manual end-to-end testing uses **SIT** with SIT test accounts only; never production credentials, never real money.

## Run and test

```bash
npm test && npm run lint     # in this folder, after `npm install` at the repo root; no database, no Bakong needed
npm run test:integration     # real MySQL: a throwaway database only (see below)

# from the repo root
docker compose up --build -d payment-service
docker compose logs -f payment-service
curl http://localhost:8080/health/payment
```

**Integration tests** (`tests/integration/`) run the SQL on a real MySQL. They **drop and recreate** the `payments` table, so never point them at `payment_db` (they refuse to run on it). Start a throwaway MySQL, removed afterwards (`--tmpfs`: nothing is kept on disk):

```bash
docker run --rm -d --name payment-it-mysql -e MYSQL_ROOT_PASSWORD=it-root -e MYSQL_DATABASE=payment_it \
  -e MYSQL_USER=it -e MYSQL_PASSWORD=it-pass -p 127.0.0.1:3399:3306 --tmpfs /var/lib/mysql mysql:8.4
# wait ~20 s for MySQL to start, then, in this folder:
PAYMENT_IT_DB_HOST=127.0.0.1 PAYMENT_IT_DB_PORT=3399 PAYMENT_IT_DB_NAME=payment_it \
  PAYMENT_IT_DB_USER=it PAYMENT_IT_DB_PASSWORD=it-pass npm run test:integration
docker rm -f payment-it-mysql
```

In Git Bash, put `MSYS_NO_PATHCONV=1` before `docker run`. Without the `PAYMENT_IT_DB_*` variables the tests are skipped.

## Try it without Booking

`tests/fixtures/booking.js` stands in for Booking: any booking ID is a pending 100-riel booking with a 5-minute hold, and it confirms the first payment it is told about. You need a `payment_db` with `db/init/001_init.sql` and `002_payment_checks.sql` loaded. The dev override publishes one on port 3310.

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

   Also set the `BAKONG_*` variables (SIT) before starting: the service does not start without them.

3. In a third terminal, make a token for the stand-in's passenger:

   ```powershell
   $env:JWT_SECRET = 'local-test-secret'
   node scripts/dev-token.js PASSENGER 3f6c1a52-8d0e-4b7a-9c41-5e2f7d8a9b10
   ```

4. Import [payment.postman_collection.json](../../postman/payment.postman_collection.json), set `passengerToken` and `useBookingStandIn` = `true`, and run the collection. Each run uses a new booking ID, so it can be run again. To scan the QR with a SIT banking app, paste `qrImage` into a browser's address bar.

   With the whole stack running (`docker compose up`), keep `useBookingStandIn` = `false` and use a real passenger's token: each run finds a trip, books a free seat, creates the KHQR payment, checks it (`PENDING` until it is paid in a SIT banking app), and cancels the booking at the end to free the seat. To see `PAID`, pay the QR in the SIT app, then send `Check payment` again.

## Verification and booking confirmation (#9)

`POST /api/payments/:paymentId/check` (`verification.service.js`) is the only way a payment becomes `PAID`:

1. A `PENDING` or `EXPIRED` `BAKONG` payment is checked with Bakong (`checkStatus(md5)`, the stored md5 of that payment attempt), at most once per `PAYMENT_PROVIDER_MIN_CHECK_SECONDS` across all requests, the job and every replica (`provider_checked_at`). Inside that window the stored payment is returned.
2. `PAID` with the stored amount and currency: `recordVerifiedPayment` (locked, idempotent; a transaction hash already recorded on another payment is refused by the unique key). Provider `FAILED` (Bakong `errorCode 3`): a `PENDING` payment becomes `FAILED`. Wrong amount or currency: never `PAID`; a `PENDING` payment becomes `FAILED` (an `EXPIRED` one stays `EXPIRED`) and `needs_reconciliation` is set for a refund by hand. `NOT_FOUND`: `EXPIRED` once `expiresAt` has passed.
3. A `PAID` payment Booking hasn't answered for yet: `postPaymentResult` sends the 7 contract fields. `200 CONFIRMED` sets `booking_notified`; `409` sets `booking_notified` and `needs_reconciliation` (staff refund it); Booking down or busy leaves it for the next check or the job.
4. Bakong down, timed out, rate-limiting (`429`), refusing the token (`401`, `errorCode 6`) or answering something unexpected: `503 DEPENDENCY_UNAVAILABLE`, nothing changes.

The network calls never run while the booking's payments are locked. Every change is a conditional `UPDATE`, so two checks at once, or two replicas, record a payment and tell Booking at most once each (Booking also answers `200` again for the same payment).

**Workflow:** `POST /api/payments` → the passenger scans the KHQR in a bank app → the frontend calls `POST .../check` about every 5 seconds → `PAID`. Without polling, the background job finds it.

## Background job

`src/jobs/index.js` runs `background.service.js` every `PAYMENT_JOB_INTERVAL_SECONDS` (one run at a time; the next run is scheduled when the last one ends). It stops with the service.

| Group | Takes | Does |
|---|---|---|
| verify | `BAKONG` payments, not flagged: every `PENDING` one however old (until a provider answer settles it), and `EXPIRED` ones until `PAYMENT_LATE_CHECK_MINUTES` after `expiresAt` | the same check as `POST .../check` |
| notify | `PAID`, Booking not told yet, not flagged | tells Booking again |

- At most `PAYMENT_JOB_BATCH_SIZE` payments per group per run, oldest first.
- Each payment is claimed first (`next_attempt_at` set 2 minutes ahead), so two replicas never take the same one. A replica that dies mid-run releases it when the lease runs out.
- **Retry and backoff:** after a failure, `job_attempts` goes up and the payment waits `PAYMENT_JOB_INTERVAL_SECONDS × 2^(attempts−1)`, at most `PAYMENT_RETRY_MAX_SECONDS`. A permanent error (Bakong HTTP `4xx` except `429`, `errorCode` 2, 5, 6 or 10, missing configuration, Booking answering `400`/`403`/`404`) waits the maximum at once. A success sets `job_attempts` back to 0.
- If Bakong is down or refusing every request (timeout, network, `5xx`, `429`, `401`/`403`, `errorCode` 6, 9 or 10), the rest of the verify group waits for the next run; the same for Booking and the notify group.
- Which provider errors are permanent or an outage is decided by the provider itself (`permanent` and `outage` on its errors, see [providers/README.md](src/providers/README.md)), never by the job.
- **Reconciliation:** `needs_reconciliation = TRUE` marks real money that must be refunded by hand (a second `PAID` payment for a booking, one Booking refused, or a wrong amount or currency). Neither the job nor `POST .../check` checks them again or sends them to Booking. Find them with `SELECT payment_id, booking_id, amount, paid_at FROM payments WHERE needs_reconciliation = TRUE;`.

## Notes

- **`axios`:** `bakong-khqr` asks for `axios@^0.24`, which has known vulnerabilities. The `overrides` entry in `package.json` gives it `axios@^1.22.0` instead; the SDK only calls `axios.post` (in its deep-link and account-check helpers, which this service doesn't use). Check with `npm ls axios` and `npm audit`.
- **SQL:** use `pool.execute` in `models/`. With `pool.query`, a failed statement would put the MD5 in the logs.
- **Existing volume:** `db/init` runs only on an empty one. Reset it, or apply the file by hand (see [db/README.md](db/README.md)). A `payment_db` created from an earlier version of this branch keeps its data with:

  ```sql
  ALTER TABLE payments DROP INDEX uq_payments_paid_booking, DROP COLUMN paid_booking_id,
    ADD UNIQUE KEY uq_payments_transaction (transaction_hash);
  ```

  Then apply `002_payment_checks.sql` **once** (#9; a second run fails with `Duplicate column name` and changes nothing). From the repo root, keeping the data (never `docker compose down -v`):

  ```bash
  docker compose exec -T payment-db sh -c 'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"' \
    < services/payment-service/db/init/002_payment_checks.sql
  docker compose exec payment-db sh -c 'mysql -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE" -e "SHOW COLUMNS FROM payments LIKE \"%_at\"; SHOW INDEX FROM payments"'
  docker compose up -d --build payment-service
  ```

  Applied when `provider_checked_at` and `next_attempt_at` are listed, with indexes `idx_payments_status_expires` and `idx_payments_unnotified`. Until then the new code fails with `Unknown column` on every check. To tell which schema a volume has: `paid_booking_id` in `SHOW COLUMNS` means the README upgrade above is needed first.

- **More than one `PAID` payment per booking is allowed.** A passenger can pay an old QR at the last second and then a new one: both are real money, so both are recorded. `recordVerifiedPayment` (in `verification.service.js`) locks the booking's payments, never overwrites a `PAID` one, records a transaction hash only once, and sets `needs_reconciliation` on every extra `PAID` payment. Staff refund it by hand.
- **Creating a payment** runs in one transaction that locks the booking's payments, so it can't race a confirmation. The hold is checked again just before the QR is made: if it has run out, the answer is `409 BOOKING_NOT_PAYABLE` and nothing is stored.
- **QR lifetime:** at most `PAYMENT_QR_EXPIRY_MINUTES` (default 10, the NBC maximum). The QR ends `PAYMENT_QR_HOLD_BUFFER_SECONDS` (default 60) before the hold, so a last-moment payment is seen and dated before the hold ends (with the default 5-minute hold, the QR lives 4 minutes); with a longer hold it expires that many minutes after creation, and the next `POST /api/payments` makes a new one.
- **Bakong token lifetime:** 90 days. NBC emails a reminder 3 days before; renew it on the Bakong Open API site and update `.env`.
- **Legacy `MOCK` rows:** the database enum keeps `MOCK` for payments stored before the mock provider was removed (no migration). Such a row is never sent to Bakong or listed by the job; a pending one is never returned by `POST /api/payments`: it is marked `EXPIRED` (kept as history) and a `BAKONG` one is made.
- **Metrics** (`utils/serviceMetrics.js`, on `/metrics`): `payments_total{status,provider}` counts committed status changes (`PENDING` = created); `payment_provider_requests_total{provider,result}` counts provider checks (`PAID`, `NOT_FOUND`, `FAILED`, `error`, `invalid`); `payment_provider_request_duration_seconds{provider}`. Labels never hold an ID, md5, hash or token.
- **Logs** never contain the token, an md5 or a transaction hash. A Bakong error is logged by its code only (for example `BAKONG_HTTP_401`, `BAKONG_TIMEOUT`).

## Bakong SIT checklist (pending: not tested yet)

Needs SIT credentials from NBC (`BAKONG_API_URL=https://sit-api-bakong.nbc.org.kh`, a SIT token and account). Never the production URL or token, and no real money. Set them in `.env` only (no `PAYMENT_PROVIDER` line), then:

- [ ] The service starts and logs `bakongEnvironment: "sit"`; `POST /api/payments` returns a `BAKONG` payment with a dynamic KHQR (amount, `expiresAt`).
- [ ] Which account type the SIT account is (`individual` or `merchant`); for `merchant`, the merchant ID and acquiring bank from the bank.
- [ ] A bank app (SIT) scans the QR and shows the merchant name, city and amount from `.env` and Booking.
- [ ] Unpaid: `check` stays `PENDING` (`NOT_FOUND`), then `EXPIRED` after `expiresAt`.
- [ ] Paid: `check` gives `PAID` and a `CONFIRMED` booking. Note what `data.hash`, `toAccountId`, `amount` and `currency` look like (not in the logs).
- [ ] `toAccountId`: does it equal `BAKONG_ACCOUNT_ID`, or a bridge account as in the NBC sample? Only then decide whether to require it.
- [ ] Do the answers include `createdDateMs` / `acknowledgedDateMs`? If so `paidAt` is Bakong's time; otherwise the time of the check.
- [ ] Not found: the guide shows HTTP 200 with `responseCode: 1`, `errorCode: 1`, handled as `NOT_FOUND`. If SIT answers HTTP 404 instead, `check` gives `503` (`BAKONG_HTTP_404`): the adapter must then be changed.
- [ ] Paying after the QR expired: does Bakong refuse it? If it is paid, the job still finds it for `PAYMENT_LATE_CHECK_MINUTES`.
- [ ] Wrong amount: not possible with a dynamic KHQR in a bank app; covered by unit tests only.
- [ ] An invalid or expired token gives `503` on `check` and `BAKONG_HTTP_401` (or `BAKONG_UNAUTHORIZED`, `errorCode 6`) in the logs, without the token.
- [ ] Rate limits: none are documented; watch for `BAKONG_RATE_LIMITED` (HTTP `429`) with the default settings.
- [ ] Production only: checks are reported (unofficially) to be refused from outside Cambodia; confirm from the production host before going live.

## Limitations

- **Bakong is not tested against SIT yet** (see above): the check is built from the NBC guide's samples and documented error codes only. No live transaction has been verified.
- **No local demo without Bakong.** The mock was removed: a working demo needs SIT credentials and a SIT banking app.
- **Payment time:** Bakong's documented fields have no payment time. `paidAt` is `acknowledgedDateMs` (else `createdDateMs`) when Bakong sends it and it is not in the future, otherwise when the success was first seen.
- **`toAccountId` is not compared** with `BAKONG_ACCOUNT_ID`: the NBC sample shows a bridge account there. The md5 already binds the answer to this QR (and so this account); decide after the SIT test.
- **No automatic refund.** `needs_reconciliation` payments are refunded by hand.
- **The job checks an `EXPIRED` QR only until `PAYMENT_LATE_CHECK_MINUTES` after it expired.** A payment found later needs a manual check (`POST .../check` still works). A `PENDING` payment is never left unchecked: the job keeps it until the provider answers.
- **KHR only.** `CURRENCY` must be `KHR` (whole riel, contract `00_Common.md`); any other value stops the service at startup.

## Tasks (P1 first)

- [x] `payments` table (with `md5`, `needs_reconciliation` and `booking_notified`; several `PAID` payments per booking allowed)
- [x] Recording a verified payment: locked, idempotent, flags an extra `PAID` payment (`recordVerifiedPayment`, called by #9)
- [x] Booking client for `GET /internal/bookings/:bookingId`
- [x] Booking client for `POST .../payment-result` (#9)
- [x] Mock provider removed: Bakong KHQR is the only provider
- [x] `POST /api/payments`: the 5 steps in the contract (owner check, payable, amount from the booking, expiry, no duplicates)
- [x] `GET /api/payments/:paymentId`
- [x] `POST .../check` (in a separate verification service) (#9)
- [x] Background job: late checks and Booking retries, with backoff (#9, `002_payment_checks.sql`)
- [x] Metrics `payments_total`, `payment_provider_requests_total` and `payment_provider_request_duration_seconds` (#9)
- [x] Tests and Postman requests for payment creation
- [x] Tests and Postman requests for verification (#9)
- [x] Bakong provider: KHQR (individual or merchant) and MD5 from the official SDK, checked against the QR string
- [ ] Scan the KHQR with a banking app and check the merchant and amount
- [x] Bakong provider: check a transaction by MD5, every documented error code (#9; from the NBC documents, not tested against SIT yet)
- [ ] Bakong SIT checklist (above)
- [ ] P2: `GET /api/payments?bookingId=`

## Security rules (not optional)

- **Only the verification service marks a payment `PAID`, and only after the provider confirms the matching amount and currency.** A QR scan or a screenshot is never proof.
- The amount always comes from Booking, **never from the client**.
- **`BAKONG_API_TOKEN` is secret.** It lives in `.env` on the server only. Never send it to the frontend or put it in Git, logs, responses or screenshots. A token that ever leaked must be replaced, not only deleted.
- **`BAKONG_ACCOUNT_ID` is not secret.** It is inside every KHQR payload, so anyone who scans a QR can read it, together with the merchant name and city. Keep it in `.env` like the other settings, but it gives no access to the account.
- **There is no way to fake a payment.** The mock provider and `POST .../mock-pay` were removed; that path answers `404` like any unknown route (`tests/payment.routes.verify.test.js`).
- The service refuses to start if a Bakong setting is missing or invalid (`config/index.js`): `BAKONG_API_URL` must be an https URL without credentials (http only for `localhost`), `BAKONG_ACCOUNT_ID` must look like `name@bank` (at most 32 characters), `BAKONG_MERCHANT_NAME` at most 25 characters, `BAKONG_MERCHANT_CITY` at most 15, and the merchant fields are required for `BAKONG_ACCOUNT_TYPE=merchant`. The error names the variable, never its value.
- Use SIT credentials for development. Production credentials belong on the production host only.

## Done when

The Bakong flow `create → pay in a SIT banking app → check` gives a `PAID` payment and a `CONFIRMED` booking (tested with a fetch stub; SIT pending), a late payment sets `needsReconciliation`, the tests pass, the Postman folder is complete, and `/health/payment` returns 200 in Docker Compose.
