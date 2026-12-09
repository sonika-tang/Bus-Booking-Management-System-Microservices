# Team responsibilities

These follow the proposal's assignments (9). **One proposed change:** the proposal gave Member 4 the "client/demo workflow" too. The frontend is now deferred and unassigned, so Member 4 owns Payment only. The PM confirms this on Day 1.

| Member | Owns | Database | Main dependency |
|---|---|---|---|
| 1. Oeng Gechty | Identity & User Service | `identity_db` | Nobody (others depend on Identity) |
| 2. Keo Sivmey | Route & Schedule Service | `schedule_db` | Nobody (Booking depends on Schedule) |
| 3. Keo Hengneitong | Booking & Ticket Service | `booking_db` | Identity, Schedule |
| 4. Kem Veysean | Payment Service (Bakong KHQR) | `payment_db` | Booking, Bakong access |
| 5. Tang Sonika | DevOps, integration, deployment, observability | — | Every service's health and metrics |

**Every service owner (Members 1–4) delivers the same set:**
- the contract endpoints;
- the database schema in `db/init/`;
- tests (success, error and auth);
- their requests in the team's Postman collection (`postman/`);
- an up-to-date service README;
- their business metrics;
- the **Lint**, **Test** and **Build image** checks for their service kept green.

The template already provides the Dockerfile, health check, logging and HTTP metrics. Owners keep them working.

## Member 1: Oeng Gechty (Identity & User)

- **Scope:** registration, login, JWT issuing, roles, profiles, admin seed.
- **Provides:** login tokens to everyone (Day 2, morning); `GET /internal/users/:userId` to Booking (Day 2).
- **Key risk:** the token contents (`sub`, `role`) must match the contract exactly. All services depend on them.
- **Task list:** [services/identity-service/README.md](../services/identity-service/README.md)

## Member 2: Keo Sivmey (Route & Schedule)

- **Scope:** buses, routes, trips, fares, trip status, trip search, seed data.
- **Provides:** `GET /internal/trips/:tripId` and seed trips to Booking (Day 2).
- **Task list:** [services/schedule-service/README.md](../services/schedule-service/README.md)

## Member 3: Keo Hengneitong (Booking & Ticket)

- **Scope:**
  - availability, booking creation, **double-booking prevention**
  - cancellation, history, seat-hold expiry
  - the internal endpoints Payment uses
- **Provides:** `GET /internal/bookings/:bookingId` (Day 2) and `payment-result` (Day 3, morning) to Payment.
- **Depends on:** Identity and Schedule internal endpoints. Until they're ready, use mocks.
- **Key risk:** concurrency. Test scenario 6 must be shown live.
- **Task list:** [services/booking-service/README.md](../services/booking-service/README.md)

## Member 4: Kem Veysean (Payment, Bakong KHQR)

- **Scope:** payment attempts, KHQR generation, Bakong verification, reconciliation flags.
- **Day 1:** request Bakong SIT access. Decided: real Bakong only (SIT for development); the mock provider was removed.
- **Depends on:** Booking's internal endpoints. Until they're ready, use mocks.
- **Key risk:** honesty and security. Payments are marked paid only after Bakong verification; there is no mock payment.
- **Task list:** [services/payment-service/README.md](../services/payment-service/README.md)

## Member 5: Tang Sonika (DevOps, integration, observability)

| Area | Deliverable |
|---|---|
| Compose | Full stack starts from a clean checkout with `docker compose up --build -d` |
| CI/CD | Keep the 5 current workflows green (Lint, Test, Format, Shared files, Docker build). Add `publish-images.yml` and `deploy.yml` on Day 3. Add the `validate-*` workflows when they're needed; until then, run those config checks by hand. |
| Registry | Images per service, tagged with the commit SHA | 
| Cloud | VM running the stack; post-deploy health check | 
| Logging | Loki has logs from all services; request-ID search works |
| Metrics | Grafana dashboard with real traffic, plus business panels |
| Integration | Runs the end-to-end Postman flow every evening; owns the shared template files |

Reference: [infrastructure/README.md](../infrastructure/README.md), [monitoring/README.md](../monitoring/README.md).

## Shared responsibilities

- **Everyone** can explain the whole booking flow, the architecture and their own contribution. Review at least one PR from each other service.
- **Everyone** follows [development-guidelines.md](development-guidelines.md) and the API contract.
- **Everyone** runs `npm install` once at the repo root. Lefthook then formats and lints before each commit, and runs the tests before each push.
- **Contract changes** need the owners of both sides.
