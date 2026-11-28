# Monitoring: metrics and centralized logs

**Owner:** Member 5, Tang Sonika. Every service owner adds their own business metrics.

```text
services ──/metrics──> Prometheus ──┐
                                    ├──> Grafana (dashboards, Explore)
containers ──stdout──> Alloy ──> Loki ┘
```

| Folder | What's in it |
|---|---|
| `prometheus/prometheus.yml` | Scrapes `/metrics` from the 4 services every 15 seconds |
| `loki/loki-config.yml` | Single-process Loki that stores logs on disk |
| `alloy/config.alloy` | Reads the logs of every `bus-booking` container from Docker and sends them to Loki with the labels `service_name` and `level` |
| `grafana/provisioning/` | Prometheus and Loki data sources, plus the dashboard loader |
| `grafana/dashboards/service-overview.json` | Services up, request rate, p95 latency, 5xx errors, status codes, memory, and log panels |

## Start it

```bash
docker compose --profile monitoring up --build -d
```

- **Grafana:** http://localhost:3000. Log in as `admin` with `GRAFANA_ADMIN_PASSWORD` from `.env`, then open **Dashboards → Bus Booking → Service Overview**.
- **Prometheus directly** (dev override only): http://localhost:9090

## Useful queries (Grafana → Explore)

**Loki (logs)**

| Question | Query |
|---|---|
| Everything from one service | `{service_name="booking-service"}` |
| Only warnings and errors | `{service_name=~".+-service", level=~"warn\|error"}` |
| **One request across all services** | `{service_name=~"gateway\|.+-service"} \| json \| requestId="<id from the X-Request-Id header>"` |
| Seat conflicts | `{service_name="booking-service"} \| json \| status="409"` |
| Calls to other services | `{service_name=~".+-service"} \| json \| target!=""` |

**Prometheus (metrics)**

| Question | Query |
|---|---|
| Requests per second by service | `sum by (service) (rate(http_requests_total[1m]))` |
| p95 latency by route | `histogram_quantile(0.95, sum by (route, le) (rate(http_request_duration_seconds_bucket[5m])))` |
| 409 responses (conflicts) | `sum by (service, route) (rate(http_requests_total{status="409"}[5m]))` |

## Adding business metrics (service owners)

The metric names are fixed by the contract (Booking and Payment files, "Metrics" sections).

1. Create `src/utils/serviceMetrics.js` in your service, using the shared registry. There's an example in the comment at the top of `src/utils/metrics.js`.
2. Increment the metric where the event happens, in the service layer:
   ```js
   bookingsCreated.inc({ result: 'seat_conflict' });
   ```
3. Check it appears in `GET /metrics` (dev override: http://localhost:3003/metrics).
4. Ask Member 5 to add a panel, or add it yourself (step 5).
5. **To add a panel:**
   1. Edit the dashboard in Grafana.
   2. **Share → Export → Save to file**.
   3. Replace `grafana/dashboards/service-overview.json` and commit it.

   A change made only in the Grafana UI is lost when the container is recreated.

Panels to add once the metrics exist:
- successful vs. failed booking attempts (`bookings_created_total` by `result`)
- payments by status (`payments_total`)
- payment provider latency and errors (`payment_provider_*`)

Don't add panels for metrics that don't exist yet. An empty or fake panel misrepresents what's built.

## For the demo

1. Generate traffic with the Postman flow, including the **controlled `409 SEAT_CONFLICT`**.
2. **Metrics:** show the request-rate and status-code panels changing.
3. **Logs:** copy the `X-Request-Id` from the 409 response and search for it in Loki. The gateway line and the booking-service line appear together.
4. **Explain** which service handled the request, what happened, and why the metric moved.
