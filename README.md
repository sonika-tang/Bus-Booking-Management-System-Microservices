# Bus Booking Management System

An online bus ticketing platform for Cambodia, built as four Node.js microservices behind an Nginx gateway. Passengers search trips, choose seats, book and pay with Bakong KHQR. Operators manage buses, routes and schedules.

The project is a university DevOps course project. Alongside the application, it demonstrates containerization, CI/CD, cloud deployment, centralized logging and metrics.

## Live demo

| | |
|---|---|
| **Web app** | http://34.87.124.138 |
| **Health** | http://34.87.124.138/health, plus `/health/identity`, `/health/schedule`, `/health/booking`, `/health/payment`, `/health/frontend` |
| **Grafana** | http://34.87.124.138:3000 (password protected) |
| **Images** | [GHCR packages](https://github.com/sonika-tang?tab=packages): `ghcr.io/sonika-tang/bus-booking-<service>:<commit-sha>` |
| **Demo steps** | [docs/demo-script.md](docs/demo-script.md) |

Payments are real: Bakong KHQR in production, so a booking is confirmed only after a real payment. All trips, buses and prices are demo data. To run it yourself, see [Getting started](#getting-started).

## Overview

At the ticket counter it's hard to see live seat availability, and the same seat can be sold twice. This system replaces that with an online flow:

- **Passengers** register, search trips by origin, destination and date, pick seats, pay by scanning a KHQR code, and manage their bookings.
- **Administrators** (bus operators) manage buses, routes and trip schedules, and view the bookings for each trip.

The database guarantees a seat can't be booked twice. A booking is confirmed only after the server has verified the payment.

## Features

| Feature | Owner service | 
|---|---|
| Registration, login and role-based access (`PASSENGER`, `ADMIN`) | Identity & User | 
| Trip search; bus, route and trip management | Route & Schedule |
| Seat availability, booking, seat holds, cancellation, booking history | Booking & Ticket |
| Bakong KHQR payments with server-side verification | Payment |
| Health checks, structured logs, request IDs, HTTP metrics, login-token and internal-key checks | All services (shared template) |
| Gateway routing, Docker Compose stack, monitoring stack, CI workflows, Git hooks | Platform |

## Architecture

![Microservice architecture diagram](docs/micro_service_architecture_diagram.png)

```text
Browser or Postman
   |
   v
Nginx gateway (port 8080 locally, 80 on the VM)
   |--> frontend         :80   (web app: everything that isn't /api or /health)
   |--> identity-service :3001 --- identity_db
   |--> schedule-service :3002 --- schedule_db
   |--> booking-service  :3003 --- booking_db      calls Identity and Schedule
   '--> payment-service  :3004 --- payment_db      calls Booking and Bakong

Prometheus <-- /metrics on each service        Alloy --> Loki <-- container logs
Grafana reads both (port 3000)
```

| Component | Responsibility | Database |
|---|---|---|
| Identity & User Service | Accounts, password hashes, roles, issuing JWT login tokens | `identity_db` |
| Route & Schedule Service | Buses, seat capacity, routes, trips, fares (whole KHR), trip status | `schedule_db` |
| Booking & Ticket Service | Seat availability, seat holds, bookings, cancellations, booking history | `booking_db` |
| Payment Service | KHQR payment attempts, verification with Bakong, payment status | `payment_db` |
| Frontend (React, served by Nginx) | The web app for passengers and admins. Static files only; it calls the API through the gateway. | None |
| API gateway (Nginx) | The only public entry point. Routes by path prefix, sends everything else to the frontend, adds `X-Request-Id`, blocks `/internal/*` and `/metrics` | None |
| Monitoring | Prometheus (metrics), Loki and Alloy (logs), Grafana (dashboards). Started with the `monitoring` profile. | None |

**How the services fit together:**

- **Database ownership:** each service owns its database. Docker networks enforce this, because each database is reachable only from its own service.
- **Calls between services:** plain REST over HTTP. Internal endpoints (`/internal/*`) need an `X-Internal-Key` header, and the gateway never exposes them.
- **Login tokens:** Identity signs JWTs (HS256). Every service checks them locally with the shared secret.

The call list and routing rules are in [docs/api-contract/00_Common.md](docs/api-contract/00_Common.md).

## Technology stack

| Area | Technology |
|---|---|
| Services | Node.js 24 (Docker image `node:24-alpine`), Express 5, JavaScript (CommonJS) |
| Database | MySQL 8.4, one container per service, accessed with `mysql2` |
| Authentication | JWT (`jsonwebtoken`), role-based access |
| Payments | Bakong KHQR (National Bank of Cambodia), the only payment provider (no mock) |
| Gateway | Nginx 1.28 |
| Containers | Docker, Docker Compose v2 |
| CI | GitHub Actions |
| Logging | pino (JSON logs), Grafana Alloy 1.21, Grafana Loki 3.7 |
| Metrics and dashboards | prom-client, Prometheus 3.15, Grafana 12.4 |
| Code quality | ESLint 10, Prettier 3, Jest 30 with Supertest, Lefthook 2 (Git hooks) |

## Repository structure

```text
bus-booking-management/
├── services/              The four microservices, all built from the same template
├── gateway/               Nginx configuration (routing, request IDs, JSON access logs)
├── monitoring/            Prometheus, Loki, Alloy and Grafana configuration and dashboards
├── infrastructure/        Production Compose override and VM setup, deploy and health-check scripts
├── docs/                  API contract, team responsibilities, development guidelines, acceptance scenarios
├── scripts/               Development token generator and the shared-file consistency check
├── postman/               Team Postman collection (to be added)
├── frontend/              Web app (React and Vite), served by Nginx behind the gateway
├── .github/workflows/     CI workflows, one per task
├── docker-compose.yml     Full stack: gateway, services, databases, monitoring profile
├── docker-compose.dev.yml Local-only override that publishes service and database ports on 127.0.0.1
├── .env.example           Template for the .env file
├── package.json           Repo-wide tooling (ESLint, Jest, Prettier, Lefthook)
├── eslint.config.js       ESLint rules for all services
├── .prettierrc.json       Prettier settings (JavaScript only)
└── lefthook.yml           Git hooks
```

Each service follows the same layout (routes, controllers, services, models). See [services/README.md](services/README.md). Each service and each of its folders has a short `README.md` explaining what belongs there.

## Prerequisites

| Tool | Version | Used for |
|---|---|---|
| Git | Any recent version | Source control and Git hooks |
| Docker Desktop, or Docker Engine with the Compose plugin | Compose v2 | Running the stack |
| Node.js and npm | Node.js 22 or newer (24 matches the Docker images) | Dev tools, tests, Git hooks |
| Postman | Optional | Calling the API by hand |

The full stack, with four MySQL servers and the monitoring tools, needs about 4 GB of free memory.

## Getting started

1. **Clone the repository and install the development tools.**

   ```bash
   git clone <repo-url>
   cd bus-booking-management
   npm install
   ```

   `npm install` at the root installs the lint, test and format tools, each service's dependencies, and the Git hooks.

2. **Create your environment file.**

   ```bash
   cp .env.example .env
   ```

   Replace every `change-me` value (see [Environment configuration](#environment-configuration)).

3. **Start the stack.**

   ```bash
   docker compose up --build -d                          # gateway, 4 services, 4 databases
   docker compose --profile monitoring up --build -d     # the same plus Prometheus, Loki, Alloy, Grafana
   ```

4. **Check that it's running.**

   ```bash
   docker compose ps                                     # every container should become "healthy"
   bash infrastructure/scripts/healthcheck.sh            # checks the gateway, all four services and the frontend
   ```

5. **Use it.**

   | What | Address |
   |---|---|
   | Web app | http://localhost:8080 |
   | API (through the gateway) | http://localhost:8080/api/... |
   | Health of the gateway and of each service | http://localhost:8080/health, plus `/health/identity`, `/health/schedule`, `/health/booking`, `/health/payment`, `/health/frontend` |
   | Grafana (monitoring profile) | http://localhost:3000. Log in as `admin` with `GRAFANA_ADMIN_PASSWORD`; the dashboard is under **Bus Booking**. |

6. **Stop it.**

   ```bash
   docker compose down          # stop; data is kept
   docker compose down -v       # stop and delete all database and monitoring data
   ```

**Development override.** To call `/internal/*` endpoints directly, or to open your own database with a MySQL client, add `docker-compose.dev.yml`:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build -d
```

It publishes the services on `127.0.0.1:3001-3004`, the databases on `127.0.0.1:3307-3310` and Prometheus on `127.0.0.1:9090`. Never use it on the cloud VM.

## Environment configuration

All settings live in a single `.env` file at the repo root. `docker-compose.yml` passes each value to the container that needs it. [.env.example](.env.example) lists every variable with a placeholder value.

| Variables | Purpose |
|---|---|
| `GATEWAY_PORT`, `GRAFANA_PORT` | Host ports. Use `GATEWAY_PORT=80` on the VM. |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | Signing and lifetime of login tokens, shared by all services |
| `INTERNAL_API_KEY` | Protects `/internal/*` calls between services |
| `MYSQL_ROOT_PASSWORD`, `<SERVICE>_DB_USER`, `<SERVICE>_DB_PASSWORD` | One MySQL user per service database |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The seeded administrator account |
| `SEAT_HOLD_MINUTES`, `MAX_SEATS_PER_BOOKING`, `CANCEL_CUTOFF_HOURS`, `CURRENCY` | Booking rules (defaults: 5 minutes, 5 seats, 2 hours, KHR) |
| `EXPIRY_SWEEP_GRACE_SECONDS` | Optional. An unpaid booking becomes `EXPIRED` this long after its hold ends (0 to 3600, default 120), so a payment made in time can still confirm it. Seats are not kept: others can take them from the end of the hold. |
| `BAKONG_API_URL`, `BAKONG_API_TOKEN` | **Required.** Bakong is the only payment provider: the payment service refuses to start without these. Use SIT (`https://sit-api-bakong.nbc.org.kh`) for development and testing; production (`https://api-bakong.nbc.gov.kh`) only on the production host. https only. **The token is secret** (it expires after 90 days): server-side only, never in the frontend, logs, screenshots or GitHub. |
| `BAKONG_ACCOUNT_TYPE`, `BAKONG_ACCOUNT_ID` | **Required.** `individual` (default) or `merchant`, and the Bakong account that receives payments, like `name@bank` (at most 32 characters). Not secret: it is inside every KHQR. |
| `BAKONG_MERCHANT_NAME`, `BAKONG_MERCHANT_CITY` | **Required.** Name and city shown in the passenger's banking app when they scan the KHQR. At most 25 and 15 characters (KHQR limits). |
| `BAKONG_MERCHANT_ID`, `BAKONG_ACQUIRING_BANK` | Required only with `BAKONG_ACCOUNT_TYPE=merchant` (from the bank that registered the merchant; at most 32 characters each). |
| `PAYMENT_QR_EXPIRY_MINUTES` | Optional. How long a KHQR stays payable: 1 to 10 minutes (default 10, the NBC maximum), and never after the seat hold. |
| `PAYMENT_QR_HOLD_BUFFER_SECONDS` | Optional. The KHQR stops being payable this long before the seat hold ends: 0 to 120 seconds (default 60), so a last-moment payment is verified while the hold runs. |
| `PAYMENT_PROVIDER` | **Removed.** The mock provider no longer exists. Delete this line from an old `.env`: any value other than `bakong` stops the payment service at startup, so nobody expecting fake payments is silently switched to real Bakong. |
| `PAYMENT_PROVIDER_MIN_CHECK_SECONDS`, `PAYMENT_JOB_INTERVAL_SECONDS`, `PAYMENT_JOB_BATCH_SIZE`, `PAYMENT_LATE_CHECK_MINUTES`, `PAYMENT_RETRY_MAX_SECONDS` | Payment checks (optional): at most one provider call per payment per 3 seconds; the background job every 30 seconds, 20 payments per group, checks an expired QR for 15 more minutes, backs off up to 3600 seconds. See [services/payment-service/README.md](services/payment-service/README.md). |
| `IMAGE_NAMESPACE`, `IMAGE_TAG` | Image names and tags, used for registry images on the VM |

**Secrets:**
- `.env` is git-ignored. Never commit it, and never put secrets in code, logs or screenshots.
- Generate strong values, for example `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
- A secret that was ever committed must be changed, not only deleted.

## API documentation

The API contract in [docs/api-contract/](docs/api-contract/) is the source of truth for every endpoint, request, response, status code and call between services.

| Document | Covers |
|---|---|
| [00_Common.md](docs/api-contract/00_Common.md) | Shared rules: routing, authentication, internal calls, response and error format, logs, metrics |
| [01_Identity_Service.md](docs/api-contract/01_Identity_Service.md) | Registration, login, users |
| [02_Schedule_Service.md](docs/api-contract/02_Schedule_Service.md) | Buses, routes, trips, search |
| [03_Booking_Service.md](docs/api-contract/03_Booking_Service.md) | Availability, bookings, cancellations, seat-allocation rules |
| [04_Payment_Service.md](docs/api-contract/04_Payment_Service.md) | KHQR payments, verification, provider interface |

**Contract status:** version 0.1, a draft that the team confirms before implementation.

**Testing endpoints by hand:** the team's Postman collection goes in `postman/`. There's no OpenAPI or Swagger specification. To test protected endpoints before login exists, generate a development token:

```bash
node scripts/dev-token.js ADMIN      # or PASSENGER; uses JWT_SECRET from .env
```

## Testing and quality checks

Run these at the repo root. Inside a service folder, `npm test` and `npm run lint` cover only that service.

| Command | What it checks |
|---|---|
| `npm test` | Unit tests for all four services (Jest and Supertest). No database needed. |
| `npm run lint` | ESLint on all services and scripts |
| `npm run format:check` | Prettier formatting (`npm run format` fixes it) |
| `bash scripts/check-shared-files.sh` | That the shared template files exist and are identical in every service |
| `bash infrastructure/scripts/healthcheck.sh` | That the running stack answers every health endpoint |

The current tests cover the shared template: health checks, the error format, request IDs, metrics and the authentication middleware. Each service owner adds feature tests. The end-to-end checks are listed in [docs/acceptance-scenarios.md](docs/acceptance-scenarios.md).

**Git hooks.** Lefthook runs these automatically:

| Hook | Runs |
|---|---|
| Before each commit | Prettier, then ESLint `--fix`, on the staged `.js` files. An ESLint error stops the commit. |
| Before each push | All unit tests and the shared-file check |

## DevOps and infrastructure

| Area | What's configured |
|---|---|
| Containers | One Dockerfile per service (`node:24-alpine`, production dependencies only, non-root user). The frontend is built with Node and served by `nginx:1.28-alpine`. |
| Orchestration | `docker-compose.yml`: health checks, startup order, one persistent volume per database, a private network per database, and a `monitoring` profile |
| Gateway | Path-prefix routing to the Compose service names, and `/` to the frontend; runtime DNS, so a stopped service doesn't take the gateway down. See [gateway/README.md](gateway/README.md). |
| CI | GitHub Actions on every pull request and push to `main`: **Lint** (services and frontend), **Test** (per service, and the frontend), **Format**, **Shared files**, **Docker build** (per service, and the frontend) |
| Images | Pushed to GHCR after every merge to `main`: `ghcr.io/sonika-tang/bus-booking-<service>:<commit-sha>`, where `<service>` is `identity`, `schedule`, `booking`, `payment` or `frontend` |
| Deployment | Prepared for a single Ubuntu VM running the same Compose stack, with images pulled from a registry. Scripts and steps: [infrastructure/README.md](infrastructure/README.md). |
| Monitoring | Prometheus scrapes `/metrics` on every service. Alloy ships the JSON logs to Loki. Grafana has a provisioned service-overview dashboard. See [monitoring/README.md](monitoring/README.md). |

**Not configured yet:**
- Auto deploy to the VM (`deploy.yml`)
- Cloud provider for the VM

## Payment integration

Payments use **Bakong KHQR**, Cambodia's national QR payment standard.

**How it works** (Bakong is the only provider; there is no mock and no fake payment):
1. The Payment Service creates a dynamic KHQR code for a pending booking. The amount comes from the booking, never from the client. The QR expires within 10 minutes and never after the seat hold.
2. The passenger scans it in a banking app.
3. The server checks the transaction with the Bakong Open API (`POST /v1/check_transaction_by_md5`), using the MD5 of that exact QR, when the passenger polls and in a background job.
4. Only a verified payment of the correct amount and currency, with a transaction hash not used by any other payment, confirms the booking. A QR scan or a screenshot is never treated as proof.

**Development and testing:** use the Bakong **SIT** environment with SIT credentials (register at the NBC Open API site), never production credentials on a laptop. Automated tests never call Bakong: they stub `fetch`. See [services/payment-service/README.md](services/payment-service/README.md) for setup, SIT testing and what to check before production.

## Team

| Member | Responsibility |
|---|---|
| Oeng Gechty | Identity & User Service |
| Keo Sivmey | Route & Schedule Service |
| Keo Hengneitong | Booking & Ticket Service |
| Kem Veysean | Payment Service (Bakong KHQR) |
| Tang Sonika | DevOps: Compose, gateway, CI/CD, deployment, monitoring |