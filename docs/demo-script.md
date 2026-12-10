# Demo script

**Issue:** #28 · **Live URL:** http://34.87.124.138 · **Length:** about 10 minutes

Every step shows one acceptance scenario or DevOps item from [acceptance-scenarios.md](acceptance-scenarios.md).

## 30 minutes before

1. `bash infrastructure/scripts/healthcheck.sh http://34.87.124.138` prints `OK`.
2. Open these tabs: the VM site, an incognito window, Grafana (`http://34.87.124.138:3000`), GitHub Actions.
3. Start the laptop backup (`http://localhost:8080`, see [Backup](#if-something-fails)) and have the payment recording ready to play.
4. Have a phone with a KHQR banking app and at least 100 riel.

## During the demo

| # | Show | Expected | Proves |
|---|---|---|---|
| 1 | Open http://34.87.124.138 | Home page | Deployed to the cloud (D6) |
| 2 | Register a new passenger and log in | Logged in | AS-01 |
| 3 | Search **Phnom Penh → Siem Reap**, today | 3 trips, sorted by departure time | AS-04 |
| 4 | Open the **20:00 trip (100 KHR)** | Seat map: seat 2 is taken (a paid booking) | AS-05 |
| 5 | Try to book **seat 2** | "Seat already taken" (`409 SEAT_CONFLICT`) | AS-07: no double booking |
| 6 | Book a free seat | `Pending payment`, 5-minute hold | AS-06 |
| 7 | Pay: the KHQR appears, scan it with the phone, wait | `Confirmed` | AS-08, AS-09, real Bakong (D11) |
| 8 | **My bookings** | Only this passenger's bookings | AS-11 |
| 9 | Log in as admin, open Buses, Routes, Trips | Admin pages | AS-02, AS-03 |
| 10 | Grafana: request rate and status codes (the `409` from step 5) | Metrics with real traffic | D8, D9 |
| 11 | Loki: search the request ID of that `409` | Gateway and booking-service log lines | D7 |
| 12 | GitHub: Actions (Test, Publish images, Deploy) and the GHCR images | The pipeline | D4, D5 |

**Step 7:** the QR expires 1 minute before the 5-minute hold, so have the phone ready before booking.

Steps 9 to 11 need the admin and Grafana passwords. They are never shown on screen or written here.

## If something fails

| Problem | Switch to |
|---|---|
| VM or network down | The laptop: http://localhost:8080, steps 1 to 6 and 8 to 9. Payments aren't set up on the laptop (team decision: payments are tested on the VM only), so for step 7 play the recording. |
| Bakong down at step 7 | Play the recording of a real payment on the VM (booking `BK-5E9J2M`, 100 KHR, `Confirmed`). It's kept in the team's Telegram group, not in Git (104 MB). |

There is no mock payment to fall back to: since #45, Bakong is the only provider.
