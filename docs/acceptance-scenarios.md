# Acceptance scenarios

**Done** means every P1 scenario below passes through the **gateway**, both locally and on the cloud VM, and every DevOps item has its evidence.

The scenarios cover the proposal's test list (11.1, the "Prop." column) plus the contract rules. The team's Postman collection (`postman/`) should follow this order. It becomes the end-to-end demo flow.

## 1. Functional scenarios

| ID | Given | When | Then (expected) | Prop. | Owner |
|---|---|---|---|---|---|
| AS-01 | New email | Register, then log in | `201` user; `200` with `accessToken` (`role: PASSENGER`) | 1 | Identity |
| AS-02 | Seeded admin | Log in | `200`; the token has `role: ADMIN` | 2 | Identity |
| AS-03 | Admin token | Create a bus, a route, then a trip | `201` each; the trip is `SCHEDULED` with `fare` in whole KHR | 10 | Schedule |
| AS-04 | Seed trips exist | Search with origin, destination and date | `200` with matching future trips, sorted by departure. A missing parameter gives `400 VALIDATION_ERROR`. | 3 | Schedule |
| AS-05 | A trip | Get the trip details and its seat availability | `200` trip; `200` with `availableSeats` and `unavailableSeats` | 4 | Schedule, Booking |
| AS-06 | Passenger A | Book seats `[14, 15]` | `201 PENDING_PAYMENT`, `totalAmount = fare × 2`, `holdExpiresAt` = now + 5 minutes | 5 | Booking |
| AS-07 | AS-06 done | Passenger B books seat 14 | **`409 SEAT_CONFLICT`** with `details.unavailableSeats: [14]` | 6 | Booking |
| AS-07b | Two passengers | Book the same free seat **at the same time** | Exactly one `201` and one `409` | 6 | Booking |
| AS-08 | AS-06 booking | Passenger A creates a payment | `201 PENDING`; amount and currency come from the booking; `provider` is `BAKONG`; `expiresAt = holdExpiresAt` | 9 | Payment |
| AS-09 | AS-08 payment | Pay the KHQR in a Bakong (SIT) banking app, then `check` | `PAID`; `bookingStatus: CONFIRMED`. A second `check` changes nothing (idempotent). | 9 | Payment, Booking |
| AS-10 | A pending booking | Wait past the 5-minute hold without paying | The booking is `EXPIRED` and its seats are available again | — | Booking |
| AS-11 | Passenger A | List my bookings; open Passenger B's booking | `200` with own bookings only; `404` for B's booking | 7 | Booking |
| AS-12 | A confirmed booking more than 2 hours before departure | Cancel it | `200 CANCELLED`; the seat becomes available; no refund is claimed | 8 | Booking |
| AS-13 | Admin cancels a trip | A passenger books it | **`409 TRIP_NOT_BOOKABLE`** | 11 | Schedule, Booking |
| AS-14 | Passenger token or no token | Call an admin endpoint | `403 FORBIDDEN`, or `401 UNAUTHORIZED` without a token | 12 | All |
| AS-15 | Anyone | Call `/internal/...` or `/metrics` through the gateway | `404`: never exposed | — | Gateway |
| AS-16 | `schedule-service` stopped | Create a booking | `503 DEPENDENCY_UNAVAILABLE`. The other services stay healthy. | — | Booking, Gateway |

Every error uses the contract's error shape.

## 2. DevOps acceptance

| # | Criterion | Evidence for the report and demo | 
|---|---|---|
| D1 | 4 independent services, each talking to at least one other | Architecture diagram; Loki lines showing Booking → Schedule and Payment → Booking calls | 
| D2 | One database per service, no direct cross-database access | Compose networks (`<name>-data`); 4 database containers | 
| D3 | A Dockerfile per service; the stack starts from a clean checkout | `docker compose up --build -d` → `docker compose ps` all healthy | 
| D4 | CI runs tests and builds images | A green GitHub Actions run, opened and explained stage by stage | 
| D5 | Versioned images in a registry | Registry page showing `bus-booking-<service>:<sha>` | 
| D6 | Deployed to the cloud | Public URL; `healthcheck.sh http://<vm-ip>` passes; AS-01 to AS-09 pass on the VM | 
| D7 | Centralized logs | Loki: filter by service and level; follow AS-07's request ID across the gateway and booking-service | 
| D8 | Metrics dashboard | Grafana: request rate, latency, errors, plus booking and payment panels with real traffic |
| D9 | Observability interpreted | One prepared explanation: "this 409 spike is AS-07; here is the log line; here is the metric" | 
| D10 | Every member can explain the whole system | Each member presents their service and answers one question about another service | 
| D11 | Real Bakong only, no fake payments | `provider: BAKONG` in the demo (SIT); a payment is `PAID` only after Bakong confirms it |
