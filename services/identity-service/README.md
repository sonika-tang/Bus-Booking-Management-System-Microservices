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
│   ├── config/        index.js (settings), env.js, db.js           provided
│   ├── routes/        index.js                                     TODO: add auth, user and internal routes
│   ├── controllers/   health.controller.js                         TODO: add your controllers
│   ├── services/      business rules                               TODO: create
│   ├── models/        SQL on identity_db                           TODO: create
│   ├── middleware/    request ID, logging, auth, errors            shared
│   ├── utils/         AppError, logger, metrics                    shared
│   └── app.js, server.js                                           shared
├── tests/             template.test.js (shared)                    TODO: add one test file per feature
├── db/init/           001_init.sql                                 TODO: users table
└── Dockerfile, package.json                                        provided
```

## Run and test

```bash
npm test && npm run lint     # in this folder, after `npm install` at the repo root; no database needed

# from the repo root
docker compose up --build -d identity-service        # rebuild after a change
docker compose logs -f identity-service
curl http://localhost:8080/health/identity
```

## Tasks (P1 first)

- [ ] `users` table in `db/init/001_init.sql`
- [ ] `POST /api/auth/register`: validate input, bcrypt-hash the password, `409 EMAIL_TAKEN`
- [ ] `POST /api/auth/login`: issue the token exactly as the contract specifies:
  `jwt.sign({ sub: userId, role }, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.jwtExpiresIn })`
- [ ] `GET /api/users/me`
- [ ] `GET /internal/users/:userId`. **Booking needs this by Day 2.**
- [ ] Seed the admin at startup from `ADMIN_EMAIL` / `ADMIN_PASSWORD`, if it doesn't exist yet
- [ ] Tests and Postman requests (folder "01 Identity")
- [ ] P2: `GET /api/users/:userId`

## Notes

- **Token contents are fixed by the contract** (`sub`, `role`). All three other services depend on them.
- **Password hashing:** use `bcryptjs` (pure JavaScript, so no native build in Alpine). Mention the new dependency in your PR.
- Never return a password hash, and never log passwords or tokens.

## Done when

All P1 endpoints match the contract, the tests pass, the Postman folder is complete, and `/health/identity` returns 200 in Docker Compose.
