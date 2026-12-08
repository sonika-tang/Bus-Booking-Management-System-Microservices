#!/usr/bin/env bash
# Checks the gateway, all four services and the frontend through the gateway, retrying for up to
# about 2 minutes. Exit code 0 = everything healthy. Used after every deployment.
#
#   bash infrastructure/scripts/healthcheck.sh                     # local: http://localhost:8080
#   bash infrastructure/scripts/healthcheck.sh http://<vm-public-ip>

set -o pipefail

BASE_URL="${1:-http://localhost:8080}"
ENDPOINTS=(/health /health/identity /health/schedule /health/booking /health/payment /health/frontend)
ATTEMPTS=24

for attempt in $(seq 1 "$ATTEMPTS"); do
  failed=""
  for endpoint in "${ENDPOINTS[@]}"; do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$BASE_URL$endpoint" || true)"
    [ "$code" = "200" ] || failed="$failed $endpoint($code)"
  done

  if [ -z "$failed" ]; then
    echo "OK: all health checks pass at $BASE_URL"
    exit 0
  fi
  echo "Attempt $attempt/$ATTEMPTS, not healthy yet:$failed"
  sleep 5
done

echo "FAILED: still unhealthy after $((ATTEMPTS * 5)) seconds:$failed" >&2
exit 1
