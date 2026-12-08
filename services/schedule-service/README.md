# Route & Schedule Service

| | |
|---|---|
| **Owner** | Member 2, Keo Sivmey |
| **Port** | 3002 |
| **Database** | `schedule_db` |
| **Contract** | [02_Schedule_Service.md](../../docs/api-contract/02_Schedule_Service.md) |

**Owns:** buses, seat capacity, routes, trips, fares (whole KHR) and trip status. It's the source of truth for trip data.

**Doesn't own:** bookings or booked seats.

**Called by:** Booking (`GET /internal/trips/:tripId`). **Calls:** nothing.

## Folder structure

```text
schedule-service/
├── src/
│   ├── config/        index.js (settings), env.js, db.js           provided
│   ├── routes/        index.js                                     TODO: add trip, bus, route and internal routes
│   ├── controllers/   health.controller.js                         TODO: add your controllers
│   ├── services/      business rules                               TODO: create
│   ├── models/        SQL on schedule_db                           TODO: create
│   ├── middleware/    request ID, logging, auth, errors            shared
│   ├── utils/         AppError, logger, metrics                    shared
│   └── app.js, server.js                                           shared
├── tests/             template.test.js (shared)                    TODO: add one test file per feature
├── db/init/           001_init.sql                                 TODO: tables + seed data
└── Dockerfile, package.json                                        provided
```

## Run and test

```bash
npm test && npm run lint     # in this folder, after `npm install` at the repo root; no database needed

# from the repo root
docker compose up --build -d schedule-service
docker compose logs -f schedule-service
curl "http://localhost:8080/api/schedule/trips/search?origin=Phnom%20Penh&destination=Siem%20Reap&date=2026-12-05"
```

## Tasks (P1 first)

- [x] `buses`, `routes` and `trips` tables, plus **seed data with dates relative to `NOW()`**: 5 cities, 3 buses, 4 routes, trips for the next 7 days
- [x] `GET /internal/trips/:tripId` (returns the Trip object, any status). **Booking needs this by Day 2.**
- [x] `GET /api/schedule/trips/search` (origin, destination and date are required; `400 VALIDATION_ERROR` otherwise)
- [x] `GET /api/schedule/trips/:tripId`
- [x] Admin: create and list buses, create and list routes, create trip, cancel trip (`409 INVALID_STATUS_CHANGE`)
- [x] Tests and Postman requests (folder "02 Schedule")
- [x] P2: locations, admin trip list, bus and route updates

## Notes

- **Phnom Penh day → UTC range:** `date=2026-12-05` means `2026-12-04T17:00:00Z` up to (not including) `2026-12-05T17:00:00Z`.
- `fare` is a whole number of riel (`INT UNSIGNED`). The currency comes from `config.currency` (`KHR`).
- The Trip object shape is a **cross-service contract**: Booking reads `status`, `departureTime`, `fare` and `bus.seatCapacity`. Don't rename fields without Member 3.

- **Seed data:** 5 cities, 3 buses, 4 routes (all from Phnom Penh) and 6 daily departures for today + the next 7 Phnom Penh days (48 trips).
  The daily 20:00 Phnom Penh → Siem Reap trip costs **100 riel**, for real payment tests.
  Dates are computed from `UTC_TIMESTAMP()` when the database is first created. To get fresh dates: `docker compose down -v` (deletes **all** local databases).
- **Locations:** `GET /api/schedule/locations` returns `{ "data": ["Battambang", "Kampot", ...] }`, the distinct cities on routes.
- **Internal API:** `GET /internal/trips/:tripId` needs `X-Internal-Key`. 403 without it, 404 for an unknown trip. Not routed by the gateway: test it with `docker-compose.dev.yml` (port 3002).

- **Admin endpoints** need an `ADMIN` token: 401 without a token, 403 for a passenger.
  Until Identity's login exists, make a local test token signed with your `.env` `JWT_SECRET` (see the Postman "Admin" folder; put `adminToken` / `passengerToken` in a Postman environment, never in the collection file).
- **Duplicates:** an existing plate number or route returns `400 VALIDATION_ERROR` (the contract has no 409 code for duplicates).
- **Trip times** must be ISO 8601 with a timezone (`2026-12-05T01:00:00Z` or `+07:00`). Unknown `busId` / `routeId` → 400.
- **Cancel:** `PATCH /api/schedule/trips/:tripId/status` with `{ "status": "CANCELLED" }`. Only `SCHEDULED` → `CANCELLED` is allowed; anything else → 409. A cancelled trip disappears from search but still appears in the admin list (`GET /api/schedule/trips?date=`).

## Done when

All P1 endpoints match the contract, seed trips appear in search, the tests pass, the Postman folder is complete, and `/health/schedule` returns 200 in Docker Compose.
