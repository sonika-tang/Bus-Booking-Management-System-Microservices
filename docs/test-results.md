# Test results: acceptance scenarios

**Issue:** #25 · **Tested by:** Keo Sivmey (Member 2) · **Date:** 2026-12-08 to 2026-12-10

| | |
|---|---|
| **Local** | Docker Compose (`docker-compose.yml` + `docker-compose.dev.yml`), fresh databases (`docker compose down -v` first). Runs 1 and 2 on `13e93c4` (before Payment #45), run 3 on `5b1ced3` (after #45) |
| **VM** | `http://34.87.124.138`, deployed by the pipeline, with Payment #45 and the real Bakong provider |
| **E2E tool** | Newman, collection `postman/e2e.postman_collection.json` (#13, PR #49) |

**Summary:** every scenario passes. On the VM, the E2E passes **twice in a row with 0 failures**, and one **real Bakong payment** confirmed a booking (AS-09). Payments aren't tested on laptops (team decision: no Bakong token on laptops), so locally AS-09 is covered by the VM run. One CI failure was found on `main` (frontend test, #46).

## 1. Functional scenarios

| ID | Scenario | Local | VM | Evidence |
|---|---|---|---|---|
| AS-01 | Register, then log in | ✅ | ✅ | [e2e-run-1.xml](evidence/e2e-run-1.xml), [e2e-run-2.xml](evidence/e2e-run-2.xml), [e2e-run-3.xml](evidence/e2e-run-3.xml), [e2e-vm-run-1.xml](evidence/e2e-vm-run-1.xml), [e2e-vm-run-2.xml](evidence/e2e-vm-run-2.xml) |
| AS-02 | Seeded admin logs in, token has `role: ADMIN` | ✅ | ✅ | E2E runs, [d6-vm-admin-login.txt](evidence/d6-vm-admin-login.txt), [d6-vm-admin-page.png](evidence/d6-vm-admin-page.png) |
| AS-03 | Admin creates a bus, a route and a trip | ✅ | ✅ | E2E runs |
| AS-04 | Search trips (and `400` without a date) | ✅ | ✅ | E2E runs, [d6-vm-readonly-checks.txt](evidence/d6-vm-readonly-checks.txt) |
| AS-05 | Trip details and seat availability | ✅ | ✅ | same |
| AS-06 | Book seats `[14, 15]` → `201 PENDING_PAYMENT`, 5-minute hold | ✅ | ✅ | E2E runs |
| AS-07 | Passenger B books seat 14 → `409 SEAT_CONFLICT` | ✅ | ✅ | E2E runs |
| AS-07b | Same seat booked at the same time | ✅ 20 parallel requests → exactly one `201` and nineteen `409 SEAT_CONFLICT`, no `5xx` | — (local only, as #25 asks) | [double-booking.txt](evidence/double-booking.txt) |
| AS-08 | Create a payment | ✅ (run 3) | ✅ | E2E runs: `201 PENDING`, `provider: BAKONG` with a KHQR, amount from the booking, same payment on retry, `404` for another passenger, `mock-pay` gives `404` |
| AS-09 | Pay the KHQR in a banking app, then `check` → `PAID`, booking `CONFIRMED` | Not tested (no Bakong token on laptops) | ✅ Real payment: booking `BK-5E9J2M`, 100 KHR, `Confirmed` one minute after paying | [as09-vm-real-payment-confirmed.png](evidence/as09-vm-real-payment-confirmed.png), screen recording in the team's Telegram group |
| AS-10 | Unpaid booking expires after 5 minutes | ✅ `BK-BGZMP7` became `EXPIRED` at exactly +5 min, seat 9 available again | — | [hold-expiry.txt](evidence/hold-expiry.txt) |
| AS-11 | My bookings only; `404` for another passenger's booking | ✅ | ✅ | E2E runs |
| AS-12 | Cancel a booking → seats free again | ⚠️ | ⚠️ | E2E runs: cancelling frees the seats, a second cancel gives `409 BOOKING_NOT_CANCELLABLE`, and paying a cancelled booking gives `409 BOOKING_NOT_PAYABLE`. Cancelling a **confirmed** booking was not tested, to keep `BK-5E9J2M` as evidence. |
| AS-13 | Book a cancelled trip → `409 TRIP_NOT_BOOKABLE` | ✅ | ✅ | E2E runs |
| AS-14 | Passenger → admin endpoint `403`; no token `401` | ✅ | ✅ | E2E runs |
| AS-15 | `/internal/...` and `/metrics` through the gateway → `404` | ✅ | ✅ | E2E runs |
| AS-16 | `schedule-service` stopped → booking gives `503 DEPENDENCY_UNAVAILABLE`, others stay healthy | ✅ | — (local only, as #25 asks) | [service-down.txt](evidence/service-down.txt) |

**E2E totals**

| Run | Where | Requests | Assertions | Failed | Note |
|---|---|---|---|---|---|
| 1, 2 | Local, before #45 | 43 | 65 | 6 | Payment `check` and `mock-pay` didn't exist yet |
| 3 | Local, after #45 | 42 | 63 | 1 | `Check before paying` → `503`: no Bakong token on laptops (expected) |
| VM 1, VM 2 | VM | 42 | 62, 63 | **0** | Run 2 also covers "route already exists → `400`" |

**Contract note:** `acceptance-scenarios.md` says `expiresAt = holdExpiresAt` for AS-08, but the Payment contract (#45) ends the QR 60 seconds before the hold (`PAYMENT_QR_HOLD_BUFFER_SECONDS`). The E2E follows the contract.

## 2. DevOps items

| ID | Item | Result | Evidence |
|---|---|---|---|
| D1 | 4 services calling each other | ✅ One request ID logged by gateway, booking, schedule and identity | [d7-loki-request-trace.png](evidence/d7-loki-request-trace.png), [architecture diagram](micro_service_architecture_diagram.png) |
| D2 | One database per service | ✅ 4 private `*-data` networks, each with only its service and its database | [d2-networks.txt](evidence/d2-networks.txt) |
| D3 | Stack starts from a clean checkout | ✅ All containers healthy after `up --build -d` on fresh volumes | [d3-compose-ps.txt](evidence/d3-compose-ps.txt) |
| D4 | CI runs tests and builds images | ⚠️ All checks green on #42 (16/16). Since #44, `Test (frontend)` fails on `main` (#46). | [d4-ci-green-pr42.png](evidence/d4-ci-green-pr42.png), [d4-ci-test-run.png](evidence/d4-ci-test-run.png) |
| D5 | Versioned images in a registry | ✅ 5 images in ghcr.io, tagged with the commit SHA and `latest` | [d5-registry-packages.png](evidence/d5-registry-packages.png), [d5-registry-schedule-tags.png](evidence/d5-registry-schedule-tags.png) |
| D6 | Deployed to the cloud | ✅ Public URL works, `healthcheck.sh http://34.87.124.138` passes, the E2E passes twice on the VM, and AS-09 passed with a real payment | [d6-deploy-run.png](evidence/d6-deploy-run.png), [d6-vm-frontend.png](evidence/d6-vm-frontend.png), [d6-vm-health.txt](evidence/d6-vm-health.txt), section 3 |
| D7 | Centralized logs | ✅ Loki: one `409` request followed across 4 containers by `requestId` | [d7-loki-request-trace.png](evidence/d7-loki-request-trace.png), [d7-loki-409-detail.png](evidence/d7-loki-409-detail.png) |
| D8 | Metrics dashboard | ✅ Request rate, p95 latency, status codes with real traffic. The booking and payment panels come with #23. | [d8-grafana-overview.png](evidence/d8-grafana-overview.png) |
| D9 | Observability interpreted | ✅ The `409` spike at 00:34 is the AS-07b test; the log line `2a24eec9…` is one of those requests; `5xx` stayed at 0 | [d8-grafana-409-spike.png](evidence/d8-grafana-409-spike.png) |
| D10 | Every member explains the system | Presentation | — |
| D11 | Real Bakong only, no fake payments | ✅ `provider: BAKONG` on every payment; `mock-pay` returns `404`; a booking stays `PENDING_PAYMENT` until Bakong confirms a real payment | E2E runs, [as09-vm-real-payment-confirmed.png](evidence/as09-vm-real-payment-confirmed.png) |

## 3. On the VM

**Public URL:** http://34.87.124.138 (see [d6-vm-frontend.png](evidence/d6-vm-frontend.png))

| Check | Result | Evidence |
|---|---|---|
| `healthcheck.sh http://34.87.124.138` (gateway, 4 services with their databases, frontend) | ✅ `OK: all health checks pass` | [d6-vm-health.txt](evidence/d6-vm-health.txt) |
| Read-only checks: AS-04, AS-05, AS-14 (no token), AS-15 | ✅ Pass | [d6-vm-readonly-checks.txt](evidence/d6-vm-readonly-checks.txt) |
| AS-02 admin login | ✅ `role: ADMIN`, admin pages open | [d6-vm-admin-login.txt](evidence/d6-vm-admin-login.txt), [d6-vm-admin-page.png](evidence/d6-vm-admin-page.png) |
| Full E2E (AS-01 to AS-08, AS-11 to AS-15), twice in a row | ✅ 0 failures both times | [e2e-vm-run-1.xml](evidence/e2e-vm-run-1.xml), [e2e-vm-run-2.xml](evidence/e2e-vm-run-2.xml) |
| AS-09 one real Bakong payment | ✅ `BK-5E9J2M` (100 KHR) `Confirmed` | [as09-vm-real-payment-confirmed.png](evidence/as09-vm-real-payment-confirmed.png) |

The E2E created test data on the VM: test passengers, an `E2E-…` bus and trips that it cancels at the end.

## 4. Bugs found

| Bug | Owner | Status |
|---|---|---|
| Payment `check` endpoint missing (blocked AS-09) | Payment (#9) | ✅ Fixed in #45 |
| Frontend CI test `auth.test.jsx > returns to login when the token expires while the page is open` fails on `main`. Cause: in `AuthProvider.jsx` the expiry `setTimeout` can fire ~1 ms before `Date.now()` reaches `expiresAt`; the check is then false and the timer isn't rescheduled, so the session never expires on its own. | Frontend | Open: #46 |
