# Booking & Ticket Service

| | |
|---|---|
| **Owner** | Member 3 — Keo Hengneitong |
| **Port** | 3003 |
| **Database** | `booking_db` |
| **Gateway prefix** | `/api/bookings/` |
| **Calls** | Identity, Schedule |
| **Called by** | Payment |

Shared rules are in [00_Common.md](00_Common.md).

**Owns:** bookings, seat holds and allocations, booking status and booking history.

## Endpoints

| Method | Path | Auth | P | Purpose |
|---|---|---|---|---|
| GET | `/api/bookings/trips/:tripId/availability` | Public | P1 | Available and unavailable seats |
| POST | `/api/bookings` | PASSENGER | P1 | Create a `PENDING_PAYMENT` booking and hold the seats |
| GET | `/api/bookings` | PASSENGER | P1 | My bookings, newest first |
| GET | `/api/bookings/:bookingId` | Owner or ADMIN | P1 | Booking details |
| PATCH | `/api/bookings/:bookingId/cancel` | Owner | P1 | Cancel a booking (no body) |
| GET | `/api/bookings/trips/:tripId` | ADMIN | P1 | All bookings on a trip |
| GET | `/internal/bookings/:bookingId` | Internal key | P1 | Called by Payment |
| POST | `/internal/bookings/:bookingId/payment-result` | Internal key | P1 | Called by Payment |

## Create booking

**Request:** `{ "tripId": "8d2e...", "seatNumbers": [14, 15] }`
**Response:** `201` with the Booking object.

1. **Check the request.** It needs 1–5 unique seat numbers, or the response is `400`.
2. **Ask Schedule** with `GET /internal/trips/:tripId`:
   - The trip doesn't exist → `404`.
   - The trip isn't `SCHEDULED`, or has already departed → `409 TRIP_NOT_BOOKABLE`.
   - A seat is outside `1..seatCapacity` → `400`.
3. **Ask Identity** with `GET /internal/users/:userId` for the name and phone to copy onto the booking.
4. **Run one transaction:**
   1. Delete expired holds on the requested seats.
   2. Insert the booking and its seat allocations.
   3. If a duplicate-key error occurs, roll back and return `409 SEAT_CONFLICT` with `details.unavailableSeats`.
5. **Calculate the total on the server:** `totalAmount = fare × number of seats`. The client never sends an amount.

## Booking object

```json
{
  "bookingId": "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f",
  "bookingReference": "BK-7F3K9Q",
  "userId": "3f6c...",
  "tripId": "8d2e...",
  "tripSnapshot": { "origin": "Phnom Penh", "destination": "Siem Reap", "departureTime": "2026-12-05T01:00:00Z", "busName": "Express 01" },
  "seatNumbers": [14, 15],
  "passengerName": "Sok Dara",
  "passengerPhone": "012345678",
  "totalAmount": 100000,
  "currency": "KHR",
  "status": "PENDING_PAYMENT",
  "holdExpiresAt": "2026-12-01T02:20:00Z",
  "createdAt": "2026-12-01T02:15:00Z",
  "confirmedAt": null,
  "cancelledAt": null
}
```

`tripSnapshot`, `passengerName` and `passengerPhone` are **copies taken when the booking is made**. Booking history can be shown without calling other services.

## Availability

**Response:** `{ tripId, seatCapacity, availableSeats: [...], unavailableSeats: [...] }`

A seat is unavailable if it has an unexpired hold or is confirmed.

## Statuses

| From → To | Trigger | Seats |
|---|---|---|
| (new) → `PENDING_PAYMENT` | `POST /api/bookings` | Held for 5 minutes |
| `PENDING_PAYMENT` → `CONFIRMED` | Payment reports a verified `PAID` result | Kept |
| `PENDING_PAYMENT` → `EXPIRED` | The hold time passes (this service's own 30-second job) | Released |
| `PENDING_PAYMENT` → `CANCELLED` | The passenger cancels | Released |
| `CONFIRMED` → `CANCELLED` | The passenger cancels at least 2 hours before departure | Released (no refund) |

Any other cancel request returns `409 BOOKING_NOT_CANCELLABLE`.

## Internal: `GET /internal/bookings/:bookingId`

**Response:** `200 { bookingId, bookingReference, userId, status, totalAmount, currency, holdExpiresAt }`

## Internal: `POST /internal/bookings/:bookingId/payment-result`

**Body:** `{ paymentId, paymentReference, status: "PAID", amount, currency, paidAt, transactionHash }`

| Situation | Response |
|---|---|
| The booking is pending, every seat is still held by it, the payment was made before the hold ended (`paidAt`, or now if earlier), and the amount and currency match | `200 { bookingId, status: "CONFIRMED" }` |
| The same `paymentId` is sent again for a booking that's already `CONFIRMED` | `200` with the same response (idempotent) |
| The booking is expired or cancelled, the payment was made at or after the end of the hold, any of its seats was released or taken by another booking, or the amount doesn't match | `409 BOOKING_NOT_PAYABLE` |

The hold is judged at `paidAt`, not when the result arrives, so a payment made in time still confirms when Payment's result is late (a slow check, or a retry while Booking was busy). This never keeps a seat for it: once the hold has ended, another booking can take the seat, and then the payment is refused. A `paidAt` in the future counts as now. The expiry sweep marks an unpaid booking `EXPIRED` `EXPIRY_SWEEP_GRACE_SECONDS` (default 120) after its hold ends.

## Double-booking rule

- The `seat_allocations(trip_id, seat_number, booking_id, hold_expires_at)` table has a **unique key on `(trip_id, seat_number)`**.
- `hold_expires_at` becomes `NULL` once the booking is confirmed.
- Rows are deleted when a booking is cancelled or expires.
- The `bookings` and `booking_seats` tables keep the full history.

## Metrics

| Metric | Labels |
|---|---|
| `bookings_created_total` | `result` = `success`, `seat_conflict`, `trip_not_bookable` or `error` |
| `booking_status_changes_total` | `to` = `CONFIRMED`, `CANCELLED` or `EXPIRED` |

## Environment variables

`IDENTITY_SERVICE_URL`, `SCHEDULE_SERVICE_URL`, `SEAT_HOLD_MINUTES=5`, `EXPIRY_SWEEP_GRACE_SECONDS=120` (0–3600), `MAX_SEATS_PER_BOOKING=5`, `CANCEL_CUTOFF_HOURS=2`, `CURRENCY=KHR`, plus the shared variables.
