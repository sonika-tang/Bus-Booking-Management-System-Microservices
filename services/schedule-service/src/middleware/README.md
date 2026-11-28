# middleware/

**Shared template:** identical in all four services, and CI checks it. Change it only with Member 5, and in all four services at once.

| File | What it does |
|---|---|
| `requestId.js` | Sets `req.id` and the `X-Request-Id` response header |
| `requestLogger.js` | One JSON log line per request (status, duration) |
| `auth.js` | `authenticate` (checks the login token, sets `req.user`) and `requireRole(ROLES.ADMIN)` |
| `internalAuth.js` | Checks `X-Internal-Key` on `/internal/*` routes |
| `errorHandler.js` | 404 for unknown routes, and the contract's error response shape |
