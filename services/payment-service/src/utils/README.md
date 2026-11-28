# utils/

Shared helpers, identical in every service that has them.

| File | What it does |
|---|---|
| `AppError.js` | An error with a contract status and code: `new AppError(409, 'SEAT_CONFLICT', msg, details)` |
| `logger.js` | JSON logger. Always pass `requestId`, and never log secrets. |
| `metrics.js` | Prometheus registry and HTTP metrics. Add your service's metrics on the same registry. |
| `httpClient.js` | *(booking and payment only)* The only way to call another service |

Helpers for one service only (for example `serviceMetrics.js`) can be added here too.
