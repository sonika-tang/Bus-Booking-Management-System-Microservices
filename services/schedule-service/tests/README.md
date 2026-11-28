# tests/

Jest and Supertest, run with `npm test`. **No database needed:** mock `config/db`, `models/` or `clients/` with `jest.mock`.

| File | What it covers |
|---|---|
| `setup-env.js` | Test-only environment variables |
| `template.test.js` | The shared template: health, error shape, request ID, metrics, auth (shared) |

Add one file per feature (for example `booking.create.test.js`), covering the success case **and** at least one error case.
