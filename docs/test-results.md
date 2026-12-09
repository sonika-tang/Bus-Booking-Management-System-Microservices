# Test results: acceptance scenarios

**Issue:** #25 · **Tested by:** Keo Sivmey (Member 2) · **Date:** 2026-12-08/09

| | |
|---|---|
| **Environment** | Local, Docker Compose (`docker-compose.yml` + `docker-compose.dev.yml`, `--profile monitoring`), fresh databases (`docker compose down -v` first) |
| **Code tested** | `13e93c4` (same application code as `main` at `5fc5e9a`; the only later change is the deploy workflow) |
| **Gateway** | `http://localhost:8080` |
| **E2E tool** | Newman, collection `postman/e2e.postman_collection.json` (PR for #13), run twice in a row |
| **VM** | `http://34.87.124.138`, deployed by Deploy run #1 for `5fc5e9a`. Results: section 3 |

**Summary:** every scenario passes locally **except AS-08, AS-09 and part of AS-12**, which are blocked by Payment #9 (`check` and `mock-pay` endpoints not merged yet). One CI failure was found on `main` (frontend test, section 4).

## 1. Functional scenarios (local)

| ID | Scenario | Result | Evidence |
|---|---|---|---|
| AS-01 | Register, then log in | ✅ Pass | [e2e-run-1.xml](evidence/e2e-run-1.xml), [e2e-run-2.xml](evidence/e2e-run-2.xml) |
| AS-02 | Seeded admin logs in | ✅ Pass | same |
| AS-03 | Admin creates a bus, a route and a trip | ✅ Pass | same |
| AS-04 | Search trips (and `400` without a date) | ✅ Pass | same |
| AS-05 | Trip details and seat availability | ✅ Pass | same |
| AS-06 | Book seats `[14, 15]` → `201 PENDING_PAYMENT`, 5-minute hold | ✅ Pass | same |
| AS-07 | Passenger B books seat 14 → `409 SEAT_CONFLICT` | ✅ Pass | same |
| AS-07b | Same seat booked at the same time | ✅ Pass: 20 parallel requests → exactly one `201` and nineteen `409 SEAT_CONFLICT`, no `5xx` | [double-booking.txt](evidence/double-booking.txt) |
| AS-08 | Create a payment | ⚠️ Partly: `201 PENDING`, amount from the booking, `expiresAt = holdExpiresAt`, same payment on retry, `404` for another passenger. Paying is blocked (AS-09). | E2E runs |
| AS-09 | Pay, then `check` → `PAID`, booking `CONFIRMED` | ❌ Blocked: `POST /api/payments/:id/mock-pay` and `/check` return `404` (Payment #9 not merged) | E2E runs (folder 4 failures) |
| AS-10 | Unpaid booking expires after 5 minutes | ✅ Pass: `BK-BGZMP7` became `EXPIRED` at exactly +5 min, seat 9 available again | [hold-expiry.txt](evidence/hold-expiry.txt) |
| AS-11 | My bookings only; `404` for another passenger's booking | ✅ Pass | E2E runs |
| AS-12 | Cancel a booking → seat free again | ⚠️ Partly: cancelling works and frees the seats, and a second cancel gives `409 BOOKING_NOT_CANCELLABLE`. Not tested on a **confirmed** booking (needs AS-09). | E2E runs |
| AS-13 | Book a cancelled trip → `409 TRIP_NOT_BOOKABLE` | ✅ Pass | E2E runs |
| AS-14 | Passenger → admin endpoint `403`; no token `401` | ✅ Pass | E2E runs |
| AS-15 | `/internal/...` and `/metrics` through the gateway → `404` | ✅ Pass | E2E runs |
| AS-16 | `schedule-service` stopped → booking gives `503 DEPENDENCY_UNAVAILABLE`, others stay healthy | ✅ Pass | [service-down.txt](evidence/service-down.txt) |

E2E totals (both runs identical): 43 requests, 65 assertions, 6 failed. All failures are in folder 4 (Payment) and the "payment stays PAID" check in folder 5, all caused by AS-09.

## 2. DevOps items

| ID | Item | Result | Evidence |
|---|---|---|---|
| D1 | 4 services calling each other | ✅ One request ID logged by gateway, booking, schedule and identity | [d7-loki-request-trace.png](evidence/d7-loki-request-trace.png), [architecture diagram](micro_service_architecture_diagram.png) |
| D2 | One database per service | ✅ 4 private `*-data` networks, each with only its service and its database | [d2-networks.txt](evidence/d2-networks.txt) |
| D3 | Stack starts from a clean checkout | ✅ All containers healthy after `up --build -d` on fresh volumes | [d3-compose-ps.txt](evidence/d3-compose-ps.txt) |
| D4 | CI runs tests and builds images | ⚠️ All checks green on #42 (16/16). Since #44, `Test (frontend)` fails on `main` (#46). | [d4-ci-green-pr42.png](evidence/d4-ci-green-pr42.png), [d4-ci-test-run.png](evidence/d4-ci-test-run.png) |
| D5 | Versioned images in a registry | ✅ 5 images in ghcr.io, tagged with the commit SHA and `latest` | [d5-registry-packages.png](evidence/d5-registry-packages.png), [d5-registry-schedule-tags.png](evidence/d5-registry-schedule-tags.png) |
| D6 | Deployed to the cloud | ⚠️ Public URL works, `healthcheck.sh http://34.87.124.138` passes, and the read-only scenarios pass on the VM. The full E2E on the VM is not run yet (section 3). | [d6-deploy-run.png](evidence/d6-deploy-run.png), [d6-vm-frontend.png](evidence/d6-vm-frontend.png), [d6-vm-health.txt](evidence/d6-vm-health.txt) |
| D7 | Centralized logs | ✅ Loki: one `409` request followed across 4 containers by `requestId` | [d7-loki-request-trace.png](evidence/d7-loki-request-trace.png), [d7-loki-409-detail.png](evidence/d7-loki-409-detail.png) |
| D8 | Metrics dashboard | ✅ Request rate, p95 latency, status codes with real traffic | [d8-grafana-overview.png](evidence/d8-grafana-overview.png) |
| D9 | Observability interpreted | ✅ The `409` spike at 00:34 is the AS-07b test; the log line `2a24eec9…` is one of those requests; `5xx` stayed at 0 | [d8-grafana-409-spike.png](evidence/d8-grafana-409-spike.png) |
| D10 | Every member explains the system | Presentation | — |
| D11 | Mock clearly labelled | ⏳ Depends on Payment #9 | — |

## 3. On the VM

**Public URL:** http://34.87.124.138 (frontend loads, see [d6-vm-frontend.png](evidence/d6-vm-frontend.png))

| Check | Result | Evidence |
|---|---|---|
| `healthcheck.sh http://34.87.124.138` (gateway, 4 services with their databases, frontend) | ✅ `OK: all health checks pass` | [d6-vm-health.txt](evidence/d6-vm-health.txt) |
| AS-04 search, and `400` without a date | ✅ Pass | [d6-vm-readonly-checks.txt](evidence/d6-vm-readonly-checks.txt) |
| AS-05 trip details and availability | ✅ Pass | same |
| AS-14 no token → `401` | ✅ Pass | same |
| AS-15 `/internal` and `/metrics` → `404` | ✅ Pass | same |
| Full E2E (AS-01 to AS-09, AS-11 to AS-13) | ⏳ Not run: it logs in as admin, and the VM admin password is kept by the team lead | — |

These checks only read data, so they change nothing on the VM.

## 4. Bugs found

| Bug | Owner | Status |
|---|---|---|
| Payment `check` and `mock-pay` endpoints missing (blocks AS-09) | Payment (#9) | Fix in PR #45, not merged yet |
| Frontend CI test `auth.test.jsx > returns to login when the token expires while the page is open` fails on `main`. Cause: in `AuthProvider.jsx` the expiry `setTimeout` can fire ~1 ms before `Date.now()` reaches `expiresAt`; the check is then false and the timer isn't rescheduled, so the session never expires on its own. | Frontend | Open: #46 |