# Identity & User Service

| | |
|---|---|
| **Owner** | Member 1, Oeng Gechty |
| **Port** | 3001 |
| **Database** | `identity_db` |
| **Contract** | [01_Identity_Service.md](../../docs/api-contract/01_Identity_Service.md) |

**Owns:** user accounts, password hashes, roles (`PASSENGER`, `ADMIN`) and issuing login tokens.

**Doesn't own:** checking tokens. Every service checks tokens itself with the shared `JWT_SECRET`.

**Called by:** Booking (`GET /internal/users/:userId`). **Calls:** nothing.

## Folder structure

```text
identity-service/
├── src/
│   ├── config/        index.js (settings), env.js, db.js               provided
│   ├── routes/        auth.routes.js, user.routes.js, internal.routes.js, index.js
│   ├── controllers/   auth.controller.js (validation), user.controller.js
│   ├── services/      auth.service.js (bcrypt, JWT, admin seed), user.service.js (User object)
│   ├── models/        user.model.js (SQL on identity_db)
│   ├── jobs/          index.js: seeds the admin at startup (called by server.js)
│   ├── middleware/    request ID, logging, auth, errors                shared
│   ├── utils/         time.js (own); AppError, logger, metrics         shared
│   └── app.js, server.js                                               shared
├── tests/             auth, user, internal, seed, jobs, schema + template.test.js (shared)
├── db/init/           001_init.sql: users table
└── Dockerfile, package.json                                            provided
```

## Endpoints

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/api/auth/register` | Public | Always creates a `PASSENGER`; a `role` in the body is ignored |
| POST | `/api/auth/login` | Public | `{ accessToken, tokenType: "Bearer", expiresIn, user }`; token `{ sub, role }`, HS256 |
| GET | `/api/users/me` | Any role | |
| GET | `/api/users/:userId` | ADMIN | P2 |
| GET | `/internal/users/:userId` | `X-Internal-Key` | Booking copies `fullName` and `phone`. Unknown user → `404 User not found.` |

**Validation (register):**
- `fullName`: 1–255 characters
- `email`: valid format, stored lowercase, unique without regard to case; accents count (`josé@x.com` ≠ `jose@x.com`, column collation `utf8mb4_bin`)
- `phone`: spaces and `+` removed, then 8–15 digits, stored as digits only (`+855 12 345 678` → `85512345678`)
- `password`: 8 characters to 72 bytes (bcrypt's limit)

Both limits fit within what Booking accepts (`fullName` ≤ 255, `phone` ≤ 32).

## Admin account

- **Created at startup** by `src/jobs/index.js` from `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `.env`. It's created **only if that email isn't registered yet**. If the database isn't ready, it retries after 2 s, 5 s and 10 s, then every 30 s until it works or the service stops. It never gives up, because without it there is no admin.
- **The admin email is reserved.** Registering with `ADMIN_EMAIL` returns `409 EMAIL_TAKEN`, even before the seed has run. Otherwise a passenger could take it first and the seed would skip, leaving no admin.
- **Its profile** is `System Administrator` / `000000000`. Admins can't book, so the phone never reaches a ticket.
- **Changing `ADMIN_PASSWORD` later doesn't update an existing admin.** To re-seed, reset the identity database:
  `docker compose rm -sf identity-service identity-db && docker volume rm bus-booking_identity-db-data && docker compose up -d`

**Dependency:** `bcryptjs` (pure JavaScript, so there's no native build on Alpine) hashes the passwords.

## Run and test

```bash
npm test && npm run lint     # in this folder, after `npm install` at the repo root; no database needed

# from the repo root
docker compose up --build -d identity-service        # rebuild after a change
docker compose logs -f identity-service
curl http://localhost:8080/health/identity
```

## Tasks (P1 first)

- [x] `users` table in `db/init/001_init.sql`
- [x] `POST /api/auth/register`: validate input, bcrypt-hash the password, `409 EMAIL_TAKEN`
- [x] `POST /api/auth/login`: issue the token exactly as the contract specifies:
  `jwt.sign({ sub: userId, role }, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.jwtExpiresIn })`
- [x] `GET /api/users/me`
- [x] `GET /internal/users/:userId`. **Booking needs this by Day 2.**
- [x] Seed the admin at startup from `ADMIN_EMAIL` / `ADMIN_PASSWORD`, if it doesn't exist yet
- [x] Tests and Postman requests (`postman/identity.postman_collection.json`, folder "01 Identity")
- [x] P2: `GET /api/users/:userId`

## Notes

- **Token contents are fixed by the contract** (`sub`, `role`). All three other services depend on them.
- **Password hashing:** use `bcryptjs` (pure JavaScript, so no native build in Alpine). Mention the new dependency in your PR.
- Never return a password hash, and never log passwords or tokens.

## Done when

All P1 endpoints match the contract, the tests pass, the Postman folder is complete, and `/health/identity` returns 200 in Docker Compose.
