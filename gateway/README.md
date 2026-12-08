# gateway/

Nginx is the **only public entry point**, for the API and the web app. It's infrastructure, not a business service: it holds no logic and no data.

## What it does

| Request | Goes to |
|---|---|
| `/api/auth/*`, `/api/users/*` | `identity-service:3001` |
| `/api/schedule/*` | `schedule-service:3002` |
| `/api/bookings`, `/api/bookings/*` | `booking-service:3003` |
| `/api/payments`, `/api/payments/*` | `payment-service:3004` |
| `/health` | the gateway itself |
| `/health/<identity\|schedule\|booking\|payment>` | that service's `/health` |
| `/health/frontend` | `frontend:80/healthz` |
| `/internal/*`, `/metrics` | `404` (never exposed) |
| any other `/api/*` or `/health/*` path | `404` in the JSON error format (not the web app's HTML) |
| anything else (`/`, `/login`, `/assets/...`) | `frontend:80`, the web app. Unknown paths get `index.html`, and the app shows its own "not found" page. |

- **Full path passed through:** no prefix is removed, because services declare full contract paths.
- **Docker service names:** each upstream is a Compose service name, looked up per request through Docker DNS (`resolver 127.0.0.11`). So the gateway starts even when a service is down, and answers `503 DEPENDENCY_UNAVAILABLE` for that service only.
- **Proxy headers:** `Host`, `X-Real-IP`, `X-Forwarded-For` and `X-Forwarded-Proto` are forwarded, plus `X-Request-Id`. The gateway creates the request ID if the client didn't send one.
- **Logs:** one JSON line per request (`service: "gateway"`), collected into Loki with the service logs.
