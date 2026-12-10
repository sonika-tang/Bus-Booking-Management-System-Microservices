# Booking & Ticket Service

Booking runs on port 3003 and uses `booking_db` to store bookings, seat history, and active allocations. It handles seat availability, booking creation, history, cancellation and expiry. The [Booking contract](../../docs/api-contract/03_Booking_Service.md) describes the full service.

## API

| Method and path | Access | Result |
|---|---|---|
| `GET /api/bookings/trips/:tripId/availability` | Public | `200` with `tripId`, `seatCapacity`, `availableSeats` and `unavailableSeats` |
| `POST /api/bookings` | Passenger bearer token | `201 PENDING_PAYMENT` with the booking, passenger and trip snapshots, amount and hold deadline |
| `GET /api/bookings` | Passenger bearer token | `200` with the passenger's bookings, newest first |
| `GET /api/bookings/:bookingId` | Owner or admin | `200` with the booking, or `404 NOT_FOUND` for a missing or inaccessible booking |
| `GET /api/bookings/trips/:tripId` | Admin bearer token | `200` with all bookings for the trip |
| `PATCH /api/bookings/:bookingId/cancel` | Owner | `200` with the cancelled booking, or `409 BOOKING_NOT_CANCELLABLE` when ineligible |
| `GET /internal/bookings/:bookingId` | `X-Internal-Key` | `200` with `bookingId`, `bookingReference`, `userId`, `status`, `totalAmount`, `currency` and `holdExpiresAt` |
| `POST /internal/bookings/:bookingId/payment-result` | `X-Internal-Key` | `200` with `bookingId` and `status: "CONFIRMED"`, or `409 BOOKING_NOT_PAYABLE` |

Send a trip UUID and one to five unique seat numbers, for example `{ "tripId": "8d2e4b71-0c5a-4f3e-b6a9-1d7c3e5f9a20", "seatNumbers": [14, 15] }`. A seat must be within the trip's capacity. Booking multiplies Schedule's fare by the number of seats and reads the passenger ID from the token. Schedule supplies the trip via `GET /internal/trips/:tripId`. Identity supplies the passenger via `GET /internal/users/:userId`. Both calls forward `X-Request-Id` and use the shared internal key and three-second timeout.

A missing trip returns `404 NOT_FOUND`. A cancelled or departed trip returns `409 TRIP_NOT_BOOKABLE` on creation. A dependency outage returns `503 DEPENDENCY_UNAVAILABLE`. Success and error bodies follow the [common contract](../../docs/api-contract/00_Common.md).

History reads the trip, passenger and seat snapshots saved at creation. Send cancellation requests with an empty body. An owner can cancel an unpaid hold before its deadline or cancel a confirmed booking at least two hours before the stored departure time. Cancelling a confirmed booking carries no refund.

## How seats are reserved

The route passes input through the controller and service to the MySQL model. The model reclaims expired allocations for the requested seats, then inserts the booking, its seat history, and its allocations in one InnoDB transaction. Availability treats confirmed allocations and unexpired holds as taken. An expired hold becomes available immediately, and its allocation can be reclaimed by the next reservation while its original seat history is preserved.

MySQL enforces `UNIQUE (trip_id, seat_number)` on `seat_allocations`. If two requests race, the database accepts only one allocation. An allocation conflict rolls back all changes for the failed request and returns `409 SEAT_CONFLICT` with the conflicting seats in `details.unavailableSeats`. The list is empty when MySQL aborts the transaction before Booking identifies a conflicting seat, so the client can refresh availability and retry. A deadlock rolls back and Booking retries the reservation up to three times in total. If every attempt deadlocks, or a lock wait times out, Booking returns `503 DEPENDENCY_UNAVAILABLE` because the seats may still be free.

Booking sweeps overdue unpaid holds every 30 seconds. Cancellation and expiry update the booking status and delete allocations by booking ID in one transaction. The booking and its seat history remain available, including when a different booking has already reclaimed the seats.

Booking's internal `GET /metrics` exposes `bookings_created_total` with results `success`, `seat_conflict`, `trip_not_bookable` and `error`. It also exposes `booking_status_changes_total` with `to` labels `CONFIRMED`, `CANCELLED` and `EXPIRED`. Each status counter increments only after its change commits.

## Payment results

Payment calls the two internal endpoints. The gateway never routes them, and a missing or wrong key returns `403 FORBIDDEN`.

A payment result has `paymentId`, `paymentReference`, `status: "PAID"`, `amount`, `currency`, `paidAt` and `transactionHash`. All are required, and an invalid field returns `400 VALIDATION_ERROR`. Booking stores the payment ID, reference and paid time. Payment keeps the transaction hash.

Booking confirms in one transaction. It locks the booking row, which cancellation and expiry also lock first, and checks the status, hold, amount and currency. It then clears the hold deadline on the booking's seats. If any seat is no longer held, everything rolls back.

| Response | When | Payment should |
|---|---|---|
| `200` | Confirmed now, or already confirmed by the same payment ID | Stop |
| `409 BOOKING_NOT_PAYABLE` | Expired, cancelled, seats released, wrong amount or currency, confirmed by another payment, or the payment ID belongs to another booking | Flag for reconciliation |
| `503 DEPENDENCY_UNAVAILABLE` | The database was busy and saved nothing | Send the same result again |

## Run and test

From the repository root, with Node.js 22+:

```powershell
npm.cmd ci --ignore-scripts
npm.cmd --prefix services/booking-service ci
npm.cmd --prefix services/booking-service run lint
npm.cmd --prefix services/booking-service test -- --runInBand
```

The Jest tests cover validation, authentication, server-side pricing, request IDs, duplicate-key and deadlock responses, the exact cancellation cutoff, the sweep interval, every response of the internal endpoints, and counter behavior after a failed commit.

For the team stack, configure the root `.env` and run `docker compose up --build -d booking-service`. A fresh Booking database runs every file in `db/init` automatically. An existing one keeps its data and is updated by the migration script (`deploy.sh` runs it on the VM):

```bash
docker compose up -d --wait identity-db schedule-db booking-db payment-db
bash infrastructure/scripts/migrate.sh
```

If the logs show `Booking expiry sweep failed` with `ER_BAD_FIELD_ERROR`, your database is older than Dec 5 and needs this step (issue #54). Running `002_bookings.sql` again does nothing, because the table already exists.

## Verify concurrency with isolated MySQL

Start a disposable MySQL 8.4 database from the repository root. Its data lives in a temporary filesystem, separate from the team volumes.

```powershell
$schema = (Resolve-Path services/booking-service/db/init).Path
docker run --rm -d --name booking-issue4-mysql --tmpfs /var/lib/mysql -p 127.0.0.1:33309:3306 -e MYSQL_DATABASE=booking_integration -e MYSQL_USER=booking_test -e MYSQL_PASSWORD=booking-test-only -e MYSQL_ROOT_PASSWORD=booking-root-test-only --mount "type=bind,source=$schema,target=/docker-entrypoint-initdb.d,readonly" mysql:8.4
docker logs -f booking-issue4-mysql
```

When MySQL reports `ready for connections` on port 3306, stop following logs with Ctrl+C and run:

```powershell
node services/booking-service/tests/mysql-integration.js
```

To use a database on another port, set `$env:BOOKING_INTEGRATION_DB_PORT` first. The schema is read only when the container starts, so after a schema change, start a new container.

The script starts Booking and HTTP doubles for Identity and Schedule. It checks the `bookings` indexes and payment columns, a version 1 trip ID made by MySQL `UUID()`, simultaneous requests for the same seat, multi-seat rollback, and the database uniqueness constraint. It also checks history permissions and ordering, cancellation, expiry, seat reuse, and both counters on Booking's internal `/metrics`. It checks the internal booking response against the stored row, repeated and refused payment results, and confirmation racing cancellation, expiry and seat reclamation. It seeds confirmed bookings in the test database for the cancellation checks.

To send these checks through a local gateway, point its Booking upstream to `127.0.0.1:3003` and set `BOOKING_INTEGRATION_GATEWAY_URL` to the gateway's base URL. The script starts its test Booking instance on port 3003 in this mode.

## Run the 20-request gateway test

Use a local test stack with a passenger login and a scheduled future trip. Find a free seat via `GET /api/bookings/trips/:tripId/availability` on the gateway. From the repository root, set the login's access token without the `Bearer` prefix, the trip UUID, and the free seat number.

```powershell
$env:GATEWAY_URL = 'http://127.0.0.1:8080' # Optional default
$env:BOOKING_TOKEN = '<passenger access token>'
$env:BOOKING_TRIP_ID = '<trip UUID>'
$env:BOOKING_SEAT_NUMBER = '14'
node scripts/double-booking-test.js
```

The script sends 20 simultaneous requests and passes only with one `201`, nineteen `409 SEAT_CONFLICT` responses, and zero `500` responses. It prints the winning booking ID. To rerun, select another free seat or cancel the winning hold with the same passenger token and confirm the seat is available.

## Try the Postman requests

Keep the isolated MySQL database running. Start the dependency doubles in a separate terminal from the repository root:

```powershell
node services/booking-service/tests/fixtures/dependencies.js
```

Copy the printed trip ID and passenger tokens. In another terminal from the root, start Booking:

```powershell
$env:DB_HOST = '127.0.0.1'
$env:DB_PORT = '33309'
$env:DB_NAME = 'booking_integration'
$env:DB_USER = 'booking_test'
$env:DB_PASSWORD = 'booking-test-only'
$env:JWT_SECRET = 'booking-local-test-secret'
$env:INTERNAL_API_KEY = 'booking-local-test-key'
$env:IDENTITY_SERVICE_URL = 'http://127.0.0.1:33003'
$env:SCHEDULE_SERVICE_URL = 'http://127.0.0.1:33003'
npm.cmd --prefix services/booking-service start
```

Import the [Booking Postman collection](postman/booking.postman_collection.json). Set `tripId`, `passengerToken`, and `secondPassengerToken` from the fixture output. Keep `bookingBaseUrl` at `http://127.0.0.1:3003` and run the four requests in order while seats 14 and 15 are free. Allow the five-minute hold to expire before repeating the collection against the same fixture trip. When finished, stop Booking and the doubles with Ctrl+C, then stop the disposable database with `docker stop booking-issue4-mysql`.
