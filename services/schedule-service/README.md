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

- [ ] `buses`, `routes` and `trips` tables, plus **seed data with dates relative to `NOW()`**: 5 cities, 3 buses, 4 routes, trips for the next 7 days
- [ ] `GET /internal/trips/:tripId` (returns the Trip object, any status). **Booking needs this by Day 2.**
- [ ] `GET /api/schedule/trips/search` (origin, destination and date are required; `400 VALIDATION_ERROR` otherwise)
- [ ] `GET /api/schedule/trips/:tripId`
- [ ] Admin: create and list buses, create and list routes, create trip, cancel trip (`409 INVALID_STATUS_CHANGE`)
- [ ] Tests and Postman requests (folder "02 Schedule")
- [ ] P2: locations, admin trip list, bus and route updates

## Notes

- **Phnom Penh day → UTC range:** `date=2026-12-05` means `2026-12-04T17:00:00Z` up to (not including) `2026-12-05T17:00:00Z`.
- `fare` is a whole number of riel (`INT UNSIGNED`). The currency comes from `config.currency` (`KHR`).
- The Trip object shape is a **cross-service contract**: Booking reads `status`, `departureTime`, `fare` and `bus.seatCapacity`. Don't rename fields without Member 3.

## Done when

All P1 endpoints match the contract, seed trips appear in search, the tests pass, the Postman folder is complete, and `/health/schedule` returns 200 in Docker Compose.
