# Booking & Ticket Service

| | |
|---|---|
| **Owner** | Member 3, Keo Hengneitong |
| **Port** | 3003 |
| **Database** | `booking_db` |
| **Contract** | [03_Booking_Service.md](../../docs/api-contract/03_Booking_Service.md) |

**Owns:** bookings, booking references, seat holds and allocations, booking status, cancellations and history.

**Doesn't own:** trips, fares or users. It reads them through APIs and stores copies (snapshots) taken at booking time.

**Calls:** Identity, Schedule. **Called by:** Payment.

## Folder structure

```text
booking-service/
├── src/
│   ├── config/        index.js (settings, service URLs, hold/cancel rules), env.js, db.js   provided
│   ├── routes/        index.js                                     TODO: add booking and internal routes
│   ├── controllers/   health.controller.js                         TODO: add your controllers
│   ├── services/      business rules                               TODO: create
│   ├── models/        SQL on booking_db                            TODO: create
│   ├── clients/       calls to Identity and Schedule               TODO: create (on utils/httpClient.js)
│   ├── jobs/          seat-hold expiry                             TODO: create index.js
│   ├── middleware/    request ID, logging, auth, errors            shared
│   ├── utils/         AppError, logger, metrics, httpClient        shared
│   └── app.js, server.js                                           shared
├── tests/             template.test.js (shared)                    TODO: add one test file per feature
├── db/init/           001_init.sql                                 TODO: tables (unique key required)
└── Dockerfile, package.json                                        provided
```

## Run and test

```bash
npm test && npm run lint     # in this folder, after `npm install` at the repo root; no database needed

# from the repo root
docker compose up --build -d booking-service
docker compose logs -f booking-service
curl http://localhost:8080/health/booking
```

## Tasks (P1 first)

- [ ] `bookings`, `booking_seats` and `seat_allocations` tables, with **`UNIQUE (trip_id, seat_number)` on `seat_allocations`**
- [ ] Clients for `GET /internal/users/:userId` (Identity) and `GET /internal/trips/:tripId` (Schedule) in `src/clients/`
- [ ] `GET /api/bookings/trips/:tripId/availability`
- [ ] `POST /api/bookings`: the 5 steps in the contract (validate → Schedule → Identity → transaction → total)
- [ ] `GET /api/bookings`, `GET /api/bookings/:bookingId` (owner or admin), `PATCH .../cancel` (2-hour cut-off)
- [ ] `GET /api/bookings/trips/:tripId` (admin)
- [ ] `GET /internal/bookings/:bookingId` and `POST /internal/bookings/:bookingId/payment-result` (**idempotent**). **Payment needs both by Day 2.**
- [ ] Seat-hold expiry job (`src/jobs/`)
- [ ] Metrics `bookings_created_total` and `booking_status_changes_total` (see `monitoring/README.md`)
- [ ] Tests and Postman requests (folder "03 Booking"), **including the 409 seat-conflict case**

## Seat booking: the concurrency requirement

This is the most important rule in the project, and test scenario 6.

- **The problem:** two passengers can press "book" for seat 14 at the same moment. Both availability checks say "free". If the code checks first and inserts later, both bookings succeed.
- **The rule:** the **database** decides, not the code. One `seat_allocations` row per `(trip_id, seat_number)`, enforced by the unique key.
- **Create booking runs as one transaction:**
  1. Delete *expired* holds for the requested seats.
  2. Insert the booking and one `seat_allocations` row per seat.
  3. On a duplicate-key error (`ER_DUP_ENTRY`), **roll back** and answer `409 SEAT_CONFLICT` with `details.unavailableSeats`.
- **Releasing seats:** cancel and expiry delete the allocation rows, so the seat can be booked again. The `bookings` and `booking_seats` tables keep the history.
- **Confirming:** `payment-result` confirms the booking only if its allocation rows **still exist**; otherwise it answers `409 BOOKING_NOT_PAYABLE`. Confirming sets `hold_expires_at = NULL`.
- **How to prove it:**
  1. Fire two `POST /api/bookings` requests for the same seat at the same time against Docker Compose (Postman runner, or two terminals running `curl`).
  2. Exactly one should get `201`, and the other `409`.

## Notes

- Use `src/clients/` for every call to another service, and always pass `req.id`.
- `totalAmount = fare × seats`, in whole riel, calculated on the server.
- `payment-result` and `GET /internal/bookings/:bookingId` are a **contract with Member 4**. Agree any change first.

## Done when

All P1 endpoints match the contract, the concurrent-booking test gives one 201 and one 409, expired holds are released, the tests pass, the Postman folder is complete, and `/health/booking` returns 200 in Docker Compose.
