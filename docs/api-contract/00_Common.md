# Bus Booking API — Common Rules

**v0.1 DRAFT for Day 1 review.** These rules apply to all 4 services.
**Service files:** [Identity](01_Identity_Service.md) · [Schedule](02_Schedule_Service.md) · [Booking](03_Booking_Service.md) · [Payment](04_Payment_Service.md)
**Priority:** **P1** = build on Days 1–3 · **P2** = only after every P1 item works end to end

## 1. Decisions to confirm

| # | Decision | Proposed |
|---|---|---|
| 1 | ID format | UUID strings. New IDs are generated as UUID v4. Every service accepts any valid UUID version, because Schedule's seed data uses MySQL `UUID()`, which creates version 1 IDs. |
| 2 | Currency | **KHR (Cambodian riel)**, whole riel only (no decimals), one currency for the whole system. *Agreed.* |
| 3 | Seat numbers | Integers from `1` to `seatCapacity` |
| 4 | Seat hold | 5 minutes. The payment QR expires at the same time. |
| 5 | Max seats per booking | 5 |
| 6 | Cancellation | Confirmed bookings can be cancelled up to 2 hours before departure. No refund. |
| 7 | Login token | JWT (HS256), 8 hours, shared secret, checked locally by every service |
| 8 | Public endpoints | Trip search, trip details and seat availability |
| 9 | Payment provider | Bakong KHQR only (the mock provider was removed). SIT for development and testing, production only on the production host. |
| 10 | Times | UTC in ISO 8601 format. The search `date` is a day in Phnom Penh time (UTC+7). |
| 11 | Booking → Identity | Booking copies the passenger's name and phone from Identity, so every service talks to at least one other. |
| 12 | Expiring unpaid bookings | Booking service only. Payment reports verified payments only. |

## 2. Services and gateway routing

| Service | Compose name | Port | Gateway prefix | Database |
|---|---|---|---|---|
| Identity | `identity-service` | 3001 | `/api/auth/`, `/api/users/` | `identity_db` |
| Schedule | `schedule-service` | 3002 | `/api/schedule/` | `schedule_db` |
| Booking | `booking-service` | 3003 | `/api/bookings/` | `booking_db` |
| Payment | `payment-service` | 3004 | `/api/payments/` | `payment_db` |

- The Nginx gateway is the only public port (80). It passes the full path through without removing the prefix.
- `/health/identity`, `/health/schedule`, `/health/booking` and `/health/payment` route to that service's `/health`. `/health/frontend` routes to the frontend's `/healthz`.
- `/internal/*` and `/metrics` are **not routed**. They're reachable only inside the Docker network.
- Any other `/api/*` or `/health/*` path gets `404 NOT_FOUND` in the error format of §8. Every other path goes to the web app (`frontend`, Nginx on port 80), so the browser and the API share one origin and the services need no CORS.
- Database ports are never published.

## 3. Who calls whom

| Caller | Endpoint | Purpose |
|---|---|---|
| Booking | Identity `GET /internal/users/:userId` | Copy the passenger's name and phone onto the booking |
| Booking | Schedule `GET /internal/trips/:tripId` | Check the trip can be booked; get capacity and fare |
| Payment | Booking `GET /internal/bookings/:bookingId` | Check the booking can be paid; get amount and owner |
| Payment | Booking `POST /internal/bookings/:bookingId/payment-result` | Confirm the booking after a verified payment |
| Payment | Bakong Open API | Check the payment by its MD5 hash |

**Any change to these calls needs approval from both owners.**

## 4. Authentication

- **Header:** `Authorization: Bearer <token>`
- **Token contents:** `{ "sub": "<userId>", "role": "PASSENGER" | "ADMIN", "iat": ..., "exp": ... }`
- The admin account is seeded by Identity at startup. There is no admin sign-up.
- **Errors:** `401 UNAUTHORIZED` for a missing, invalid or expired token. `403 FORBIDDEN` for the wrong role.

## 5. Internal calls

- **Header:** `X-Internal-Key: <INTERNAL_API_KEY>`. If it's missing or wrong, the service returns `403`.
- Always forward the `X-Request-Id` header.
- **Timeout:** 3 seconds. If the other service is down, the caller returns `503 DEPENDENCY_UNAVAILABLE`.

## 6. Request ID

1. Nginx sets `X-Request-Id` if the client didn't send one.
2. Every service logs it, forwards it on internal calls, and returns it in the response.
3. One Loki search for a request ID shows the whole path of a booking.

## 7. Data formats

| Item | Format |
|---|---|
| JSON fields | camelCase |
| IDs | UUID in the `8-4-4-4-12` hexadecimal form, for example `8d2e4b71-0c5a-4f3e-b6a9-1d7c3e5f9a20`. Generated as v4; any version is accepted (see decision 1). |
| Times | `2026-12-05T01:00:00Z` |
| Money | JSON integer in whole riel: `"totalAmount": 100000, "currency": "KHR"` (database type `INT UNSIGNED`) |
| Booking reference | `BK-7F3K9Q` |
| Payment reference (also the KHQR bill number) | `PAY-K7Q2M9XD` |

References use uppercase letters and digits, without 0, O, 1 or I.

## 8. Responses and errors

- **Success:** `{ "data": ... }`
- **Error:**

```json
{ "error": { "code": "SEAT_CONFLICT", "message": "Seat 12 is no longer available.", "details": { "unavailableSeats": [12] }, "requestId": "7b3e9c2a-..." } }
```

| HTTP | Code |
|---|---|
| 400 | `VALIDATION_ERROR` |
| 401 | `UNAUTHORIZED`, `INVALID_CREDENTIALS` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` (also used when the resource belongs to another user) |
| 409 | `EMAIL_TAKEN`, `SEAT_CONFLICT`, `TRIP_NOT_BOOKABLE`, `BOOKING_NOT_PAYABLE`, `BOOKING_NOT_CANCELLABLE`, `INVALID_STATUS_CHANGE` |
| 503 | `DEPENDENCY_UNAVAILABLE` |
| 500 | `INTERNAL_ERROR` |

## 9. Health, logs and metrics (every service)

**Health**
- `GET /health` returns `200 { "status": "ok", "service": "...", "db": "ok" }`, or `503` if the database is down.

**Logs**
- One JSON line per entry to stdout, using `pino`.
- Fields: `time`, `level`, `service`, `requestId`, `method`, `path`, `status`, `durationMs`, `msg`.
- Levels:
  - `info`: normal requests
  - `warn`: 409 conflicts and late payments
  - `error`: 5xx responses and failed calls to other services
- **Never log:** passwords, tokens, secrets or phone numbers.

**Metrics**
- `GET /metrics` uses `prom-client` with the default label `service`.
- The `route` label is the route pattern, not the raw URL.
- Every service exposes:
  - `http_requests_total{method, route, status}`
  - `http_request_duration_seconds{method, route, status}`
  - the default process metrics
- Service-specific metrics are listed in each service file.

## 10. Shared environment variables

| Variable | Notes |
|---|---|
| `PORT` | — |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | — |
| `JWT_SECRET` | Secret |
| `INTERNAL_API_KEY` | Secret |
| `LOG_LEVEL` | — |

Service-specific variables are listed in each file. Real secrets never go into Git; only `.env.example` with placeholders.

## 11. Main flow (Postman order)

1. Register a passenger, then log in as the passenger and as the admin.
2. As admin: create a bus, a route and a trip.
3. Search → trip details → seat availability.
4. Book 2 seats. The result is `PENDING_PAYMENT`.
5. A second passenger books the same seat and gets **`409 SEAT_CONFLICT`**. This is the controlled error for the logging demo.
6. Create the payment → pay the KHQR in a Bakong SIT test banking app → `check`. The payment becomes `PAID` and the booking `CONFIRMED`. (No mock-pay: a payment is only ever marked paid after Bakong confirms it.)
7. View my bookings → cancel one → the seat is available again.
8. The admin cancels a trip. Booking it then returns `409 TRIP_NOT_BOOKABLE`.
9. A passenger calls an admin endpoint and gets `403`.

## 12. Change process

1. After the meeting, mark these files v1.0. They live in the repo at `docs/api-contract/`.
2. All later changes go through a pull request.
3. Changes to Section 3 need approval from both owners.
