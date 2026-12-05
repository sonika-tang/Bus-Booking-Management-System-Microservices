# Booking & Ticket Service

Booking runs on port 3003 and uses `booking_db` to store bookings, seat history, and active allocations. This branch implements seat availability and booking creation for [issue #4](https://github.com/sonika-tang/Bus-Booking-Management-System-Microservices/issues/4). The [Booking contract](../../docs/api-contract/03_Booking_Service.md) describes the full service.

## Issue #4 checklist

- [x] Booking, seat history and allocation tables with a unique trip/seat key
- [x] Identity and Schedule clients with request-ID forwarding
- [x] Public availability and passenger booking creation with five-minute holds
- [x] Atomic rollback and HTTP 409 for duplicate keys and deadlocks
- [x] Feature tests, real MySQL concurrency checks, and [Postman examples](postman/booking.postman_collection.json)

Booking history views, cancellation, the scheduled expiry job and Payment integration are tracked separately.

## API

| Method and path | Access | Result |
|---|---|---|
| `GET /api/bookings/trips/:tripId/availability` | Public | `200` with `tripId`, `seatCapacity`, `availableSeats` and `unavailableSeats` |
| `POST /api/bookings` | Passenger bearer token | `201 PENDING_PAYMENT` with the booking, passenger and trip snapshots, amount and hold deadline |

Send a trip UUID and one to five unique seat numbers, for example `{ "tripId": "8d2e4b71-0c5a-4f3e-b6a9-1d7c3e5f9a20", "seatNumbers": [14, 15] }`. A seat must be within the trip's capacity. Booking multiplies Schedule's fare by the number of seats and reads the passenger ID from the token. Schedule supplies the trip via `GET /internal/trips/:tripId`. Identity supplies the passenger via `GET /internal/users/:userId`. Both calls forward `X-Request-Id` and use the shared internal key and three-second timeout.

A missing trip returns `404 NOT_FOUND`. A cancelled or departed trip returns `409 TRIP_NOT_BOOKABLE` on creation. A dependency outage returns `503 DEPENDENCY_UNAVAILABLE`. Success and error bodies follow the [common contract](../../docs/api-contract/00_Common.md).

## How seats are reserved

The route passes input through the controller and service to the MySQL model. The model reclaims expired allocations for the requested seats, then inserts the booking, its seat history, and its allocations in one InnoDB transaction. Availability treats confirmed allocations and unexpired holds as taken. An expired hold becomes available immediately, and its allocation can be reclaimed by the next reservation while its original seat history is preserved.

MySQL enforces `UNIQUE (trip_id, seat_number)` on `seat_allocations`. If two requests race, the database accepts only one allocation. An allocation conflict rolls back all changes for the failed request and returns `409 SEAT_CONFLICT` with the conflicting seats in `details.unavailableSeats`. A deadlock also rolls back and returns `409 SEAT_CONFLICT`. The list is empty when MySQL aborts the transaction before Booking identifies a conflicting seat, so the client can refresh availability and retry.

`GET /metrics` exposes `bookings_created_total` with results `success`, `seat_conflict`, `trip_not_bookable` and `error` alongside the shared HTTP metrics.

## Run and test

From the repository root, with Node.js 22+:

```powershell
npm.cmd ci --ignore-scripts
npm.cmd --prefix services/booking-service ci
npm.cmd --prefix services/booking-service run lint
npm.cmd --prefix services/booking-service test -- --runInBand
```

The Jest tests mock external dependencies. They cover validation, authentication, server-side pricing, request IDs, and the HTTP mapping for duplicate-key and deadlock errors.

For the team stack, configure the root `.env` and run `docker compose up --build -d booking-service`. A fresh Booking database loads the migration automatically. Apply it in place for an existing Booking database:

```powershell
docker compose exec -T booking-db sh -c 'MYSQL_PWD=$MYSQL_ROOT_PASSWORD exec mysql -u root booking_db < /docker-entrypoint-initdb.d/002_bookings.sql'
```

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

The script starts Booking and HTTP doubles for Identity and Schedule. It checks the `bookings` indexes and a version 1 trip ID made by MySQL `UUID()`. It fires simultaneous requests for the same seat and checks for one `201`, one `409`, and one allocation. It also attempts `[14, 15]` when seat 14 is held, checks that the losing request leaves zero rows and that seat 15 remains free, and then verifies the database rejects a duplicate allocation made directly for a different booking. It also checks that expired allocations can be reclaimed and confirmed allocations stay unavailable.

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
