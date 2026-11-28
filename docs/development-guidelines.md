# Development guidelines

These rules are short on purpose. Each service folder's `README.md` shows a short code pattern. If something isn't covered, ask in the team chat.

## 1. Layers

A request always flows **route → controller → service → model**.

| Folder | Does | Must not |
|---|---|---|
| `routes/` | Path + auth middleware → controller | Contain logic |
| `controllers/` | Read `req`, validate, call the service, send `{ data }` | Write SQL or business rules |
| `services/` | Business rules from the contract; map rows to API objects | Touch `req`/`res`, write SQL |
| `models/` | SQL on **this service's** database | Call other services, apply rules |
| `clients/` | One function per endpoint of another service | Be called from routes or models |
| `providers/` | Payment provider adapter (payment only) | Be imported directly (use `providers/index.js`) |

## 2. Naming

| Thing | Convention | Example |
|---|---|---|
| Files | `<resource>.<layer>.js`, camelCase resource | `booking.controller.js`, `busRoute.routes.js` |
| Functions | camelCase verb first | `createBooking`, `findActiveAllocations` |
| JSON fields | camelCase | `holdExpiresAt` |
| Database tables and columns | snake_case, plural tables | `seat_allocations.hold_expires_at` |
| Environment variables | UPPER_SNAKE_CASE | `SEAT_HOLD_MINUTES` |
| Route paths | Full contract path, kebab-case words | `/internal/bookings/:bookingId/payment-result` |
| Error codes | UPPER_SNAKE_CASE, **only from the contract list** | `SEAT_CONFLICT` |

## 3. Responses and errors

- **Success:** `res.json({ data })`, or `res.status(201).json({ data })` when something is created.
- **Expected failure:** `throw new AppError(status, CODE, message, details?)`. Express 5 sends it to the error handler, so there's **no try/catch** in controllers.
- **Unexpected failure:** let it throw. The handler logs the stack and answers `500 INTERNAL_ERROR`, without leaking details to the client.
- **Resources that belong to someone else** answer `404 NOT_FOUND`, not 403, so their existence isn't revealed.

## 4. Validation

- Validate **every** input in the controller. Collect the problems in an object, then throw one error:
  `throw new AppError(400, 'VALIDATION_ERROR', 'Invalid input.', errors)`.
- That gives a single `400 VALIDATION_ERROR` whose `details` list **every** bad field.
- Never trust the client for **amounts, prices, roles or user IDs**:
  - amounts come from your own data or another service;
  - user IDs come from `req.user`.

## 5. Configuration

- Read settings only through `src/config/index.js`. No `process.env` anywhere else.
- A missing required variable stops the service at startup, which is intended.
- **A new variable goes in four places, in one PR:** `config/index.js`, `.env.example`, `docker-compose.yml` and `tests/setup-env.js`.

## 6. Database

- **InnoDB and utf8mb4**, with snake_case names.
- **IDs:** `CHAR(36)` UUIDs, made with `crypto.randomUUID()`.
- **Times:** `DATETIME` in UTC. The pool uses `timezone: 'Z'`, and the API sends ISO strings ending in `Z`.
- **KHR amounts:** `INT UNSIGNED`, whole riel.
- **SQL:** always `?` placeholders. Use transactions when several writes must succeed together.
- **Other services' IDs:** store them as plain columns. No cross-database foreign keys.

## 7. Logging

- Use `logger` from `utils/logger.js`. Never use `console.log`.
- Always include `requestId: req.id` when there's a request.
- **Levels:**
  - `info`: normal events (booking created, payment paid)
  - `warn`: expected problems (409 conflicts, late payments)
  - `error`: failures (dependency down, unexpected exceptions)
- The message is a short fixed phrase, and the details go in fields: `logger.warn({ requestId, tripId, seatNumbers }, 'Seat conflict')`.
- **Never log** passwords, tokens, `JWT_SECRET`, `INTERNAL_API_KEY`, Bakong credentials or phone numbers.

## 8. Metrics

- HTTP metrics are automatic. Business metrics are the ones named in your contract file; add them as described in `monitoring/README.md`.
- Label values must be a small fixed set (`result="seat_conflict"`). Never use IDs as label values.

## 9. Testing

- `npm test` runs without a database: mock `config/db`, `models/` or `clients/` with `jest.mock`.
- **Every endpoint gets:** one success test, one validation or error test, and one auth test.
- **Booking:** also test the double-booking rule against Docker Compose (see `services/booking-service/README.md`).
- Name test files `<feature>.test.js`.

## 10. Security basics

- Secrets live only in `.env` (git-ignored) and GitHub secrets. A secret in Git must be **changed**, not only deleted.
- Protect every non-public route with `authenticate`, and add `requireRole(...)` where the contract says.
- `/internal/*` routes always use `internalAuth`.
- Hash passwords with bcrypt, and never return the hash.

## 11. Formatting

- **Prettier** formats all JavaScript. Don't format by hand, and don't argue about style in reviews.
- **Lefthook** formats your staged files on every commit. To format everything, run `npm run format` at the repo root.
- **The CI Format check** fails if unformatted code is pushed.
- **Only JavaScript is formatted.** `.prettierignore` leaves Markdown, YAML, JSON and SQL as they are.
- **Line endings are LF on every OS** (`.gitattributes`). Windows editors must not convert files to CRLF.

Settings in `.prettierrc.json` (written out in full, so no editor default can change them):

| Setting | Value | Meaning |
|---|---|---|
| `printWidth` | `120` | Wrap lines longer than 120 characters |
| `tabWidth` / `useTabs` | `2` / `false` | Indent with 2 spaces |
| `semi` | `true` | Always end statements with `;` |
| `singleQuote` | `true` | `'text'`, not `"text"` |
| `quoteProps` | `as-needed` | Quote object keys only when required (`'Content-Type'`) |
| `trailingComma` | `all` | Comma after the last item of multi-line lists, so diffs stay small |
| `bracketSpacing` | `true` | `{ a: 1 }`, not `{a: 1}` |
| `arrowParens` | `always` | `(x) => x`, not `x => x` |
| `endOfLine` | `lf` | Unix line endings, matching `.gitattributes` |

## 12. Dependencies

- **Runtime packages** go in the service's own `package.json`. The template already has Express, mysql2, jsonwebtoken, pino and prom-client.
- **Dev tools** (ESLint, Jest, Supertest, Prettier, Lefthook) live once in the root `package.json`. Never add them to a service.
- If you add a package, say why in the PR. Run `npm install <package>` in the service folder, so its `package-lock.json` updates in the same commit.
