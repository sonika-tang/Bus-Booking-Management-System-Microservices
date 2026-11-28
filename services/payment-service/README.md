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
│   ├── routes/        index.js                                     TODO: add payment routes (incl. the mock-pay guard)
│   ├── controllers/   health.controller.js                         TODO: add your controllers
│   ├── services/      payment logic + verification                 TODO: create (keep verification separate)
│   ├── providers/     mock and Bakong adapters                     TODO: create (interface in its README)
│   ├── clients/       calls to Booking                             TODO: create (on utils/httpClient.js)
│   ├── models/        SQL on payment_db                            TODO: create
│   ├── middleware/    request ID, logging, auth, errors            shared
│   ├── utils/         AppError, logger, metrics, httpClient        shared
│   └── app.js, server.js                                           shared
├── tests/             template.test.js (shared)                    TODO: add one test file per feature
├── db/init/           001_init.sql                                 TODO: payments table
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

## Tasks (P1 first, mock before Bakong)

- [ ] `payments` table (it also needs `md5`, `needs_reconciliation` and `booking_notified`)
- [ ] Clients for Booking's two internal endpoints (`GET /internal/bookings/:bookingId`, `POST .../payment-result`) in `src/clients/`
- [ ] **Mock provider** (`providers/mock.provider.js`): build it first, so the full flow works on Day 3 without Bakong
- [ ] `POST /api/payments`: the 5 steps in the contract (owner check, payable, amount from the booking, expiry, no duplicates)
- [ ] `GET /api/payments/:paymentId`, `POST .../check` (in a separate verification service), `POST .../mock-pay`
- [ ] Metrics `payments_total`, `payment_provider_requests_total` and `payment_provider_request_duration_seconds`
- [ ] Tests and Postman requests (folder "04 Payment")
- [ ] **Bakong:** request SIT access **on Day 1**. Implement `bakong.provider.js` only if access arrives by the end of Day 2.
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
