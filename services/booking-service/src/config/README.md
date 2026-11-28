# config/

Settings from environment variables. No other file reads `process.env`.

| File | Purpose | Owner |
|---|---|---|
| `index.js` | This service's settings | Service owner |
| `env.js` | Helpers: `required`, `optional`, `integer`, `oneOf` | Shared template |
| `db.js` | MySQL pool for **this service's database only** | Shared template |

**Adding a variable?** Update four places in one PR: `index.js`, the root `.env.example`, `docker-compose.yml` and `tests/setup-env.js`.
