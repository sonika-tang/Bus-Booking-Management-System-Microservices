# Route & Schedule Service

| | |
|---|---|
| **Owner** | Member 2 — Keo Sivmey |
| **Port** | 3002 |
| **Database** | `schedule_db` |
| **Gateway prefix** | `/api/schedule/` |
| **Calls** | No other service |
| **Called by** | Booking |

Shared rules are in [00_Common.md](00_Common.md).

**Owns:** buses, routes, trips, fares, seat capacity and trip status. **Doesn't own:** bookings or booked seats.

## Endpoints

| Method | Path | Auth | P | Purpose |
|---|---|---|---|---|
| GET | `/api/schedule/trips/search?origin=&destination=&date=` | Public | P1 | Future `SCHEDULED` trips, sorted by departure |
| GET | `/api/schedule/trips/:tripId` | Public | P1 | Trip details (any status) |
| POST | `/api/schedule/buses` | ADMIN | P1 | Create a bus |
| GET | `/api/schedule/buses` | ADMIN | P1 | List buses |
| POST | `/api/schedule/routes` | ADMIN | P1 | Create a route |
| GET | `/api/schedule/routes` | ADMIN | P1 | List routes |
| POST | `/api/schedule/trips` | ADMIN | P1 | Create a trip |
| PATCH | `/api/schedule/trips/:tripId/status` | ADMIN | P1 | Cancel a trip: `{ "status": "CANCELLED" }` |
| GET | `/api/schedule/trips?date=` | ADMIN | P2 | All trips on a date, any status |
| GET | `/api/schedule/locations` | Public | P2 | List of cities (for frontend dropdowns) |
| PATCH | `/api/schedule/buses/:busId` | ADMIN | P2 | Update a bus |
| PATCH | `/api/schedule/routes/:routeId` | ADMIN | P2 | Update a route |
| GET | `/internal/trips/:tripId` | Internal key | P1 | Called by Booking. Returns the Trip object, any status. |

## Request bodies

| Endpoint | Body | Rules |
|---|---|---|
| Create bus | `{ name, plateNumber, seatCapacity }` | `seatCapacity` is 10–60. `plateNumber` is unique. |
| Create route | `{ origin, destination }` | Origin and destination must be different. |
| Create trip | `{ busId, routeId, departureTime, arrivalTime?, fare }` | Departure is in the future. Arrival is after departure. `fare` is a whole number of riel greater than 0. Currency comes from config (`KHR`). |

## Trip object

Returned by search, trip details and the internal endpoint.

```json
{
  "tripId": "8d2e4b71-0c5a-4f3e-b6a9-1d7c3e5f9a20",
  "status": "SCHEDULED",
  "route": { "routeId": "1a9b...", "origin": "Phnom Penh", "destination": "Siem Reap" },
  "bus": { "busId": "6e8f...", "name": "Express 01", "plateNumber": "2A-1234", "seatCapacity": 40 },
  "departureTime": "2026-12-05T01:00:00Z",
  "arrivalTime": "2026-12-05T07:00:00Z",
  "fare": 50000,
  "currency": "KHR"
}
```

## Rules

**Search**
- All 3 parameters are required. City names match regardless of upper or lower case.
- `date` covers 00:00–24:00 Phnom Penh time.
- Search returns no seat counts, because Schedule doesn't know about bookings. The client calls Booking's availability endpoint for that.

**Trip status**
- The only allowed change is `SCHEDULED` → `CANCELLED`. Anything else returns `409 INVALID_STATUS_CHANGE`.
- Existing bookings on a cancelled trip stay as they are and are handled manually.

**Seed data**
- 5 cities, 3 buses, 4 routes, and trips for the **next 7 days counted from when the seed runs**.
- Because the dates are relative, the demo always has future trips.

**P2 only**
- Checking that a bus isn't scheduled on two overlapping trips.

## Environment variables

`CURRENCY=KHR`, plus the shared variables.
