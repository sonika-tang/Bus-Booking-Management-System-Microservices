# jobs/ (payment-service only)

Background work on a timer, outside any HTTP request. `index.js` exports `start()` and `stop()`. The shared `server.js` calls `start()` after the server starts and `stop()` on shutdown. `stop()` cancels the next run, and a run in progress stops after its current payment; `server.js` doesn't wait for it, because a payment cut off mid-way is taken again once its lease ends.

| Job | What it does | Contract |
|---|---|---|
| Payment checks | Every `PAYMENT_JOB_INTERVAL_SECONDS` (30): checks `PENDING`/`EXPIRED` payments with the provider, and tells Booking about `PAID` ones it doesn't know yet. Rules in `services/background.service.js` | `04_Payment_Service.md`, "Check payment" |

Jobs call `services/`, never SQL directly. Catch and log errors, so one failure doesn't stop the timer. The next run is scheduled when the last one ends, so two runs never overlap; two replicas are kept apart by the claims in `models/payment.model.js`.
