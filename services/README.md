# services/

The four business microservices. **They all use the same template**, so anyone on the team can read, run and review any service.

| Service | Owner | Port | Database | Contract |
|---|---|---|---|---|
| [identity-service](identity-service/) | Member 1, Oeng Gechty | 3001 | `identity_db` | [01](../docs/api-contract/01_Identity_Service.md) |
| [schedule-service](schedule-service/) | Member 2, Keo Sivmey | 3002 | `schedule_db` | [02](../docs/api-contract/02_Schedule_Service.md) |
| [booking-service](booking-service/) | Member 3, Keo Hengneitong | 3003 | `booking_db` | [03](../docs/api-contract/03_Booking_Service.md) |
| [payment-service](payment-service/) | Member 4, Kem Veysean | 3004 | `payment_db` | [04](../docs/api-contract/04_Payment_Service.md) |

## The template

```text
<name>-service/
├── src/
│   ├── config/       settings from environment variables + MySQL pool
│   ├── routes/       path → middleware → controller (full contract paths)
│   ├── controllers/  validate input, call services, send the response
│   ├── services/     business rules
│   ├── models/       SQL on this service's own database
│   ├── middleware/   request ID, request log, auth, errors        (shared)
│   ├── utils/        AppError, logger, metrics                    (shared)
│   ├── app.js        Express app                                  (shared)
│   └── server.js     start + graceful shutdown                    (shared)
├── tests/            Jest + Supertest, no database needed
├── db/init/          SQL that creates this service's tables
├── Dockerfile
└── package.json
```

A request always flows **route → controller → service → model**. Every folder has a short `README.md` explaining what belongs in it.

**Service-specific folders** (documented exceptions):

| Folder | Service | Why |
|---|---|---|
| `src/clients/` | booking, payment | Calls to other services (Booking → Identity and Schedule; Payment → Booking) |
| `src/providers/` | payment | Bakong KHQR payment adapter (the only provider) |
| `src/jobs/` | booking, identity | Background seat-hold expiry (booking); admin seed at startup (identity) |

## Shared files: one rule

Files marked *shared* are **identical in every service**, and CI fails if they differ (`scripts/check-shared-files.sh`). Change them only through Member 5, in all services in the same PR. This is what keeps logging, metrics, errors and auth consistent across the team.

## Adding something new to a service

1. **New endpoint:** it must be in the contract first. Add a route, then a controller, service and model function, then tests. Each folder's `README.md` shows the short pattern to follow.
2. **New environment variable:** add it to `src/config/index.js`, the root `.env.example`, `docker-compose.yml` and `tests/setup-env.js`.
3. **New table:** add it in `db/init/` as a new numbered SQL file.
