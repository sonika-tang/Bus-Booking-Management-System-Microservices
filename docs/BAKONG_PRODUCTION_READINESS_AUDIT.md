# Bakong Production Readiness Audit (Payment Service, Issue #9)

| | |
|---|---|
| **Date** | 2026-12-09 |
| **Scope** | `services/payment-service`, Docker Compose, `infrastructure/`, root `.env` (names only) |
| **Method** | Read-only inspection of the current code and configuration |
| **Not done** | No Bakong endpoint was called, no QR was generated, no secret value was printed, nothing was changed |

**Summary:** the payment code is **built and unit- and integration-tested**, but it has **never talked to a real Bakong API**, neither SIT nor production. Before the first real-money transaction there are **6 blockers** (section 8). The most urgent are:
- the local `.env` already holds **production** Bakong settings;
- production must be prevented from ever running in mock mode;
- the gateway has no HTTPS;
- the KHQR type (individual vs merchant) must be confirmed for your receiving account.

> **Update (2026-12-09, after this audit): the mock provider was removed.** The sections below describe the code *as audited* and are kept unchanged as a record. What has changed since:
> - **Mock mode no longer exists** (resolves "production must be prevented from ever running in mock mode"). `mock.provider.js`, `POST .../mock-pay` and `PAYMENT_PROVIDER` were removed. Bakong is always required: missing or invalid `BAKONG_*` settings stop the service at startup, and a leftover `PAYMENT_PROVIDER=mock` stops it too. The Compose default `${PAYMENT_PROVIDER:-mock}` is gone.
> - **B-4 (KHQR type):** the code now supports both: `BAKONG_ACCOUNT_TYPE=individual` (default) or `merchant` (with `BAKONG_MERCHANT_ID` and `BAKONG_ACQUIRING_BANK`). Which one your account needs must still be confirmed with the bank/NBC.
> - **V-2 (HTTP 429):** now `BAKONG_RATE_LIMITED`, a temporary outage (exponential backoff, the verify group stops for the run). Bakong `errorCode` 3 is now `FAILED` (it was an invalid answer), and `errorCode` 2, 5, 6, 9 and 10 are classified errors.
> - `BAKONG_API_URL` must be https (http only for localhost); the QR's MD5 is recomputed and checked; `paidAt` uses Bakong's `acknowledgedDateMs` when present.
> - **Still open:** no SIT test yet; the local `.env` still holds production Bakong settings **and** `PAYMENT_PROVIDER=mock` (the payment service now refuses to start with it: switch `.env` to SIT); no HTTPS on the gateway; backups, refund runbook and alerts; the possible Cambodia-only IP restriction for production checks.

---

## 1. Current provider mode

### How the provider is selected (code)

1. `src/config/index.js` reads `PAYMENT_PROVIDER` with `optional('PAYMENT_PROVIDER', 'mock')`. Only `mock` and `bakong` are accepted; any other value stops the service at startup.
2. `src/providers/index.js` exports `bakong.provider.js` when `config.paymentProvider === 'bakong'`, otherwise `mock.provider.js`. This happens once, at startup. Switching needs a restart.
3. `src/routes/payment.routes.js` registers `POST /api/payments/:paymentId/mock-pay` **only** when `PAYMENT_PROVIDER=mock`.
4. In `docker-compose.yml`: `PAYMENT_PROVIDER: ${PAYMENT_PROVIDER:-mock}`. **If the variable is missing from `.env`, the service runs in mock mode.**

### Current mode (observed)

| Where | `PAYMENT_PROVIDER` | Bakong settings present |
|---|---|---|
| Root `.env` | `mock` | All five set (see section 2) |
| Container `bus-booking-payment-service-1` | `mock` | Token and account passed into the container |
| Container `bus-booking-main-test-payment-service-1` | `mock` | None |

**Result:** every running instance is in **mock** mode. No Bakong call can happen in mock mode: `bakong.provider.js` is not even loaded. The local `payments` table is empty, so no live KHQR has been stored.

### How to check the active provider without revealing secrets

| Method | Command | Mock | Bakong |
|---|---|---|---|
| Filtered container env (prints one line only) | `docker inspect <payment container> --format '{{range .Config.Env}}{{println .}}{{end}}' \| grep '^PAYMENT_PROVIDER='` | `PAYMENT_PROVIDER=mock` | `PAYMENT_PROVIDER=bakong` |
| Route probe, no token, no payment made | `curl -s -o /dev/null -w '%{http_code}\n' -X POST http://<gateway>/api/payments/00000000-0000-4000-8000-000000000000/mock-pay` | `401` (route exists, login required) | `404` (route not registered) |
| Any payment response | `provider` field; `qrString` prefix | `MOCK`, `MOCK-KHQR\|...` | `BAKONG`, `000201...` |

⚠️ Never run `docker inspect` or `docker exec ... env` **without** the `grep` filter: the full output includes `BAKONG_API_TOKEN`, `INTERNAL_API_KEY`, `JWT_SECRET` and database passwords.

---

## 2. Environment configuration

Only names, presence and format checks are reported. Values are reported only for non-secret settings.

### Payment provider settings

| Variable | Purpose | Sensitive | Local `.env` |
|---|---|---|---|
| `PAYMENT_PROVIDER` | `mock` or `bakong` | No | Set: `mock` |
| `CURRENCY` | Currency every booking must use | No | Set: `KHR` |
| `BAKONG_API_URL` | Base URL of the Bakong Open API (`/v1/check_transaction_by_md5` is appended) | No | Set: **PRODUCTION host** (see below) |
| `BAKONG_API_TOKEN` | Bearer token for the Open API (expires after 90 days) | **Secret** | Set (JWT-shaped) |
| `BAKONG_ACCOUNT_ID` | Receiving Bakong account inside each KHQR (`name@bank`) | Public (inside every QR) | Set; format valid (`name@bank`, ≤ 32 characters) |
| `BAKONG_MERCHANT_NAME` | Name shown in the bank app | Public | Set; ≤ 25 characters |
| `BAKONG_MERCHANT_CITY` | City shown in the bank app | Public | Set; ≤ 15 characters |
| `PAYMENT_PROVIDER_MIN_CHECK_SECONDS` | At most one provider check per payment per N seconds | No | `3` |
| `PAYMENT_JOB_INTERVAL_SECONDS` | Background job interval; base of the backoff | No | `30` |
| `PAYMENT_JOB_BATCH_SIZE` | Payments per job group per run | No | `20` |
| `PAYMENT_LATE_CHECK_MINUTES` | How long the job keeps checking after a QR expires | No | `15` |
| `PAYMENT_RETRY_MAX_SECONDS` | Backoff cap | No | `3600` |

### Shared settings used by Payment

| Variable | Purpose | Sensitive | Local `.env` |
|---|---|---|---|
| `INTERNAL_API_KEY` | `X-Internal-Key` for Payment → Booking calls | **Secret** | Set, but **still the `.env.example` placeholder** and shorter than 32 characters |
| `JWT_SECRET` | Verifies passenger login tokens | **Secret** | Set, but **still the `.env.example` placeholder** |
| `PAYMENT_DB_USER`, `PAYMENT_DB_PASSWORD` | `payment_db` credentials | Password **secret** | Set; password **still the placeholder** |
| `BOOKING_SERVICE_URL` | Fixed in Compose: `http://booking-service:3003` | No | (Compose) |
| `LOG_LEVEL` | Log level | No | `info` |
| `IMAGE_NAMESPACE`, `IMAGE_TAG` | Registry images on the VM | No | Set |

Placeholder secrets are acceptable on a laptop. They are **not** acceptable on the production VM.

### Configured API base URL

- **Host:** `api-bakong.nbc.gov.kh` (HTTPS, no extra path, no credentials in the URL).
- **Classification: PRODUCTION.** It is NBC's government domain and not the SIT host (`sit-api-bakong.nbc.org.kh`).
- **Inconsistency:** `src/providers/README.md` lists the production host as `api-bakong.nbc.org.kh`. Confirm the correct production host against NBC's current documentation and fix the README.

### Configuration findings

| # | Finding | Risk |
|---|---|---|
| C-1 | **The production URL and production token are in the local development `.env`**, and Compose passes them into the local container's environment (unused in mock mode, but visible with `docker inspect`). Setting `PAYMENT_PROVIDER=bakong` locally would immediately call **production**. | High |
| C-2 | **Mock mode is the default.** If the production `.env` misses `PAYMENT_PROVIDER=bakong`, production runs the mock, and `mock-pay` + `check` confirms bookings **without any money**. Nothing in the code refuses mock mode on a production deployment (`NODE_ENV` is `production` in every environment, so it can't tell the difference). | **Critical** |
| C-3 | `BAKONG_API_URL` validation accepts `http://` as well as `https://`. With `http://` the token would travel unencrypted. | Medium |
| C-4 | Nothing pairs the token with the URL: a SIT token with the production URL, or the reverse, is only detected when Bakong answers `401`. | Medium |
| C-5 | In mock mode, Bakong settings are neither required nor validated. A broken Bakong config is found only after switching to `bakong`. | Low (by design; startup validation catches it then) |

---

## 3. KHQR generation

### Code path

`POST /api/payments` → `payment.controller.createPayment` (reads only `bookingId`) → `payment.service.createPayment`:
1. `getPayableBooking` → `bookingClient.getBooking` → `GET /internal/bookings/:bookingId`.
2. `model.withBookingLock` → `insertPayment` → `provider.createQr` → `tx.insert` → commit → `toPayment`.

| Item | Implementation | Status |
|---|---|---|
| **Merchant account** | `bakong.provider.createQr` builds `new IndividualInfo(BAKONG_ACCOUNT_ID, BAKONG_MERCHANT_NAME, BAKONG_MERCHANT_CITY, {...})` and calls `generateIndividual()` (SDK `bakong-khqr` 1.0.20). **Only the individual KHQR type is supported.** The SDK also offers `MerchantInfo` / `generateMerchant` (extra `merchantID` and `acquiringBank`), which this code does not use. | ⚠️ Confirm your account type |
| **Currency** | `booking.currency` must equal `CURRENCY` (`KHR`); mapped with `khqrData.currency['khr']`. An unsupported currency throws and nothing is stored. | OK |
| **Amount source** | `booking.totalAmount` from Booking only; it must be an integer from 1 to 4 294 967 295. The client's body is ignored. | OK |
| **Expiry** | `expiresAt = min(booking hold, now + 10 min)` (NBC rule). Passed to the SDK as `expirationTimestamp` (milliseconds). The hold is re-checked just before the QR is made. | OK |
| **Bill number** | `PAY-XXXXXXXX` (`payment_reference`, unique). | OK |
| **MD5** | The SDK computes `md5(qr)`. Stored in `payments.md5` (`CHAR(32)`) in the same transaction as the row. Never returned by `toPayment`, never logged. | OK |
| **Intended provider** | `provider: provider.name` is stored with each payment. In Bakong mode a pending `MOCK` payment is expired and replaced; a pending `BAKONG` payment is always reused while unexpired (it may already be paid). | OK |
| **Network** | `createQr` makes no network call; it is safe inside the DB lock. | OK |

**Open question (BLOCKER B-4):** you described a **merchant receiving account**.
- If NBC/your bank requires KHQR **merchant** type (with a merchant ID and an acquiring bank) for that account, the current code generates the wrong QR type. A code change would then be needed (add `MerchantInfo` support and two new settings).
- If the account is used as an individual account ID (`name@bank`), the current code fits.

Confirm with your bank or NBC before the live test.

---

## 4. Payment verification

### Code path

- **Manual:** `POST /api/payments/:paymentId/check` → `verification.checkPayment` → `findAccessiblePayment` (owner) → `refresh` → `verify`.
- **Background:** `jobs/index.js` → `background.runOnce` → claim → `verification.processPayment` → `refresh` → `verify`.

`verify`:
1. Skip if the payment's provider ≠ the active provider.
2. `model.claimProviderCheck` (throttle).
3. `askProvider` → `bakong.checkStatus(md5)`.
4. Decision.

| Check | Implementation | Status |
|---|---|---|
| **URL** | `{BAKONG_API_URL without trailing /}/v1/check_transaction_by_md5`, `POST` | OK (built from the NBC guide) |
| **Authorization** | `Authorization: Bearer <BAKONG_API_TOKEN>`; own `fetch`, never the internal `callService`; `redirect: 'error'`; 5 s timeout. Missing URL or token → `BAKONG_NOT_CONFIGURED`, no request sent. | OK |
| **MD5 request** | Body `{ "md5": "<32 lowercase hex>" }`; the md5 format is checked first (`BAKONG_INVALID_MD5`). | OK |
| **Response parsing** | Only HTTP **200** is read. `responseCode 0` + `data.hash` (string), `data.currency` (string), `data.amount` (finite number) → `PAID`. `responseCode 1`, `errorCode 1`, `data null` → `FAILED` only if the message is exactly `"Transaction failed."`, otherwise `NOT_FOUND`. Anything else → `BAKONG_INVALID_RESPONSE`. | ⚠️ Based on the guide's samples only |
| **Amount** | `status.amount !== row.amount` → `PENDING` becomes `FAILED`, logged for manual refund. A strict comparison of Bakong's number against the stored integer. | OK for KHR; NEEDS TESTING |
| **Currency** | `status.currency !== row.currency`, a case-sensitive string comparison (e.g. `"KHR"`). | NEEDS TESTING (exact casing from production) |
| **Receiving account** | `data.toAccountId` is **not** checked. Acceptable because the md5 identifies a QR that contains your account, but confirm it in SIT. | NEEDS TESTING |
| **Transaction hash** | Must be a non-empty string of ≤ 128 characters (`isValidResult`). Stored in `transaction_hash` (UNIQUE). A duplicate → `DUPLICATE_TRANSACTION`, nothing changes, and the DB error (which contains the hash) is not logged. | OK |
| **Paid time** | Bakong gives none: `paid_at` = the first time the success was seen. | OK (documented) |
| **Error classification** | `bakong.provider.js` sets `permanent` / `outage` on every error (table below). `verification.service` copies them onto the `503`; `background.service` reads only the flags. | OK |
| **Idempotent PAID** | `recordVerifiedPayment` re-reads under the booking lock: `PAID` → `ALREADY_RECORDED`; `markPaid` has `WHERE status IN ('PENDING','EXPIRED')`; `PAID` is never overwritten. A second `PAID` payment for the same booking sets `needs_reconciliation`. | OK |

| Bakong error code | `permanent` | `outage` | Job behaviour |
|---|---|---|---|
| `BAKONG_HTTP_400`, `404`, `429`, other `4xx` | yes | no | Waits 1 h for that payment; continues with the others |
| `BAKONG_HTTP_401`, `403` | yes | yes | Waits 1 h; stops the verify group for this run |
| `BAKONG_HTTP_5xx`, `TIMEOUT`, `NETWORK` | no | yes | Exponential backoff; stops the verify group |
| `BAKONG_NOT_CONFIGURED` | yes | yes | Waits 1 h; stops the verify group |
| `BAKONG_INVALID_MD5` | yes | no | Waits 1 h |
| `BAKONG_INVALID_RESPONSE` | no | no | Exponential backoff |

### Verification risks to settle in SIT

| # | Risk | Effect if wrong |
|---|---|---|
| V-1 | If the real API answers **HTTP 404** for "not paid yet" (instead of HTTP 200 + `responseCode 1`), every unpaid check returns `503`. The job then waits 1 h per payment (`404` is permanent), and an unpaid payment never becomes `EXPIRED` through checking. Paid ones still work once Bakong answers 200. | A code change in `toStatus`/`checkStatus` |
| V-2 | **HTTP 429 (rate limit)** is classified permanent but **not** an outage, so the job keeps calling Bakong for the rest of the batch. Bakong doesn't document its rate limits. | Possible throttling escalation |
| V-3 | The currency string casing, and whether `amount` is an integer for KHR. | Valid payments marked `FAILED` (refund by hand) |
| V-4 | Whether production restricts API access by source IP or region. Unknown: confirm with NBC for the VM's egress IP. | All checks `403` → outage |
| V-5 | The exact `"Transaction failed."` message. A different message is treated as `NOT_FOUND`. | Safe (never wrongly `FAILED`), but a failed payment stays `PENDING` until it expires |

---

## 5. Booking confirmation

| Requirement | Implementation | Status |
|---|---|---|
| **Calls Booking** | `verification.notifyBooking` → `bookingClient.postPaymentResult` → `POST /internal/bookings/:bookingId/payment-result` via `callService` (`X-Internal-Key`, `X-Request-Id`, 3 s timeout). Runs for every `PAID` payment with `booking_notified = FALSE`. | READY |
| **Seven-field payload** | `paymentId`, `paymentReference`, `status: 'PAID'`, `amount`, `currency`, `paidAt` (ISO), `transactionHash`, all from the stored row. It refuses to send anything that isn't a stored `PAID` row with a hash and a `paid_at`. | READY |
| **Notification failure** | Timeout, network error, `5xx` or `200` without the expected body → `RETRY`, nothing stored. `400`/`403`/`404` → `ERROR`, logged as a configuration problem. | READY |
| **Retries** | The next `check`, or the job's **notify** group (`PAID`, not notified, not flagged): exponential backoff from 30 s to 1 h. `ERROR` waits 1 h straight away. Booking being down stops the notify group for that run. | READY |
| **Reconciliation** | `409` → `booking_notified = TRUE` + `needs_reconciliation = TRUE` (never retried). A second `PAID` payment for the same booking → `needs_reconciliation = TRUE`. Staff find them with `SELECT ... WHERE needs_reconciliation = TRUE`. | READY (manual refund process **not documented**) |
| **No duplicate confirmation** | Booking's contract answers `200` again for the same `paymentId`. Payment notifies only while `booking_notified = FALSE`, and job claims stop two replicas sending at once. | READY in code; NEEDS E2E TESTING against the real Booking Service |

**Gap:** an amount or currency **mismatch** is logged with `needsReconciliation: true`, but the database column is **not** set. Staff can only find these payments in the logs (Loki), not with the SQL query above.

---

## 6. Security review

| Check | Finding | Status |
|---|---|---|
| **Secrets server-side only** | The token is read in `config/index.js` and used only in `bakong.provider.post()`. It is not in any response (`toPayment` maps fixed fields), not in the database, and not in the frontend. `.env` is git-ignored. | READY |
| **Secrets on the right machine** | The production token sits in the **local development** `.env` and the local container's environment (C-1). | **NEEDS CONFIGURATION** |
| **Logs: token** | The provider never logs. Errors carry a code only. The shared logger redacts `token`/`authorization`. | READY |
| **Logs: QR MD5** | SQL uses `execute()` (no values in error text). `askProvider` logs `paymentId`, provider and error name/code only. | READY |
| **Logs: transaction hash** | Not logged by the Booking client or the verification service. The duplicate-hash DB error is caught before the error handler. | READY |
| **Mock-pay vs Bakong payments** | The route exists only in mock mode. `simulateMockPayment` checks again (`provider.name !== 'MOCK'` → 404) and refuses any `BAKONG` payment (404). In Bakong mode, `verify` checks only payments of the active provider. | READY |
| **Mock mode in production** | Not prevented (C-2): a missing variable gives free bookings. | **BLOCKED** until production config is verified |
| **Internal key not sent to Bakong** | The Bakong provider uses its own `fetch` with only `Authorization` and `Content-Type`; `redirect: 'error'`. `callService` (which adds `X-Internal-Key`) is used only for Booking. | READY |
| **SIT/production mixing** | Nothing pairs URL, token and account (C-4). One `.env` per machine is the only separation. | NEEDS CONFIGURATION |
| **Transport security** | `gateway/nginx.conf` listens on **port 80 only**: passengers' JWTs and payment data travel unencrypted. No TLS is configured in `infrastructure/`. | **BLOCKED** for a public production launch |
| **Plain-HTTP Bakong URL** | Accepted by config (C-3). | NEEDS CONFIGURATION (use `https://`) |
| **Backups** | No `payment_db` backup script in `infrastructure/`. Payment records are financial records. | NEEDS CONFIGURATION |

---

## 7. Production-readiness test plan

Run the phases in order. **Do not start a phase before the previous one passes.**

**Environment key:**
- **LOCAL:** no Bakong.
- **SIT:** Bakong test environment, SIT credentials, no real money.
- **PROD-CONFIG:** the production VM, configuration only, no payment.
- **PROD-LIVE:** real money.

### Phase 1: Configuration inspection (LOCAL / PROD-CONFIG)

**1.1 Separate the credentials** (LOCAL)
- **Preconditions:** SIT credentials obtained from NBC.
- **Steps:**
  1. Move the production URL, token and account out of the laptop `.env` into the VM's `.env` only.
  2. Put the SIT URL (`https://sit-api-bakong.nbc.org.kh`), SIT token and SIT account into the laptop `.env`.
  3. Recreate the local container.
- **Expected:** the laptop holds no production token; the filtered `docker inspect` shows a SIT host.
- **Evidence:** the output of the section 2 presence script (names and classes only).

**1.2 Startup validation** (LOCAL)
- **Preconditions:** SIT values set; `PAYMENT_PROVIDER=bakong`.
- **Steps:**
  1. Start `payment-service`.
  2. Blank one `BAKONG_*` setting at a time and restart.
- **Expected:** with all values valid the service starts. With a blanked one it refuses to start, and the error names the variable, not its value.
- **Evidence:** startup log lines.

**1.3 Mode check** (LOCAL)
- **Preconditions:** bakong mode.
- **Steps:** run the route probe from section 1.
- **Expected:** `404` (mock-pay is not registered).
- **Evidence:** the HTTP code.

**1.4 Schema check** (LOCAL / PROD-CONFIG)
- **Preconditions:** none.
- **Steps:** `SHOW COLUMNS FROM payments` and `SHOW INDEX FROM payments`.
- **Expected:** `provider_checked_at`, `next_attempt_at`, `job_attempts`, `idx_payments_status_expires`, `idx_payments_unnotified`.
- **Evidence:** the column and index list.

**1.5 Unit and integration tests** (LOCAL)
- **Preconditions:** none.
- **Steps:** `npm test`; `npm run test:integration` on a throwaway MySQL.
- **Expected:** all pass.
- **Evidence:** the test summaries.

### Phase 2: SIT integration (SIT)

**2.1 KHQR content**
- **Preconditions:** phase 1 done; Booking running.
- **Steps:**
  1. Create a booking.
  2. `POST /api/payments`.
  3. Scan `qrImage` with a SIT bank app, **without paying**.
- **Expected:** `provider: "BAKONG"`. The app shows the merchant name, the city and the exact amount in KHR, and the QR expires at `expiresAt`.
- **Evidence:** a screenshot of the app's confirmation screen (no token visible); the payment JSON without `qrString`.

**2.2 Unpaid**
- **Preconditions:** 2.1.
- **Steps:** poll `POST .../check` until after `expiresAt`.
- **Expected:**
  - `PENDING`, then `EXPIRED`, with HTTP 200 every time;
  - no `BAKONG_HTTP_404` in the logs (**V-1**);
  - `payment_provider_requests_total{result="NOT_FOUND"}` increases.
- **Evidence:** responses, logs, metrics.

**2.3 Paid**
- **Preconditions:** a new payment.
- **Steps:**
  1. Pay with the SIT bank app.
  2. Call `check`.
- **Expected:**
  - `PAID`, `bookingNotified: true`, `bookingStatus: "CONFIRMED"`;
  - the booking becomes `CONFIRMED` in Booking.
- **Evidence:**
  - the responses;
  - `SELECT status, booking_notified, needs_reconciliation, LENGTH(transaction_hash) FROM payments WHERE payment_id = ?` (the hash length only, not the hash);
  - a note of the currency casing and amount type Bakong returned (**V-3**), recorded **outside** the logs.

**2.4 Receiving account**
- **Preconditions:** 2.3.
- **Steps:** with a temporary one-off manual call to the SIT API (not in code), compare `toAccountId` with `BAKONG_ACCOUNT_ID`.
- **Expected:** the result is documented, and you decide whether to enforce it.
- **Evidence:** a written note.

**2.5 Background path**
- **Preconditions:** a new payment.
- **Steps:**
  1. Pay, but do **not** call `check`.
  2. Wait one job interval (30 s or more).
- **Expected:** the job records `PAID` and Booking is confirmed.
- **Evidence:** the `Background payment run` log line; the DB row.

**2.6 Late payment**
- **Preconditions:** a new payment with a short hold (if Booking allows).
- **Steps:** pay just after `expiresAt`.
- **Expected:** either Bakong refuses the payment (document it), or the payment goes `EXPIRED` → `PAID` and Booking answers `409` → `needs_reconciliation = TRUE`.
- **Evidence:** the DB row; logs.

**2.7 Repeated checks**
- **Preconditions:** a `PAID` payment.
- **Steps:** call `check` 10 times quickly.
- **Expected:** no new rows; no extra provider calls (the `NOT_FOUND`/`PAID` counters stay flat); the same response every time.
- **Evidence:** metrics before and after.

**2.8 Rate limit**
- **Preconditions:** SIT.
- **Steps:** observe normal polling from 3 browser tabs for 5 minutes.
- **Expected:** no HTTP 429 (**V-2**).
- **Evidence:** `payment_provider_requests_total{result="error"}` and the error codes in the logs.

### Phase 3: Full booking/payment integration (SIT, full Compose stack)

**3.1 End-to-end**
- **Preconditions:** the whole stack through the gateway.
- **Steps:** register → search trip → book seat → pay (SIT) → check.
- **Expected:** the seat becomes sold, the booking `CONFIRMED`, the payment `PAID`.
- **Evidence:** the Postman run report.

**3.2 Booking down**
- **Preconditions:** a `PAID` payment not yet notified.
- **Steps:**
  1. `docker compose stop booking-service`.
  2. Call `check`.
  3. Start Booking again.
  4. Wait for the job.
- **Expected:**
  - while Booking is stopped, `check` answers 200 with `bookingNotified: false`;
  - the job retries with backoff (`job_attempts` increases);
  - once Booking is back, the booking is `CONFIRMED`.
- **Evidence:** logs (`BOOKING_RETRY`); the DB `job_attempts` and `next_attempt_at`.

**3.3 Booking cancelled before payment**
- **Preconditions:** a pending payment.
- **Steps:**
  1. Cancel the booking.
  2. Pay the QR in SIT.
  3. Call `check`.
- **Expected:** `PAID`, Booking answers `409` → `needs_reconciliation = TRUE`, `bookingStatus: null`.
- **Evidence:** the DB row; the warning log line.

**3.4 Service restart during the job**
- **Preconditions:** several pending payments.
- **Steps:** restart `payment-service` mid-run.
- **Expected:** claimed payments are taken again after the 2-minute lease; nothing is lost or duplicated.
- **Evidence:** logs; DB rows.

### Phase 4: Security and failure testing (SIT / LOCAL)

**4.1 Log scan**
- **Preconditions:** after phases 2–3.
- **Steps:** search Loki or the container logs for the token, the md5 values and the transaction hashes from the SIT tests.
- **Expected:** zero matches.
- **Evidence:** the search queries and their empty results.

**4.2 Wrong token**
- **Preconditions:** SIT.
- **Steps:**
  1. Set an invalid token.
  2. Restart.
  3. Call `check`.
- **Expected:**
  - `check` → `503`;
  - logs show `BAKONG_HTTP_401` and never the token;
  - the payment status is unchanged;
  - the job stops the verify group.
- **Evidence:** logs; the DB row.

**4.3 Bakong unreachable**
- **Preconditions:** SIT.
- **Steps:** point `BAKONG_API_URL` at an unreachable host.
- **Expected:** `503`, `BAKONG_NETWORK` or `BAKONG_TIMEOUT`, the status unchanged.
- **Evidence:** logs.

**4.4 Mock-pay blocked**
- **Preconditions:** bakong mode.
- **Steps:** `POST .../mock-pay` with a valid passenger token on a `BAKONG` payment.
- **Expected:** `404`; the payment unchanged.
- **Evidence:** the response.

**4.5 Ownership**
- **Preconditions:** two passengers.
- **Steps:** passenger B calls `GET` and `check` on A's payment; an admin calls `check`.
- **Expected:** B gets `404`; the admin gets `403` on `check` and `200` on `GET`.
- **Evidence:** the responses.

**4.6 Client amount ignored**
- **Preconditions:** none.
- **Steps:** `POST /api/payments` with `{ bookingId, amount: 1 }`.
- **Expected:** the stored amount equals Booking's total.
- **Evidence:** the response.

**4.7 Internal key not sent to Bakong**
- **Preconditions:** LOCAL.
- **Steps:** point `BAKONG_API_URL` at a local request-capture server (not Bakong).
- **Expected:** only the `Authorization` and `Content-Type` headers are present; no `X-Internal-Key`.
- **Evidence:** the captured headers (redact the token).

### Phase 5: Production configuration review (PROD-CONFIG, no payment)

**5.1 Production `.env` on the VM**
- **Preconditions:** VM access.
- **Steps:** run the section 2 presence script on the VM.
- **Expected:**
  - `PAYMENT_PROVIDER=bakong`;
  - the URL class is `PRODUCTION` and `https`;
  - the token, account, name and city are set;
  - **no** placeholder secrets (`change-me...`);
  - `INTERNAL_API_KEY` is 32 characters or more.
- **Evidence:** the script output (no values).

**5.2 Mock route absent**
- **Preconditions:** stack deployed.
- **Steps:** run the route probe through the public gateway.
- **Expected:** `404`.
- **Evidence:** the HTTP code.

**5.3 HTTPS**
- **Preconditions:** TLS configured.
- **Steps:** `curl -I https://<domain>/health/payment`; `curl -I http://<domain>` redirects.
- **Expected:** a valid certificate; HTTP redirects to HTTPS.
- **Evidence:** the curl output.

**5.4 Health and metrics**
- **Preconditions:** deployed.
- **Steps:** `/health/payment`; check that `/metrics` is **not** reachable publicly.
- **Expected:** `200 db: ok`; `/metrics` blocked.
- **Evidence:** curl output.

**5.5 Backups**
- **Preconditions:** a backup job configured.
- **Steps:** take a `payment_db` dump and restore it into a throwaway MySQL.
- **Expected:** the rows and the schema match.
- **Evidence:** the restore log.

**5.6 Alerting**
- **Preconditions:** Grafana/Loki.
- **Steps:** create alerts for `BAKONG_HTTP_401`/`403`, `needs_reconciliation` rows, and `Paid amount or currency does not match`.
- **Expected:** a test alert fires.
- **Evidence:** a screenshot of the alert rules.

**5.7 Token renewal**
- **Preconditions:** none.
- **Steps:** record the token issue date and set a reminder 7 days before the 90-day expiry.
- **Expected:** a calendar entry exists.
- **Evidence:** the note.

**5.8 Refund runbook**
- **Preconditions:** none.
- **Steps:** write who refunds a `needs_reconciliation` payment, how, and how it is recorded.
- **Expected:** the document is approved by the owner.
- **Evidence:** a link to the runbook.

### Phase 6: Controlled live-money test (PROD-LIVE; only after phases 1–5 pass)

**6.1 Smallest live payment**
- **Preconditions:**
  - phases 1–5 signed off;
  - a test trip whose fare is the smallest amount the bank allows;
  - your own bank account as the payer;
  - an admin watching the logs.
- **Steps:**
  1. Book.
  2. `POST /api/payments`.
  3. Verify the QR screen in the bank app (name, city, amount).
  4. Pay.
  5. `check`.
- **Expected:**
  - `PAID`, booking `CONFIRMED`;
  - the money arrives in the merchant receiving account;
  - the DB has one `PAID` row with `needs_reconciliation = FALSE`.
- **Evidence:** the bank statement entry, the DB row (hash length only), the booking status, the log lines.

**6.2 Live unpaid expiry**
- **Preconditions:** 6.1 passed.
- **Steps:** create a payment and don't pay it.
- **Expected:** `EXPIRED` after `expiresAt`; no errors in the logs.
- **Evidence:** the DB row; logs.

**6.3 Live refund rehearsal** (optional)
- **Preconditions:** 6.1.
- **Steps:** refund the 6.1 payment by hand following the runbook.
- **Expected:** the money is returned and the record is updated as the runbook says.
- **Evidence:** the bank statement; the runbook entry.

**6.4 Go/no-go review**
- **Preconditions:** 6.1–6.2.
- **Steps:** review the evidence with the team.
- **Expected:** a decision to open to passengers.
- **Evidence:** the sign-off.

---

## 8. Final verdict

| Area | Verdict | Reason |
|---|---|---|
| Provider selection (code) | **READY** | Clear switch; mock-pay route only in mock mode; double-guarded |
| Current provider mode | **NEEDS CONFIGURATION** | Every instance is `mock`. Production needs `bakong`, and a missing value silently falls back to mock (C-2). |
| Environment configuration | **NEEDS CONFIGURATION** | Production credentials on the dev laptop (C-1); placeholder secrets; `http://` accepted (C-3) |
| KHQR generation | **NEEDS TESTING** / possibly **BLOCKED** | Correct per the SDK and NBC rules, but **individual KHQR only**: blocked if your merchant account needs merchant-type KHQR (B-4) |
| Payment verification | **NEEDS TESTING** | Built only from NBC guide samples; never run against SIT (V-1 … V-5) |
| Error classification | **READY** | Owned by the provider, unit-tested; 429 handling to review after SIT (V-2) |
| Idempotent PAID / status rules | **READY** | Locks, conditional updates, unique keys; unit- and MySQL-integration-tested |
| Booking confirmation | **READY** (code), **NEEDS TESTING** (E2E) | Seven-field payload, retry and reconciliation implemented; not run end-to-end with the real Booking Service |
| Reconciliation process | **NEEDS CONFIGURATION** | Flags exist; no refund runbook; mismatches are not flagged in the DB |
| Security (code) | **READY** | No secrets in responses or logs; internal key isolated; mock-pay can't touch Bakong payments |
| Transport security (HTTPS) | **BLOCKED** | The gateway serves HTTP on port 80 only |
| Operations (backups, alerts, token renewal) | **NEEDS CONFIGURATION** | None configured |

### Blockers before the first real-money transaction

| # | Blocker | How to clear it |
|---|---|---|
| **B-1** | **No SIT test has ever run.** The Bakong check is based only on the NBC guide's samples, and V-1 (HTTP 404 for "not found") would break expiry and backoff. | Get SIT credentials; pass phase 2. If SIT behaves differently, change the adapter **before** going live. |
| **B-2** | **Mock mode can reach production** (default `mock`, nothing refuses it). This would give free confirmed bookings. | Set `PAYMENT_PROVIDER=bakong` in the VM `.env` and verify with 5.1/5.2. Strongly recommended: a code guard or a deployment check that fails when mock mode is used on the production host (a code change, to be approved separately). |
| **B-3** | **No HTTPS** on the public gateway. | Configure TLS (certificate, port 443, HTTP→HTTPS redirect); pass 5.3. |
| **B-4** | **KHQR type unconfirmed** for a *merchant* receiving account; the code supports only individual KHQR. | Ask your bank/NBC which type the account requires. If merchant-type, a code change is needed (`MerchantInfo` + `merchantID`/`acquiringBank` settings). Then pass 2.1. |
| **B-5** | **Production credentials are on a development machine**, and production placeholder secrets are not yet ruled out. | Do 1.1 and 5.1. If the production token was ever shared or committed anywhere, ask NBC for a new one. |
| **B-6** | **No refund runbook or backups** for a system that will hold real money. | Do 5.5 and 5.8 (and 5.6 alerts). |

Once B-1 to B-6 are cleared and phases 1–5 have passed with evidence, run **one** controlled live payment (6.1) for the smallest allowed amount from your own account, and only then open payments to passengers.

### Recommended code follow-ups (proposals only; not made in this audit)

1. Refuse to start with `PAYMENT_PROVIDER=mock` when a production flag is set (B-2).
2. Require `https:` for `BAKONG_API_URL` when `PAYMENT_PROVIDER=bakong` (C-3).
3. Treat `BAKONG_HTTP_429` as an outage as well (V-2).
4. Set `needs_reconciliation` in the database when the amount or currency doesn't match, not only in the log.
5. Add merchant-type KHQR support, if B-4 requires it.
6. Fix the production host listed in `src/providers/README.md` once it is confirmed with NBC.
