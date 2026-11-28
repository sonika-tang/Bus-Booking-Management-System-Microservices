# jobs/ (booking-service only)

Background work on a timer, outside any HTTP request. Create `index.js` exporting `start()` and `stop()`. The shared `server.js` calls `start()` after the server starts and `stop()` on shutdown.

| Job | What it does | Contract |
|---|---|---|
| Seat-hold expiry | Every 30 seconds: `PENDING_PAYMENT` bookings past `holdExpiresAt` become `EXPIRED`, and their seats are released | `03_Booking_Service.md`, "Statuses" |

Jobs call `services/`, never SQL directly. Catch and log errors, so one failure doesn't stop the timer.
