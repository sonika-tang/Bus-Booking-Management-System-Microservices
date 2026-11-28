# routes/

Maps each path to its middleware and controller. Nothing else.

```js
router.post('/api/bookings', authenticate, requireRole(ROLES.PASSENGER), booking.createBooking);
router.get('/internal/bookings/:bookingId', internalAuth, internal.getBooking);
```

- **Use the full path from the API contract.** Never mount a router under a prefix: the metrics `route` label depends on it.
- **The contract's Auth column decides the middleware:** Public → none; a role → `authenticate` + `requireRole`; Internal → `internalAuth`.
- One file per resource (`booking.routes.js`, `internal.routes.js`), each registered in `index.js`.
- Put fixed paths before parameter paths (`/trips/search` before `/trips/:tripId`).
- `health.routes.js` is shared.
