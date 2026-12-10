# Test results: acceptance scenarios

Issue #25. Tested by Keo Sivmey (Member 2), 8 to 10 Dec 2026.

- **Local:** Docker Compose on fresh databases. Runs 1 and 2 on `13e93c4` (before #45), run 3 on `5b1ced3` (after #45).
- **VM:** http://34.87.124.138, deployed by the pipeline, real Bakong.
- **E2E:** Newman with `postman/e2e.postman_collection.json` (#13, PR #49).

All scenarios pass on the VM. Payments aren't tested on laptops (no Bakong token there), so AS-09 is VM only. D8 is still missing the booking and payment panels (#23).

## 1. Functional scenarios

E2E = the Newman runs: [local 1](evidence/e2e-run-1.xml), [local 2](evidence/e2e-run-2.xml), [local 3](evidence/e2e-run-3.xml), [VM 1](evidence/e2e-vm-run-1.xml), [VM 2](evidence/e2e-vm-run-2.xml).

| ID | Scenario | Local | VM | Evidence |
|---|---|---|---|---|
| AS-01 | Register, then log in | Pass | Pass | E2E |
| AS-02 | Admin login, `role: ADMIN` | Pass | Pass | E2E, [login](evidence/d6-vm-admin-login.txt), [page](evidence/d6-vm-admin-page.png) |
| AS-03 | Admin creates bus, route, trip | Pass | Pass | E2E |
| AS-04 | Search trips; `400` without date | Pass | Pass | E2E, [VM checks](evidence/d6-vm-readonly-checks.txt) |
| AS-05 | Trip details and seats | Pass | Pass | E2E, [VM checks](evidence/d6-vm-readonly-checks.txt) |
| AS-06 | Book seats 14, 15 → `201 PENDING_PAYMENT` | Pass | Pass | E2E |
| AS-07 | Seat 14 again → `409 SEAT_CONFLICT` | Pass | Pass | E2E |
| AS-07b | Same seat at the same time | Pass (1 × `201`, 19 × `409`) | Local only (#25) | [double-booking.txt](evidence/double-booking.txt) |
| AS-08 | Create a payment | Pass (run 3) | Pass | E2E |
| AS-09 | Pay KHQR → `PAID`, `CONFIRMED`; second `check` changes nothing | Not tested (no token) | Pass (`BK-5E9J2M`, `BK-M7HKHQ`) | [screenshot](evidence/as09-vm-real-payment-confirmed.png), [as09-as12-vm-confirmed-cancel.txt](evidence/as09-as12-vm-confirmed-cancel.txt) |
| AS-10 | Unpaid booking expires after 5 min | Pass (`BK-BGZMP7`) | Pass (`BK-RFYBMR`; `EXPIRED` within 2 min grace) | [local](evidence/hold-expiry.txt), [VM](evidence/as10-vm-hold-expiry.txt) |
| AS-11 | Own bookings only; `404` for others | Pass | Pass | E2E |
| AS-12 | Cancel a booking → seats free | Pass (pending booking) | Pass (confirmed `BK-M7HKHQ`) | E2E, [as09-as12-vm-confirmed-cancel.txt](evidence/as09-as12-vm-confirmed-cancel.txt) |
| AS-13 | Book a cancelled trip → `409 TRIP_NOT_BOOKABLE` | Pass | Pass | E2E |
| AS-14 | Passenger → admin `403`; no token `401` | Pass | Pass | E2E |
| AS-15 | `/internal`, `/metrics` via gateway → `404` | Pass | Pass | E2E |
| AS-16 | `schedule-service` down → `503`, others healthy | Pass | Local only (#25) | [service-down.txt](evidence/service-down.txt) |

### E2E runs

| Run | Where | Requests | Assertions | Failed | Why |
|---|---|---|---|---|---|
| 1, 2 | Local, before #45 | 43 | 65 | 6 | Payment `check` didn't exist yet |
| 3 | Local, after #45 | 42 | 63 | 1 | `check` → `503`, no Bakong token on laptops (expected) |
| VM 1, VM 2 | VM | 42 | 62, 63 | 0 | |

Note: `acceptance-scenarios.md` says `expiresAt = holdExpiresAt` for AS-08, but the Payment contract (#45) ends the QR 60 seconds earlier (`PAYMENT_QR_HOLD_BUFFER_SECONDS`). The E2E follows the contract.

## 2. DevOps items

| ID | Item | Result | Evidence |
|---|---|---|---|
| D1 | 4 services calling each other | Pass | [Booking → Schedule](evidence/d7-loki-request-trace.png), [Payment → Booking](evidence/d1-loki-payment-to-booking.txt), [diagram](micro_service_architecture_diagram.png) |
| D2 | One database per service | Pass | [d2-networks.txt](evidence/d2-networks.txt) |
| D3 | Starts from a clean checkout | Pass | [d3-compose-ps.txt](evidence/d3-compose-ps.txt) |
| D4 | CI tests and builds images | Pass | [d4-ci-green-pr42.png](evidence/d4-ci-green-pr42.png), [d4-ci-test-run.png](evidence/d4-ci-test-run.png) |
| D5 | Versioned images in a registry | Pass | [d5-registry-packages.png](evidence/d5-registry-packages.png), [d5-registry-schedule-tags.png](evidence/d5-registry-schedule-tags.png) |
| D6 | Deployed to the cloud | Pass | [d6-deploy-run.png](evidence/d6-deploy-run.png), [d6-vm-frontend.png](evidence/d6-vm-frontend.png), [d6-vm-health.txt](evidence/d6-vm-health.txt) |
| D7 | Centralized logs | Pass | [d7-loki-request-trace.png](evidence/d7-loki-request-trace.png), [d7-loki-409-detail.png](evidence/d7-loki-409-detail.png) |
| D8 | Metrics dashboard | Partly: booking and payment panels missing (#23) | [d8-grafana-overview.png](evidence/d8-grafana-overview.png) |
| D9 | Observability explained | Pass: the `409` spike at 00:34 is AS-07b | [d8-grafana-409-spike.png](evidence/d8-grafana-409-spike.png) |
| D10 | Every member explains the system | In the presentation | |
| D11 | Real Bakong only | Pass: `provider: BAKONG`, `mock-pay` → `404` | E2E, [as09-vm-real-payment-confirmed.png](evidence/as09-vm-real-payment-confirmed.png) |

The tests leave data on the VM: test passengers, an `E2E-…` bus with cancelled trips, `BK-RFYBMR` (expired) and `BK-M7HKHQ` (cancelled).

## 3. Bugs found

| Bug | Status |
|---|---|
| Payment `check` endpoint missing (blocked AS-09) | Fixed in #45 |
| Frontend test failed on `main`: the session timer could fire early and never log out (#46) | Fixed in #48 |
