# Issue #9: Payment Verification and Booking Confirmation

How the Payment Service turns a booking into a verified Bakong KHQR payment and a confirmed booking. Everything below comes from the current code in [`services/payment-service/`](../services/payment-service/). File paths in this document are relative to that folder unless they start with `docs/`.

**Who this is for:** a developer who knows Node.js, Express, REST and MySQL, and wants to understand how this service actually works.

**Related documents:**
- API contract: [04_Payment_Service.md](api-contract/04_Payment_Service.md) (Payment) and [03_Booking_Service.md](api-contract/03_Booking_Service.md) (Booking's `payment-result` endpoint)
- Service README: [services/payment-service/README.md](../services/payment-service/README.md) (setup, Bakong SIT checklist, upgrade notes)

---

## A. Overview

### What Issue #9 covers

Before #9, the Payment Service could **create** a payment: it made a KHQR code and stored it. Issue #9 adds everything that happens **after** the QR is shown:

1. **Verification:** asking Bakong whether the QR was really paid. (Bakong is the only provider: the mock was removed, see section N.)
2. **Recording:** marking the payment `PAID`, but only when the provider confirms the right amount and currency.
3. **Booking confirmation:** telling the Booking Service, which then confirms the booking.
4. **Background work:** a job that keeps checking payments and retrying Booking when nobody is polling any more (for example, the passenger closed the browser).

### Why the Payment Service exists

Payment logic is risky. It handles real money, an external bank API and a secret API token. Keeping it in its own service, with its own database (`payment_db`), means:

- the Bakong token lives in one container only;
- Booking never needs to know how KHQR works; it only receives a verified result;
- payment failures (Bakong down, a late payment) can't corrupt booking data.

### How it talks to the Booking Service

Payment calls Booking's **internal** API over HTTP. Internal endpoints are protected by the `X-Internal-Key` header, and the gateway never exposes them publicly. There are two calls, both in `src/clients/booking.client.js`:

| Call | When | Function |
|---|---|---|
| `GET /internal/bookings/:bookingId` | Creating a payment: read the booking's owner, status, amount and hold deadline | `getBooking()` |
| `POST /internal/bookings/:bookingId/payment-result` | A payment is verified `PAID`: ask Booking to confirm the booking | `postPaymentResult()` |

Booking never calls Payment.

### Main technologies and components

| Technology | Used for |
|---|---|
| Express 5 | HTTP routes. Errors thrown in async handlers reach the error handler automatically. |
| MySQL 8.4 + `mysql2` | The `payments` table in `payment_db` |
| `bakong-khqr` (official SDK) | Building a real KHQR string and its MD5 locally, with no network call |
| Bakong Open API | `POST /v1/check_transaction_by_md5`: "was this QR paid?" |
| `qrcode` | Turning the QR string into a PNG data URL (`qrImage`) for the frontend |
| `jsonwebtoken` | Checking the passenger's login token |
| `pino` | JSON logs |
| `prom-client` | Prometheus metrics |

**Key term: MD5.** Every KHQR string has an MD5 hash. Bakong uses that hash to identify a QR when you ask whether it was paid. The service stores it in `payments.md5` and never shows it to the client or writes it to logs.

---

## B. High-Level Architecture

```mermaid
flowchart TD
    FE["Passenger / Frontend"] -->|"HTTPS + JWT"| GW["Nginx gateway"]
    GW --> R["payment.routes.js<br/>auth + role checks"]
    R --> C["payment.controller.js<br/>validates UUIDs, sends JSON"]

    C -->|"create, get"| PS["payment.service.js<br/>createPayment, getPayment,<br/>findAccessiblePayment, toPayment"]
    C -->|"check"| VS["verification.service.js<br/>checkPayment, processPayment,<br/>recordVerifiedPayment"]

    VS -->|"findAccessiblePayment, toPayment"| PS
    PS -->|"createQr"| PROV["providers/index.js<br/>bakong.provider.js (only provider)"]
    VS -->|"checkStatus"| PROV
    PROV -->|"check_transaction_by_md5"| BAKONG["Bakong Open API"]

    PS --> M["payment.model.js<br/>all SQL"]
    VS --> M
    M --> DB[("MySQL payment_db<br/>payments table")]

    PS -->|"getBooking"| BC["booking.client.js"]
    VS -->|"postPaymentResult"| BC
    BC -->|"X-Internal-Key"| BS["Booking Service<br/>/internal/bookings/..."]

    JOB["jobs/index.js<br/>timer"] -->|"runOnce"| BG["background.service.js<br/>lists, claims, retry/backoff"]
    BG -->|"processPayment"| VS
    BG -->|"find / claim / finishJobAttempt"| M

    CLK["utils/clock.js"] -.->|"now()"| PS
    CLK -.-> VS
    CLK -.-> BG
```

**How to read it:**

- **Controllers never touch SQL or providers.** They validate the input and call a service.
- **`payment.service.js`** creates and reads payments. **`verification.service.js`** is the only code that changes a payment's status after creation (except one case: `createPayment` expires an old pending payment it replaces, see section F).
- **`background.service.js` never calls the provider or Booking itself.** It hands each payment to `verification.processPayment()`, the same logic the API uses.
- **Only `payment.model.js`** imports the database pool (`config/db.js`).
- **`providers/index.js`** exports the Bakong provider, the only one. There is no provider switch and no fallback; missing Bakong settings stop the service at startup.

---

## C. Complete Payment Flow: Step by Step

The example below uses a booking `c1d2e3f4-...` of 100 000 KHR with a 5-minute seat hold.

### Sequence: creating a payment

```mermaid
sequenceDiagram
    actor P as Passenger
    participant C as payment.controller
    participant PS as payment.service
    participant BC as booking.client
    participant B as Booking Service
    participant M as payment.model
    participant PR as provider

    P->>C: POST /api/payments { bookingId }
    C->>PS: createPayment({ bookingId, userId, requestId })
    PS->>BC: getBooking(bookingId)
    BC->>B: GET /internal/bookings/:bookingId
    B-->>BC: { userId, status, totalAmount, currency, holdExpiresAt, ... }
    PS->>PS: getPayableBooking checks owner, status, amount, hold
    PS->>M: withBookingLock(bookingId, work)
    Note over M: BEGIN, SELECT ... FOR UPDATE
    alt reusable PENDING payment exists
        M-->>PS: existing row (created = false)
    else no reusable payment
        PS->>PR: createQr({ amount, currency, billNumber, expiresAt })
        PR-->>PS: { qrString, md5 }
        PS->>M: tx.insert(...)
    end
    Note over M: COMMIT
    PS-->>C: { created, payment }
    C-->>P: 201 (new) or 200 (reused) { data: payment }
```

### Step 1: The passenger starts a payment

**What happens:** the frontend sends `POST /api/payments` with body `{ "bookingId": "c1d2e3f4-..." }` and the passenger's login token in `Authorization: Bearer ...`.

**Data:** only `bookingId`. If the client also sends an `amount`, it is **ignored**. The amount always comes from Booking.

### Step 2: The request reaches the Payment API

**Handled by:**
1. `src/routes/payment.routes.js`: `authenticate` checks the JWT, and `requireRole(ROLES.PASSENGER)` allows passengers only.
2. `src/controllers/payment.controller.js` → `createPayment(req, res)`: `requireUuid('bookingId', ...)` checks the format and lower-cases it, then calls `payments.createPayment({ bookingId, userId: req.user.userId, requestId: req.id })`.

**If it fails:**

| Problem | Response |
|---|---|
| No or invalid token | `401 UNAUTHORIZED` |
| Logged in as `ADMIN` | `403 FORBIDDEN` |
| `bookingId` missing or not a UUID | `400 VALIDATION_ERROR` |

### Step 3: Payment Service checks the booking and the amount

**Handled by:** `src/services/payment.service.js` → `getPayableBooking()`, which calls `bookingClient.getBooking()`.

`getBooking()` calls `GET /internal/bookings/:bookingId` through `utils/httpClient.js` → `callService()`. `callService()` adds `X-Internal-Key` and `X-Request-Id` and uses a 3-second timeout.

**The checks, in order:**

1. The booking exists, and `booking.userId` equals the logged-in passenger. Otherwise `404 NOT_FOUND` ("Booking not found."). A 404 is used rather than a 403, so nobody can probe other people's bookings.
2. `status === 'PENDING_PAYMENT'`. Otherwise `409 BOOKING_NOT_PAYABLE`.
3. Booking's data is sane:
   - the returned `bookingId` matches;
   - `bookingReference` is a string;
   - `totalAmount` is an integer from 1 to 4 294 967 295 (the `INT UNSIGNED` limit);
   - `currency` equals `CURRENCY` (default `KHR`);
   - `holdExpiresAt` is a valid date string.

   Otherwise `503 DEPENDENCY_UNAVAILABLE`: bad data from Booking is not the passenger's fault.
4. The seat hold hasn't expired (`assertHoldValid`). Otherwise `409 BOOKING_NOT_PAYABLE`.

**If Booking is down,** or answers 5xx or times out, `callService()` throws `503 DEPENDENCY_UNAVAILABLE`. An unexpected status such as 403 (a wrong internal key) is also turned into `503`.

### Step 4: The provider creates the KHQR

**Handled by:** `createPayment()` → `model.withBookingLock()` → `insertPayment()` → `provider.createQr()`.

Everything inside `withBookingLock` is **one database transaction** that locks every payment row of this booking (see section J). Inside it:

1. If the booking already has a `PAID` payment → `409 BOOKING_NOT_PAYABLE` (reason `already_paid`). A second QR could charge the passenger twice.
2. If there is a `PENDING` payment and `isReusable()` is true, it is returned as is: `created: false`, HTTP `200`. A payment is reusable when it hasn't expired and it is a `BAKONG` payment (a legacy `MOCK` row is never reused).
3. Otherwise, the old pending payment (if any) is marked `EXPIRED` with `tx.expire()`, and a new one is made:
   - `assertHoldValid()` runs again, because the hold may have run out while waiting for Booking or the lock.
   - `expiresAt = qrDeadline(hold, now)`, the **earlier** of the seat hold and *now + `PAYMENT_QR_EXPIRY_MINUTES`* (default and maximum 10: the NBC rule, a QR may not live longer than 10 minutes).
   - `newReference()` makes a reference like `PAY-7K3M9QXZ`. Its alphabet leaves out the confusing characters 0, O, 1 and I.
   - `provider.createQr({ amount, currency, billNumber: paymentReference, expiresAt })` returns `{ qrString, md5 }`.

| Account type | What `createQr` (`bakong.provider.js`) does |
|---|---|
| `BAKONG_ACCOUNT_TYPE=individual` (default) | Builds an `IndividualInfo` from `BAKONG_ACCOUNT_ID`, `BAKONG_MERCHANT_NAME`, `BAKONG_MERCHANT_CITY`, the amount, the bill number and the expiry, and calls the SDK's `generateIndividual()`. No network call. |
| `BAKONG_ACCOUNT_TYPE=merchant` | The same with `MerchantInfo` (adding `BAKONG_MERCHANT_ID` and `BAKONG_ACQUIRING_BANK`) and `generateMerchant()`. |

The provider then recomputes the MD5 of the exact QR string and refuses the QR if it differs from the SDK's.

**If it fails:** an SDK error (for example an unsupported currency) throws and the transaction rolls back, so nothing is stored and the client gets `500`.

### Step 5: The payment record is stored in MySQL

**Handled by:** `tx.insert()` in `src/models/payment.model.js`, still inside the same transaction, then `tx.findById()` to read back the stored row.

**Stored:** `payment_id`, `payment_reference`, `booking_id`, `booking_reference`, `user_id`, `amount`, `currency`, `provider`, `qr_string`, `md5`, `expires_at` and `created_at`. `status` defaults to `PENDING`.

After the commit:
- the metric `payments_total{status="PENDING"}` goes up;
- the row is turned into an API object by `toPayment()`. `toPayment()` adds `qrImage` (a PNG data URL) and **never includes `md5`**.

**If it fails:** two requests for the same booking at the same moment can both try to insert. The unique key `uq_payments_pending_booking` lets only one succeed. The other gets `ER_DUP_ENTRY`, and `createPayment()` retries the whole transaction, up to 3 attempts (`RETRYABLE` = `ER_DUP_ENTRY`, `ER_LOCK_DEADLOCK`). On the retry it finds the winner's payment and reuses it.

**Example response (`201`):**
```json
{ "data": { "paymentId": "9a8b7c6d-...", "paymentReference": "PAY-7K3M9QXZ", "bookingId": "c1d2e3f4-...",
  "bookingReference": "BK-7F3K9Q", "amount": 100000, "currency": "KHR", "status": "PENDING", "provider": "BAKONG",
  "qrString": "000201...", "qrImage": "data:image/png;base64,...", "expiresAt": "...", "paidAt": null, "createdAt": "..." } }
```

### Step 6: The passenger pays

The passenger scans the QR with a bank app and pays. This happens entirely between the bank and Bakong. The Payment Service is not involved and **does not trust** the frontend to say it happened. There is no way to simulate a payment: the mock provider and `POST .../mock-pay` were removed (section N).

### Step 7: Verification is triggered

There are two triggers, and both end in the same function, `refresh()` in `verification.service.js`:

| Trigger | Entry point | Who calls it |
|---|---|---|
| Manual | `checkPayment({ paymentId, user, requestId })` | `POST /api/payments/:paymentId/check`, polled by the frontend about every 5 seconds |
| Automatic | `processPayment({ paymentId, requestId })` | `background.service.js`, every `PAYMENT_JOB_INTERVAL_SECONDS` (30 s by default) |

`checkPayment()` first calls `payments.findAccessiblePayment()` (owner only, otherwise `404`). `processPayment()` has no passenger, so it just loads the row.

### Sequence: checking a payment

```mermaid
sequenceDiagram
    participant T as checkPayment / processPayment
    participant V as verification.refresh
    participant M as payment.model
    participant PR as provider
    participant BC as booking.client
    participant B as Booking Service

    T->>V: refresh(row)
    alt status PENDING or EXPIRED
        V->>M: claimProviderCheck (throttle)
        alt claimed
            V->>PR: checkStatus(md5)
            PR-->>V: PAID / NOT_FOUND / FAILED or throws
            V->>M: withBookingLock: markPaid / markFailed / expire
        else checked in the last few seconds
            Note over V: return stored row, no provider call
        end
    end
    alt status PAID and booking_notified = false
        V->>BC: postPaymentResult(row)
        BC->>B: POST /internal/bookings/:id/payment-result
        B-->>BC: 200 CONFIRMED / 409 / 5xx
        V->>M: markBookingNotified (on 200 or 409)
    end
    V-->>T: { row, bookingOutcome }
```

### Step 8: The provider's answer is checked

**Handled by:** `verify(row, requestId)` → `askProvider()` in `verification.service.js`.

1. **Right provider?** If `row.provider !== provider.name`, the payment is not checked. Only a legacy `MOCK` row (stored before the mock was removed) fails this test; it was never a real QR and is never sent to Bakong.
2. **Throttle:** `model.claimProviderCheck()` allows at most one provider call per payment every `PAYMENT_PROVIDER_MIN_CHECK_SECONDS` (3 s by default). This limit is shared by the API, the job and every replica. If the claim fails, the stored row is returned unchanged.
3. **Ask:** `provider.checkStatus(md5)` returns one of:
   - `{ result: 'PAID', amount, currency, transactionHash, paidAt? }`
   - `{ result: 'NOT_FOUND' }`
   - `{ result: 'FAILED' }`

   **Bakong's `checkStatus`** (`bakong.provider.js`):
   - It checks that the md5 is 32 lowercase hex characters.
   - It calls `POST {BAKONG_API_URL}/v1/check_transaction_by_md5` with `fetch`, a 5-second timeout and `redirect: 'error'`, so the token is never forwarded to another host.
   - Only HTTP 200 is read; `429` throws `BAKONG_RATE_LIMITED`, other statuses `BAKONG_HTTP_<n>`.
   - `responseCode: 0` with valid data → `PAID` (with `paidAt` from `acknowledgedDateMs`, else `createdDateMs`, when Bakong sends one).
   - `responseCode: 1`, `data: null`: `errorCode: 3` → `FAILED`; `errorCode: 1` → `NOT_FOUND` (or `FAILED` if the message is exactly `"Transaction failed."`, the guide's older sample); `errorCode` 2, 5, 6, 9 or 10 → a thrown error (section G).
   - Anything else throws `BAKONG_INVALID_RESPONSE`.
4. **Validate:** `isValidResult()` rejects a malformed answer, for example a `PAID` with no transaction hash or a hash longer than 128 characters.
5. **Decide.** A payment already flagged `needs_reconciliation` is never sent to the provider again (`needsVerification()`):

| Provider answer | Action | Function |
|---|---|---|
| `FAILED` | `PENDING` → `FAILED`. An `EXPIRED` payment stays `EXPIRED`. | `providerFailed()` → `tx.markFailed` |
| `NOT_FOUND`, QR not expired yet | Nothing changes | `expireIfDue()` |
| `NOT_FOUND`, QR expired | `PENDING` → `EXPIRED` | `expireIfDue()` |
| `PAID`, amount ≠ stored amount | Never `PAID`. `PENDING` → `FAILED` (an `EXPIRED` one stays `EXPIRED`), and **`needs_reconciliation = TRUE` is stored**: money was received and staff must refund it. A warning is logged without the provider's amount or hash. | `mismatch(row, 'amount')` → `tx.markMismatch` |
| `PAID`, currency ≠ stored currency | Same as above | `mismatch(row, 'currency')` → `tx.markMismatch` |
| `PAID`, amount and currency match | Record it (step 9) | `record()` → `recordVerifiedPayment()` |

**If the provider fails:**
- A timeout, network error, HTTP error or invalid answer becomes `503 DEPENDENCY_UNAVAILABLE` ("The payment provider is not available. Please try again.").
- **The payment status does not change.**
- The error is logged with its code only (for example `BAKONG_HTTP_401`), never the token or md5.

### Step 9: The successful payment is recorded

**Handled by:** `recordVerifiedPayment({ paymentId, transactionHash, paidAt, requestId })` in **`verification.service.js`**. This is the only place in the code that marks a payment `PAID`.

1. It takes the booking lock (`model.withBookingLock`) and re-reads the row **under the lock**.
2. Outcome:

| Situation | Outcome | Change |
|---|---|---|
| Already `PAID` | `ALREADY_RECORDED` | Nothing (a repeated check) |
| `FAILED` | `NOT_PAYABLE` | Nothing |
| `PENDING` or `EXPIRED` | `RECORDED` | `tx.markPaid()` sets `status = 'PAID'`, `transaction_hash` and `paid_at`. If another payment of this booking is already `PAID`, it also sets `needs_reconciliation = TRUE`. |
| The transaction hash is already stored on another payment | `DUPLICATE_TRANSACTION` | Nothing: the unique key `uq_payments_transaction` blocks it |

**`paidAt`:** Bakong's documented fields have no payment time. When the answer carries `acknowledgedDateMs` (else `createdDateMs`), the provider passes it on and `record()` uses it if it isn't in the future; otherwise `record()` uses the time the success was **first seen**.

**Why the hash error is caught here:** MySQL's duplicate-key message contains the hash. Catching it here keeps the hash out of the error handler's logs.

### Step 10: Booking Service receives the payment result

**Handled by:** `notifyBooking()` in `verification.service.js` → `bookingClient.postPaymentResult(row)`.

It runs when `needsBookingNotification(row)` is true: the row is `PAID`, `booking_notified` is false and **`needs_reconciliation` is false**. That covers a payment just recorded, or one recorded earlier while Booking was down (a legitimate retry of the same payment). A flagged payment is **never** sent: for example, a second `PAID` payment for a booking that already had one is recorded and flagged, but Booking never receives it as another valid result. This is the same rule as the job's notify list (`TO_NOTIFY`).

**Data sent** (exactly 7 fields, all from the stored row, never from the client):
```json
{ "paymentId": "9a8b7c6d-...", "paymentReference": "PAY-7K3M9QXZ", "status": "PAID",
  "amount": 100000, "currency": "KHR", "paidAt": "2026-12-01T02:18:00.000Z", "transactionHash": "..." }
```

`postPaymentResult()` maps Booking's answer to a `PAYMENT_RESULT`:

| Booking answers | `PAYMENT_RESULT` | What Payment does |
|---|---|---|
| `200` with `data.status = "CONFIRMED"` | `CONFIRMED` | `markBookingNotified()`: `booking_notified = TRUE` |
| `409` | `CONFLICT` | `markBookingNotified({ needsReconciliation: true })`: Booking refused it (a late payment, a cancelled booking, or a booking already paid by another payment). A warning is logged: "refund by hand". |
| Timeout, network error or `5xx` (`503` from `callService`) | `RETRY` | Nothing stored. The next check or the job tries again. |
| `200` without the expected body | `RETRY` | Same as above |
| `400`, `403`, `404` or anything else | `ERROR` | Logged as a configuration problem. Not marked as notified. |

**Why resending is safe:** according to Booking's contract ([03_Booking_Service.md](api-contract/03_Booking_Service.md)), the same `paymentId` sent again for an already `CONFIRMED` booking gets the same `200`. A retry after a timeout therefore can't confirm a booking twice.

### Step 11: The booking is confirmed

This happens inside the **Booking Service** (not in this code). According to the Booking contract, Booking checks that the booking is pending, its seat holds still exist, and the amount and currency match. It then answers `200 { bookingId, status: "CONFIRMED" }`.

Back in Payment, `checkPayment()` returns `toCheckResult(row)`: the payment object plus two fields.

| Field | Meaning |
|---|---|
| `bookingNotified` | `true` once Booking has answered `200` or `409` |
| `bookingStatus` | `"CONFIRMED"` only if Booking accepted this payment (`booking_notified` and not `needs_reconciliation`), otherwise `null` |

A frontend can stop polling once `status` is `PAID` and `bookingStatus` is `"CONFIRMED"` (what the frontend does is not part of this service).

### Step 12: Background retries and reconciliation handle failures

If the passenger stops polling, or Booking was down, the background job (section D) continues:
- it keeps verifying every `PENDING` payment until the provider answers, and `EXPIRED` payments for up to `PAYMENT_LATE_CHECK_MINUTES` (15) after the QR expired;
- it keeps telling Booking about `PAID` payments that are not yet notified, with exponential backoff.

**Reconciliation** means a person must fix it by hand, normally with a refund. A payment is flagged with `needs_reconciliation = TRUE` when:
- it is a second `PAID` payment for the same booking (set in `recordVerifiedPayment`),
- Booking answered `409` (set in `notifyBooking`), or
- the provider confirmed the wrong amount or currency (set in `mismatch()` → `tx.markMismatch`).

Neither the job nor `POST .../check` verifies a flagged payment again or sends it to Booking. Staff find them with:
```sql
SELECT payment_id, booking_id, amount, paid_at FROM payments WHERE needs_reconciliation = TRUE;
```

---

## D. Manual Verification vs Background Verification

| | Manual (API) | Background (job) |
|---|---|---|
| Trigger | Frontend calls `POST /api/payments/:paymentId/check` | Timer, every `PAYMENT_JOB_INTERVAL_SECONDS` |
| Entry point | `verification.checkPayment()` | `verification.processPayment()` |
| Ownership check | Yes, `findAccessiblePayment()` (owner only) | No (there is no passenger) |
| Shared core | `refresh()` → `verify()` → `notifyBooking()` | **the same** `refresh()` |
| Throttled by `claimProviderCheck` | Yes | Yes |
| Result | JSON with the payment, `bookingNotified` and `bookingStatus` | `{ row, bookingOutcome }`, used for the retry decision |
| On provider error | `503` to the client | Backoff recorded in `job_attempts` and `next_attempt_at` |

**The rule:** `background.service.js` never decides whether a payment is paid. It only decides **which** payments to look at and **when** to look again. All payment rules live in `verification.service.js`, so the API and the job can never disagree.

### Responsibilities of the three files

**`src/services/verification.service.js`: the payment rules**
- Asks the provider and validates its answer (`askProvider`, `isValidResult`).
- Changes the status under the booking lock (`refuse`, `expireIfDue`, `recordVerifiedPayment`).
- Tells Booking and stores Booking's answer (`notifyBooking`).
- Has two entry points: `checkPayment` (API) and `processPayment` (job).

**`src/services/background.service.js`: what the job works on**
- `runOnce()` runs two **groups**, one after the other:
  - **verify:** `model.findDueForVerification()` lists payments of the current provider that are not flagged, weren't checked in the last interval, and are not backing off. That means every `PENDING` payment, however old, plus `EXPIRED` payments still within the late-check window (`expires_at > now − PAYMENT_LATE_CHECK_MINUTES`). Oldest deadline first. See "Stale PENDING payments" in section G.
  - **notify:** `model.findDueForNotification()` lists payments that are `PAID`, have `booking_notified = FALSE` and `needs_reconciliation = FALSE`, and are not backing off. Oldest `paid_at` first.
- At most `PAYMENT_JOB_BATCH_SIZE` (20) payments per group per run, handled one at a time.
- **Claiming:** before handling a payment, `claimForVerification` / `claimForNotification` sets `next_attempt_at` to *now + 2 minutes* (`LEASE_MS`), but only if the row still matches the list condition. Another replica, or a payment changed in between, makes the claim fail and the payment is skipped.
- `handle()` calls `verification.processPayment()`, decides whether the attempt failed and how, and saves `job_attempts` and `next_attempt_at` with `model.finishJobAttempt()`.
- If the provider has an outage, the rest of the verify group waits for the next run. If Booking is down, the rest of the notify group waits.
- `backoffMs(attempts, permanent)` is exported for tests.

**`src/jobs/index.js`: the timer only**
- `start()` is called by the shared `server.js` once the server listens. `stop()` is called on shutdown.
- It uses `setTimeout`, not `setInterval`. The next run is scheduled only **after** the previous one finishes, so runs never overlap.
- An error in a run is logged and the timer keeps going.
- `stop()` cancels the next run. A run in progress stops after its current payment (`shouldStop`).
- `runOnce()` also has its own `active` guard against two runs in one process.

**After a restart:** nothing is kept in memory between runs. The work list is rebuilt from the database every run. A payment that was claimed when the service died becomes available again when its 2-minute lease ends.

---

## E. Refactoring and Code Responsibilities

Five behaviour-preserving changes were made to the #9 code. No API, database schema or Booking contract changed.

### 1. Formatting and consistency

- **Previous problem:** `src/config/index.js` failed the Prettier check (a double blank line and a trailing space). A useful comment (`// 'mock' | 'bakong'`) had been lost.
- **What changed:** the file was reformatted, and the comment was restored together with one explaining `PAYMENT_PROVIDER_MIN_CHECK_SECONDS`.
- **Responsible file:** `src/config/index.js`, the only file that reads payment settings from the environment.
- **Why it's better:** the CI format check passes, and the settings explain themselves.

### 2. Shared clock: `src/utils/clock.js`

- **Previous problem:** "the current time" was an object defined inside `payment.service.js`. `background.service.js` imported the whole payment service only to read the time, and tests had to reach into `payment.service` to control it.
- **What changed:** a tiny module, `module.exports = { now: () => new Date() }`. `payment.service.js`, `verification.service.js` and `background.service.js` all use it.
- **Responsible file:** `src/utils/clock.js`.
- **Why it's better:** the job no longer depends on the payment-creation service. Every time-based rule (QR deadline, expiry, throttling, backoff) reads one clock, and tests control it with `jest.spyOn(clock, 'now')`.

### 3. `recordVerifiedPayment` moved into `verification.service.js`

- **Previous problem:** the security rule says *only the verification service marks a payment `PAID`*, but the function that actually called `markPaid` lived in `payment.service.js`.
- **What changed:** `recordVerifiedPayment()` moved, unchanged, into `verification.service.js`. `payment.service.js` no longer exports it.
- **Responsible file:** `src/services/verification.service.js`.
- **Why it's better:** the code now matches the rule. Anyone auditing "how can a payment become PAID?" reads one file. `payment.service.js` is left with creating and reading payments.

### 4. Provider-owned error classification (`permanent` and `outage`)

- **Previous problem:** `background.service.js` contained regular expressions matching Bakong error codes (`BAKONG_HTTP_4xx`, `BAKONG_TIMEOUT`, ...). The job therefore had to know Bakong's internals.
- **What changed:**
  - `bakong.provider.js` now attaches two flags to every error it throws, through its `providerError()` helper.
  - `verification.service.js` copies the flags onto the `503` it throws (`providerUnavailable(cause)`).
  - `background.service.js` only reads `err.permanent` and `err.outage`.
- **Responsible file:** `src/providers/bakong.provider.js` decides. The job only reads the flags.
- **Why it's better:** Bakong knowledge lives in the Bakong adapter. A new provider can say how its own errors should be retried without changing the job. The rules were kept exactly (see section G), and 12 new unit tests pin them down.

### 5. `findAccessiblePayment()`, a model query helper, and documentation

- **Previous problem:**
  - The "is this the passenger's payment? otherwise 404" check was written separately in `getPayment`, `checkPayment` and `simulateMockPayment`.
  - The model had the same `SELECT ... WHERE payment_id = ?` written twice.
  - Some READMEs described old behaviour.
- **What changed:**
  - `findAccessiblePayment({ paymentId, user, adminAllowed })` in `payment.service.js` is now used by all three routes that take `:paymentId`. `getPayment` passes `adminAllowed: true`; check and mock-pay don't.
  - `payment.model.js` has one `selectById(db, paymentId)` helper, used both by the normal `findById` and by `tx.findById` inside a lock.
  - The service README, `src/jobs/README.md` and `src/providers/README.md` were updated.
- **Responsible files:** `src/services/payment.service.js` (access) and `src/models/payment.model.js` (SQL).
- **Why it's better:** an ownership rule written once can't drift between endpoints, and every refusal returns the same `404 "Payment not found."`.

---

## F. Payment Status Lifecycle

The `status` column is `ENUM('PENDING', 'PAID', 'FAILED', 'EXPIRED')`. Every change is a **conditional `UPDATE`** whose `WHERE` clause includes the allowed starting status. A change that isn't allowed simply matches no row.

```mermaid
stateDiagram-v2
    [*] --> PENDING: createPayment (tx.insert)
    PENDING --> PAID: provider PAID, amount and currency match (markPaid)
    PENDING --> FAILED: provider FAILED (markFailed), or amount/currency mismatch (markMismatch, flagged)
    PENDING --> EXPIRED: NOT_FOUND after expiresAt (expireIfDue), or replaced by createPayment (expire)
    EXPIRED --> PAID: late payment verified (markPaid)
    PAID --> [*]
    FAILED --> [*]
```

| Transition | Where | SQL guard |
|---|---|---|
| (new) → `PENDING` | `createPayment` → `insertPayment` → `tx.insert` | Default value. `uq_payments_pending_booking` allows at most one per booking. |
| `PENDING` → `PAID` | `recordVerifiedPayment` → `tx.markPaid` | `WHERE status IN ('PENDING','EXPIRED')` |
| `EXPIRED` → `PAID` | Same (a late payment) | Same |
| `PENDING` → `FAILED` | `providerFailed` → `tx.markFailed` (provider `FAILED`) | `WHERE status = 'PENDING'` |
| `PENDING` → `FAILED` + flag, or `EXPIRED` + flag | `mismatch` → `tx.markMismatch` (wrong amount or currency) | `WHERE status IN ('PENDING','EXPIRED')`; sets `status = IF(status = 'PENDING', 'FAILED', status), needs_reconciliation = TRUE` |
| `PENDING` → `EXPIRED` | `expireIfDue` → `tx.expire` (QR expired and provider says `NOT_FOUND`), or `createPayment` → `tx.expire` (old pending payment replaced) | `WHERE status = 'PENDING'` |

**Terminal states:**
- **`PAID` is never overwritten.** No `UPDATE` matches `status = 'PAID'` except `markBookingNotified`, which only sets the `booking_notified` and `needs_reconciliation` flags.
- **`FAILED` is final.** `markPaid` doesn't accept it, so `recordVerifiedPayment` returns `NOT_PAYABLE`.
- **`EXPIRED` never becomes `FAILED`.** A provider `FAILED` leaves it `EXPIRED`, because it could still be found paid later. A mismatch also leaves it `EXPIRED`, but flags it for a refund.
- **`EXPIRED` means "the QR deadline passed and no payment was found", not "definitely unpaid".** It is set only after the provider answered `NOT_FOUND`, or by `createPayment` when it replaces an expired QR. A late payment can still turn it `PAID`.

**Why `EXPIRED → PAID` exists:** a passenger may pay at the last second, and the bank may report it after the QR deadline. That money is real, so it must be recorded. If Booking has already released the seats, it answers `409`, and the payment is flagged for a refund.

---

## G. Error Handling and Reliability

### Bakong error classification (owned by `bakong.provider.js`)

Every error from `bakong.provider.js` has a `code` and two flags:

| Code | When | `permanent` | `outage` |
|---|---|---|---|
| `BAKONG_HTTP_400`, `_404`, other `4xx` (not `429`) | Bakong refused the request | ✅ | ❌ |
| `BAKONG_RATE_LIMITED` | HTTP `429`: too many requests | ❌ | ✅ |
| `BAKONG_HTTP_401`, `_403` | Token expired or invalid: every request will fail | ✅ | ✅ |
| `BAKONG_UNAUTHORIZED`, `BAKONG_NOT_REGISTERED` | `errorCode` 6 or 10: the token or account is refused | ✅ | ✅ |
| `BAKONG_UNAVAILABLE` | `errorCode` 9: Bakong cannot reach its server | ❌ | ✅ |
| `BAKONG_STATIC_QR`, `BAKONG_MISSING_FIELDS` | `errorCode` 2 or 5: this request can't succeed | ✅ | ❌ |
| `BAKONG_HTTP_5xx` | Bakong server error | ❌ | ✅ |
| `BAKONG_TIMEOUT` | No answer in 5 s | ❌ | ✅ |
| `BAKONG_NETWORK` | Couldn't connect | ❌ | ✅ |
| `BAKONG_NOT_CONFIGURED` | URL or token missing | ✅ | ✅ |
| `BAKONG_INVALID_MD5` | Stored md5 is malformed | ✅ | ❌ |
| `BAKONG_INVALID_RESPONSE` | Undocumented answer | ❌ | ❌ |

- **Permanent:** retrying soon won't help. The job waits the **maximum** backoff (`PAYMENT_RETRY_MAX_SECONDS`, 1 hour) at once and logs an **error**.
- **Outage:** Bakong is down for everyone. The job **stops the verify group** for the rest of this run, instead of making 20 failing calls.
- An error without flags (for example a database error, or the verification service's own `INVALID_PROVIDER_ANSWER`) is a normal, temporary failure.

`errorCode` 1 (not found) and 3 (failed) are answers, not errors. No error ever changes a payment.

### Provider throttling (owned by `payment.model.js` → `claimProviderCheck`)

```sql
UPDATE payments SET provider_checked_at = ?
WHERE payment_id = ? AND status IN ('PENDING','EXPIRED')
  AND (provider_checked_at IS NULL OR provider_checked_at <= ?)
```

Only one caller can win this `UPDATE` in each window, even across replicas. With a frontend polling every 5 s and a 3 s window, a single passenger doesn't hit Bakong more than once per poll. Ten tabs polling at once still make only one call per 3 s.

### Retry and backoff (owned by `background.service.js`)

`backoffMs(attempts, permanent)`:
- permanent errors: `PAYMENT_RETRY_MAX_SECONDS`;
- otherwise: `min(PAYMENT_JOB_INTERVAL_SECONDS × 2^(attempts−1), PAYMENT_RETRY_MAX_SECONDS)`.

With the defaults this gives 30 s, 60 s, 120 s, 240 s, ... and at most 3600 s. A success sets `job_attempts` back to 0 and `next_attempt_at` to `NULL`.

### Booking notification failure (owned by `verification.service.js` → `notifyBooking`)

| `PAYMENT_RESULT` | API caller sees | Job does |
|---|---|---|
| `CONFIRMED` | `bookingNotified: true`, `bookingStatus: "CONFIRMED"` | Success |
| `CONFLICT` | `bookingNotified: true`, `bookingStatus: null` | Success (flagged, never retried) |
| `RETRY` | `bookingNotified: false` (still `200`, the payment is `PAID`) | Temporary failure with backoff. Stops the notify group for this run. |
| `ERROR` | `bookingNotified: false` | Permanent failure: maximum backoff, error log |

### `booking_notified` and `needs_reconciliation`

| `booking_notified` | `needs_reconciliation` | Meaning |
|---|---|---|
| FALSE | FALSE | `PAID` but Booking hasn't answered yet: the notify group keeps trying |
| TRUE | FALSE | Booking confirmed this payment. Done. |
| TRUE | TRUE | Booking refused it (`409`): refund by hand |
| FALSE | TRUE | An extra `PAID` payment for a booking that already had one, or a `FAILED`/`EXPIRED` payment with the wrong amount or currency: refund by hand. **Never sent to Booking** and never checked again. |

`markBookingNotified` only ever **sets** these flags (`needs_reconciliation = needs_reconciliation OR ?`), never clears them.

### Stale PENDING payments (owned by `payment.model.js` → `TO_VERIFY`)

A `PENDING` payment means "no provider answer has settled it yet". If the job was down, or the provider failed, for longer than `PAYMENT_LATE_CHECK_MINUTES` after the QR expired, the payment must not be dropped. It might have been paid.

The selected behaviour:

| Payment | Job behaviour |
|---|---|
| `PENDING`, any age | **Always listed** (`status = 'PENDING' OR expires_at > ?`) until a provider answer settles it. It becomes `EXPIRED` only after `NOT_FOUND`, `PAID` after a verified payment, or `FAILED` after a provider `FAILED`. A provider error leaves it `PENDING`, with backoff (at most `PAYMENT_RETRY_MAX_SECONDS`), so it is retried, never guessed. |
| `EXPIRED`, within `PAYMENT_LATE_CHECK_MINUTES` | Listed: a late payment is still recorded. |
| `EXPIRED`, after that window | Not listed: the bank had its chance. The passenger's `POST .../check` still verifies it. |
| Flagged `needs_reconciliation` | Not listed: left to staff. |

**Why this is safe:**
- The list is bounded by `PAYMENT_JOB_BATCH_SIZE`, oldest deadline first.
- A stale payment leaves the list at its first successful provider answer.
- Throttling (`provider_checked_at`) and backoff still apply.

**Not covered:** a legacy `PENDING` `MOCK` row (stored before the mock was removed) is never checked, because Bakong can't answer for it. `createPayment` replaces such a payment the next time the passenger pays.

### How duplicate or wrong confirmations are prevented

| Risk | Protection | Where |
|---|---|---|
| Two `PENDING` payments for one booking | `uq_payments_pending_booking` + booking lock + retry | DB, `createPayment` |
| A second QR after the booking was paid | `already_paid` check under the lock | `createPayment` |
| The same bank transaction recorded twice | `UNIQUE (transaction_hash)` → `DUPLICATE_TRANSACTION` | DB, `recordVerifiedPayment` |
| Two checks record the same payment at once | Lock + re-read: the second sees `PAID` → `ALREADY_RECORDED` | `recordVerifiedPayment` |
| Booking confirmed twice | Booking answers `200` again for the same `paymentId`, and `409` for any other `paymentId` once it is `CONFIRMED`. Verified in `booking.service.confirmPayment`. | Booking Service |
| An extra `PAID` payment sent as a second valid result | Never sent: `needsBookingNotification()` requires `needs_reconciliation = FALSE` | `verification.service.js` |
| A wrong-amount payment forgotten | `needs_reconciliation` stored by `tx.markMismatch` | `verification.service.js`, model |
| A wrong amount accepted | Strict `status.amount !== row.amount` and currency checks | `verify()` |
| A network call holding the DB lock | Provider and Booking calls happen **before** or **after** `withBookingLock`, never inside it | `verification.service.js` |
| Two replicas handling one job item | Conditional-`UPDATE` claim with a 2-minute lease | `claimFor*` in the model |

---

## H. Security and Business Rules

All of these are enforced in the current code:

1. **Only a provider-verified result can mark a payment `PAID`.**
   - The only `markPaid` caller is `recordVerifiedPayment()`, reached only from `verify()` after `askProvider()`.
   - `POST .../check` reads **no request body**, so the frontend can't claim "I paid".
2. **Amount and currency are checked.** `verify()` compares the provider's amount and currency with the **stored** values, which came from Booking. A mismatch never becomes `PAID`, and it is stored with `needs_reconciliation = TRUE`.
   - **KHR only, whole riel:** `config/index.js` refuses to start unless `CURRENCY=KHR` (contract `00_Common.md`: one currency, whole riel). Amounts are integers everywhere (`INT UNSIGNED`, Booking's `totalAmount`, the payment-result `amount`). A fractional amount from the provider never equals the stored integer, so it is a mismatch. USD would need a schema and contract change first.
3. **The amount comes from Booking only.** `createPayment` in the controller reads only `bookingId`.
4. **Passenger ownership:**
   - Create: `booking.userId` must equal the logged-in user.
   - Get and check: `findAccessiblePayment()`.
   - Another passenger's payment returns the same `404` as an unknown one.
5. **Admin access:** an `ADMIN` can `GET /api/payments/:paymentId` for any payment (`adminAllowed: true`). Create and check require the `PASSENGER` role, so an admin gets `403`.
6. **No fake payments:** the mock provider, `simulateMockPayment()` and the `mock-pay` route were removed. `POST .../mock-pay` answers `404` like any unknown route.
7. **No sensitive data in logs:**
   - SQL runs with `execute()`, not `query()`, so a failing statement's error doesn't contain the md5 or hash values.
   - Provider errors are logged by name and code only.
   - The duplicate-hash error is caught before it reaches the error handler.
   - `bakong.provider.js` never logs.
   - `toPayment()` never returns `md5`.
   - Metric labels never contain IDs, the md5 or hashes.
   - The shared logger also redacts `token`, `authorization` and similar fields.
8. **The Bakong token never leaves for the wrong place:** the provider uses its own `fetch` (never `callService`, which would add `X-Internal-Key`), with `redirect: 'error'`.
9. **At most one `PENDING` payment per booking:** enforced by the database (`uq_payments_pending_booking`) and by `createPayment()` under the lock.
10. **Bad configuration fails at startup:** `config/index.js` refuses to start if a required `BAKONG_*` setting is missing or invalid (https URL, account format, KHQR length limits, merchant fields for `merchant`), or if a leftover `PAYMENT_PROVIDER` is set to anything but `bakong`. The error names the variable, never its value.

---

## I. API Endpoints

From `src/routes/payment.routes.js` and the shared `src/app.js`:

| Method | Endpoint | Purpose | Controller → service | Auth |
|---|---|---|---|---|
| POST | `/api/payments` | Create a payment (or reuse a pending one) for a booking | `createPayment` → `payment.service.createPayment` | JWT, `PASSENGER`, booking owner |
| GET | `/api/payments/:paymentId` | Read a payment | `getPayment` → `payment.service.getPayment` | JWT, any role. Owner, or any `ADMIN`. |
| POST | `/api/payments/:paymentId/check` | Verify with the provider now, and tell Booking if paid | `checkPayment` → `verification.service.checkPayment` | JWT, `PASSENGER`, payment owner |
| GET | `/health` | Health check (database ping) | shared `health.controller` | None |
| GET | `/metrics` | Prometheus metrics (blocked by the gateway) | shared `utils/metrics.js` | None (internal network only) |

**Status codes:**

| Code | Meaning |
|---|---|
| `201` | New payment created |
| `200` | Reused payment, or any successful read or check |
| `400 VALIDATION_ERROR` | Bad UUID |
| `401` / `403` | Not logged in, or wrong role |
| `404 NOT_FOUND` | Unknown or not yours |
| `409 BOOKING_NOT_PAYABLE` | Booking not payable |
| `503 DEPENDENCY_UNAVAILABLE` | Booking or the provider is unavailable |

Payment exposes no `/internal/*` endpoints.

---

## J. Database and Data Flow

### The `payments` table (`payment_db`)

Created by `db/init/001_init.sql`, extended by `db/init/002_payment_checks.sql`. All `DATETIME` values are UTC, with milliseconds.

| Column | Type | Meaning |
|---|---|---|
| `payment_id` | `CHAR(36)` PK | UUID |
| `payment_reference` | `CHAR(12)` UNIQUE | `PAY-XXXXXXXX`, the KHQR bill number |
| `booking_id`, `booking_reference` | `CHAR(36)`, `VARCHAR(16)` | From Booking. No foreign key (another service's database). |
| `user_id` | `CHAR(36)` | The passenger. Used for ownership checks. |
| `amount` | `INT UNSIGNED`, `CHECK (amount > 0)` | Whole riel, from Booking |
| `currency` | `CHAR(3)` | e.g. `KHR` |
| `status` | `ENUM('PENDING','PAID','FAILED','EXPIRED')` | Default `PENDING` |
| `provider` | `ENUM('MOCK','BAKONG')` | Which provider made the QR |
| `qr_string`, `md5` | `VARCHAR(512)`, `CHAR(32)` | The KHQR and its hash (md5 is never returned or logged) |
| `transaction_hash` | `VARCHAR(128)` UNIQUE, NULL | Bank transaction ID, set when `PAID` |
| `needs_reconciliation` | `BOOLEAN` | Refund by hand |
| `booking_notified` | `BOOLEAN` | Booking has answered (`200` or `409`) |
| `expires_at`, `paid_at`, `created_at` | `DATETIME(3)` | QR deadline, payment time, creation time |
| `pending_booking_id` | generated: `booking_id` if `PENDING`, else NULL | Its UNIQUE key allows only one `PENDING` per booking |
| `provider_checked_at` | `DATETIME(3)` NULL (002) | Last provider check: the throttle |
| `next_attempt_at` | `DATETIME(3)` NULL (002) | Job lease or backoff. NULL = due now. |
| `job_attempts` | `SMALLINT UNSIGNED` (002) | Failures in a row, for the backoff |

**Indexes:**
- `idx_payments_booking`: lookups by booking.
- `idx_payments_status_expires`: the job's verify list.
- `idx_payments_unnotified`: the job's notify list.

### When rows are written

| Moment | Columns written | Function |
|---|---|---|
| Payment created | New row: everything up to `created_at` | `tx.insert` |
| Old pending payment replaced | `status = 'EXPIRED'` | `tx.expire` |
| Each provider check | `provider_checked_at` | `claimProviderCheck` |
| Provider `FAILED` | `status = 'FAILED'` | `tx.markFailed` |
| Wrong amount or currency | `status = 'FAILED'` (if `PENDING`), `needs_reconciliation = TRUE` | `tx.markMismatch` |
| QR expired, not paid | `status = 'EXPIRED'` | `tx.expire` |
| Verified paid | `status`, `transaction_hash`, `paid_at`, `needs_reconciliation` | `tx.markPaid` |
| Booking answered `200` / `409` | `booking_notified`, possibly `needs_reconciliation` | `markBookingNotified` |
| Job claims a payment | `next_attempt_at` (lease) | `claimForVerification` / `claimForNotification` |
| Job finished one payment | `job_attempts`, `next_attempt_at` | `finishJobAttempt` |

### How the model talks to MySQL

- `config/db.js` creates one `mysql2` pool (10 connections, UTC). Only `payment.model.js` uses it.
- **`withBookingLock(bookingId, work)`** is the transaction helper:
  1. It takes a connection and sets `READ COMMITTED`.
  2. It runs `BEGIN` and then `SELECT * FROM payments WHERE booking_id = ? ORDER BY created_at FOR UPDATE`, which locks all of the booking's payments.
  3. It calls `work({ rows, findById, insert, expire, markFailed, markMismatch, markPaid })`.
  4. It commits on success and rolls back if `work` throws.

  Payment creation and payment recording for the same booking therefore run **one at a time**.
- Everything outside a lock (throttle, job lists, claims, `markBookingNotified`) is a single conditional `UPDATE` or `SELECT`. A claim "wins" only if `affectedRows === 1`.
- `LIMIT ?` values are passed as strings, which `mysql2` prepared statements require.

---

## K. Testing and Current Limitations

### Current reported results

These are the results of the **mock removal / Bakong-only** run (section N). Bakong was never called: tests stub `fetch`, and the Docker check used a non-routable `.invalid` Bakong host.

| Check | Result |
|---|---|
| Unit tests | 411/411 passed |
| ESLint | Clean |
| Prettier | Clean |
| Shared-file check | Passed (27 files) |
| MySQL integration tests | 22/22 passed |
| Docker build | Passed |
| Health check | HTTP 200, database OK; `POST .../mock-pay` → `404` |
| Missing `BAKONG_API_TOKEN` | The image refuses to start |
| `PAYMENT_PROVIDER=mock` | The image refuses to start |

(The earlier production-readiness run, section M, also passed Booking's `payment-result` tests, 33/33; Booking was not changed since.)

- **Unit tests** (`npm test`): they mock the database with an in-memory table (`tests/fixtures/payments.js`) and mock Booking.
- **Integration tests** (`npm run test:integration`): they run the real SQL against a throwaway MySQL. They refuse to run against `payment_db`.

### Not tested yet

- **The full Docker Compose end-to-end flow** (gateway → Payment → real Booking → confirmed booking). It has not been run for this refactoring.
- **Real Bakong verification.** The Bakong check is built from the NBC guide's samples and has not been tested against Bakong SIT (the test environment). The SIT checklist is in the service README.

### Known technical debt

- **QR image regeneration:** `toPayment()` re-encodes the PNG `qrImage` on every call, including every 5-second `check` poll.
- **Unit test runtime:** the suite takes over 100 s on Windows, and repeated logger loading during tests prints `MaxListenersExceededWarning`. This is test noise, not a production problem.
- **No local demo without Bakong:** the mock was removed, so a demo needs SIT credentials and a SIT banking app.

---

## L. Final Summary

In simple terms:

1. **The passenger asks to pay.** Payment asks Booking for the booking, checks that it belongs to the passenger and can still be paid, and takes the **amount from Booking**, never from the browser.
2. **A QR is made.** Bakong's SDK builds a KHQR valid for at most 10 minutes. The payment is saved as `PENDING`, with one pending payment per booking at most.
3. **The passenger pays** in their bank app. There is no simulated payment.
4. **Payment asks the provider.** The frontend calls `check` every few seconds, and a background job covers people who stop polling. Both paths run the same code in `verification.service.js`, and the provider is asked at most once every few seconds per payment.
5. **Only the provider's word counts.** If it says paid, and the amount and currency match what was stored, `recordVerifiedPayment()` marks the payment `PAID` under a database lock. A failure marks it `FAILED`. A wrong amount or currency is never `PAID`: it is flagged for a refund. An unpaid QR past its deadline becomes `EXPIRED`, but can still turn `PAID` if a late payment shows up.
6. **Booking is told.** Payment sends the 7 payment fields to Booking's internal API. Booking confirms the booking and answers `200`. Sending it again is harmless.
7. **Failures are retried safely.** If Bakong or Booking is down, nothing is lost: the job retries with growing waits. Bakong itself says which errors are permanent and which mean "Bakong is down".
8. **Money is never silently lost.** A second payment for the same booking, or one Booking refuses, is kept as `PAID` and flagged `needs_reconciliation` so staff can refund it.

The overall design: **payment rules in one service file, all SQL in the model, Bakong details only in the Bakong provider, and network calls never made while holding a database lock.**

---

## M. Production-Readiness Fixes

These changes came after the refactoring in section E. No API response, database schema, migration or Booking contract changed.

| # | Problem | Fix | Owner |
|---|---|---|---|
| 1 | `refresh()` sent every `PAID`, not-notified payment to Booking, including an extra payment that `recordVerifiedPayment` had just flagged (the job's `TO_NOTIFY` already excluded it). | `needsBookingNotification()`: `PAID`, not notified, **not flagged**. The same rule in the API path and the job. | `verification.service.js` |
| 2 | A wrong amount or currency was logged with `needsReconciliation: true`, but the column was never set, so the SQL query for staff missed it. | `tx.markMismatch` (under the booking lock) sets the flag. A flagged payment is never verified again (`needsVerification()`, `TO_VERIFY`). `payments_total{status="FAILED"}` counts only a real status change. | `verification.service.js`, `payment.model.js` |
| 3 | A `PENDING` payment past the late-check window was never checked by the job again. | `TO_VERIFY` lists `PENDING` payments at any age (section G, "Stale PENDING payments"). | `payment.model.js` |
| 4 | Booking idempotency was taken from the contract only. | Checked in Booking's code (`confirmPayment`): same `paymentId` → `200` with no change; a different `paymentId` on a confirmed booking → `409`; a `paymentId` used by another booking → `409` (`uq_booking_payment`); not payable → `409`; lock timeout → `503`. Booking does not store the hash (Payment's `uq_payments_transaction` does). Existing Booking tests prove each case; no Booking change was needed. | Booking Service |
| 5 | Any `CURRENCY` value was accepted, but the whole system uses integer amounts. | KHR only, validated at startup. | `config/index.js` |

**Regression tests added:**
- `payment.check.test.js`: several payments for one booking (first, repeated, Booking down then retried, second for a confirmed booking, second while the first is unnotified, duplicate hash, a flagged `PAID` payment); a stored mismatch flag; a fractional amount; the hash not logged; a flagged payment not re-checked.
- `payment.background.test.js`: stale `PENDING` checked, recorded, retried with backoff and listed oldest first; a flagged `EXPIRED` payment not listed.
- `payment.model.test.js`: `markMismatch` SQL; the new `TO_VERIFY`.
- `payment.metrics.test.js`: an `EXPIRED` mismatch is flagged but not counted as `FAILED`.
- `config.test.js`: `CURRENCY`.
- MySQL integration: `markMismatch`; the stale/flagged verify list and its index; a second paid payment never sent on a real database.

---

## N. Mock Provider Removed: Bakong Only

The mock provider was removed. Bakong KHQR is the only payment provider, with no fallback. The API responses, the 7-field `payment-result` contract to Booking, the database schema and the verification, background, locking and reconciliation design are unchanged.

| Area | Change |
|---|---|
| Provider | `mock.provider.js` deleted; `providers/index.js` exports Bakong only and logs the environment (`sit`, `production`, `custom`) and account type, never the token. |
| API | `POST /api/payments/:paymentId/mock-pay`, its controller and `simulateMockPayment()` removed: the path answers `404`. |
| Configuration | `BAKONG_*` always required (https URL, no credentials in it). New: `BAKONG_ACCOUNT_TYPE` (`individual`/`merchant`), `BAKONG_MERCHANT_ID`, `BAKONG_ACQUIRING_BANK`, `PAYMENT_QR_EXPIRY_MINUTES` (1–10). `PAYMENT_PROVIDER` removed; a leftover `mock` stops the service so nobody is silently switched to real Bakong. |
| KHQR | Individual (`generateIndividual`) or merchant (`generateMerchant`); the MD5 is recomputed from the exact QR string and must match the SDK's. |
| Check | Every documented `errorCode`: 1 → `NOT_FOUND`, 3 → `FAILED`, 2/5/6/9/10 → errors with `permanent`/`outage` hints; HTTP `429` → `BAKONG_RATE_LIMITED` (an outage, retried with backoff). `paidAt` from `acknowledgedDateMs`/`createdDateMs` when present. |
| Legacy rows | `ENUM('MOCK','BAKONG')` kept (no migration). A `MOCK` row is never sent to Bakong or listed by the job; a pending one is replaced on the next create. Metrics keep only the `BAKONG` series. |
| Tests | `tests/fixtures/bakong.js` stubs `fetch` with the documented answers, so no test reaches Bakong. The flows that used `mock-pay` now pay through the stub. |

**Verification of a Bakong success (unchanged design, now Bakong-only):** the md5 sent is the stored md5 of that payment attempt (so the answer belongs to that QR, its amount, account and bill number); the amount and currency must equal the stored ones (otherwise `needs_reconciliation`, never `PAID`); the transaction hash may be recorded only once (`uq_payments_transaction`); only a `PENDING` or `EXPIRED` payment can become `PAID`.

**Still not verified:** no live SIT or production transaction has been checked. See the SIT checklist in the service README.

