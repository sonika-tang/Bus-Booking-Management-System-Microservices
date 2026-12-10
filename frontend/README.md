# Frontend

React + Vite web app for passengers and the admin. It talks to the services **only through the API gateway** (same origin; the services have no CORS).

| | |
|---|---|
| **Issues** | #15 app shell, #16 login and registration, #17 trip search and seats, #18 checkout and KHQR, #19 booking history, #21 admin pages |
| **Stack** | React 19, React Router 8, Vite 8, Vitest + Testing Library, MSW (mock API) |
| **Language** | English only. UI text is written directly in the components (no translation files or language switcher) |

## Run

```bash
cd frontend
npm install

npm run dev:mock   # no backend needed: every API call is answered by the mock backend in the browser
npm run dev        # real backend: proxies /api and /health to the gateway (http://localhost:8080)
npm test           # unit and page tests (use the same mock backend)
npm run lint
npm run build      # production build in dist/ (contains no mock code)
```

For `npm run dev`, start the stack first: `docker compose up --build -d` in the repo root. Change the gateway address with `GATEWAY_URL` in `frontend/.env.local` (see `.env.example`).

### Mock mode

`npm run dev:mock` loads `.env.mock`. All data is simulated and kept in `localStorage`; reset it from the browser console with `__resetMockData()`.

| Account | Email | Password |
|---|---|---|
| Passenger | `dara@example.com` | `password123` |
| Second passenger | `sophea@example.com` | `password123` |
| Admin | `admin@example.com` | `admin12345` |

These accounts exist **only in the mock**. Sample data includes a confirmed booking that can be cancelled, one on a trip leaving within 2 hours (cancelling returns `409`), and seats 1–3 of the Siem Reap trip already taken. Set `VITE_MOCK_HOLD_SECONDS=60` in `.env.mock` to watch a payment expire.

To try the booking flow in mock mode, search **Phnom Penh → Siem Reap** for tomorrow on **Search Trips**.

## Structure

```text
src/
├── api/          client.js (token, errors), session.js, one file per service: identity, schedule, bookings, payments
├── app/          router.jsx (every route), paths.js (every URL), layouts/ (passenger, admin), pages/ (404, 403, home)
├── components/   shared UI: Loading, ErrorMessage, EmptyState, ConfirmDialog, FormField, StatusBadge, …
├── features/
│   ├── auth/       #16  AuthProvider, RequireAuth, login and registration
│   ├── trips/      #17  trip search (URL-driven), results, seat map and seat summary
│   ├── checkout/   #18  review, KHQR payment, polling, confirmation
│   ├── bookings/   #19  list, details, cancellation
│   └── admin/      #21  dashboard, buses, routes, trips (create, cancel), bookings per trip
├── mocks/        mock backend (MSW) following docs/api-contract
└── utils/, hooks/, styles/
```

## Rules the code follows

- **Errors:** every failed call becomes an `ApiError { status, code, message, details, requestId }`. Screens show the API's `message` under an English title chosen from the `code`.
- **Session:** the token is kept in `localStorage`, so a refresh keeps the user logged in. It ends at the token's `exp`, or when any call answers `401 UNAUTHORIZED`; the user is sent to the login page and returned afterwards. `401 INVALID_CREDENTIALS` (wrong password) does not end a session.
- **Roles:** the UI hides pages by role, but every service checks the token itself.
- **Payments:** the app never decides that a payment succeeded. It calls `POST /api/payments/:id/check` every 5 seconds and stops at `PAID` + `CONFIRMED`, `FAILED` or `EXPIRED`. The "Simulated payment" panel appears only when the payment's `provider` is `MOCK`.
- **Cambodian formats:** times are shown in Phnom Penh time (`Asia/Phnom_Penh`); amounts are whole riel, formatted as `100,000 KHR`; phone numbers accept Cambodian formats (`012 345 678`, `+855 12 345 678`); payment is Bakong KHQR.

## Hand-off with trip search (#17)

- Seat selection opens checkout with `paths.checkout(tripId, seatNumbers)` → `/checkout?tripId=<id>&seats=14,15`.
- On `409 SEAT_CONFLICT`, checkout sends the passenger back to `paths.seatSelection(tripId, { conflict })` → `/trips/<id>?conflict=14`. The seat page shows that notice and loads availability again, so the taken seats appear booked.
- Search lives in the URL (`/trips?origin=&destination=&date=`, date as `YYYY-MM-DD` in Phnom Penh time), so results can be shared and the back button works. Seats left and seat states always come from Booking's availability endpoint, never from the bus capacity alone.

## Docker

`Dockerfile` builds the app and serves `dist/` with nginx (unknown paths fall back to `index.html`; `/healthz` for health checks). Adding the container to Compose and routing `/` to it in the gateway is #20.
