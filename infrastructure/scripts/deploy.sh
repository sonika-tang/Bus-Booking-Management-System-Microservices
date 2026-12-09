#!/usr/bin/env bash
# Deploys or updates the stack on the cloud VM, using images from the registry.
# Run it ON THE VM, from anywhere inside the repo:
#
#   bash infrastructure/scripts/deploy.sh                    # uses IMAGE_TAG from .env
#   IMAGE_TAG=<git-commit-sha> bash infrastructure/scripts/deploy.sh   # deploy a specific version
#
# Steps: check .env -> pull images -> start databases -> apply database changes
#        -> start/update containers -> wait until every health check passes.
# Exit code 0 means the deployment is healthy (the CD workflow relies on this).

set -euo pipefail
cd "$(dirname "$0")/../.."

if [ ! -f .env ]; then
  echo ".env is missing. Run: cp .env.example .env  and fill in the production values." >&2
  exit 1
fi

env_value() {
  grep -E "^$1=" .env | tail -n 1 | cut -d= -f2- | tr -d "\r\"'" || true
}

# The payment service won't start without its Bakong settings, so stop here before anything is restarted.
echo "==> Checking .env"
provider=$(env_value PAYMENT_PROVIDER)
if [ -n "$provider" ] && [ "$provider" != "bakong" ]; then
  echo "PAYMENT_PROVIDER must be bakong or removed from .env" >&2
  exit 1
fi

required=(BAKONG_API_URL BAKONG_API_TOKEN BAKONG_ACCOUNT_ID BAKONG_MERCHANT_NAME BAKONG_MERCHANT_CITY)
if [ "$(env_value BAKONG_ACCOUNT_TYPE)" = "merchant" ]; then
  required+=(BAKONG_MERCHANT_ID BAKONG_ACQUIRING_BANK)
fi
for name in "${required[@]}"; do
  if [ -z "$(env_value "$name")" ]; then
    echo "$name is empty in .env" >&2
    exit 1
  fi
done

COMPOSE=(docker compose -f docker-compose.yml -f infrastructure/docker-compose.prod.yml --profile monitoring)
GATEWAY_PORT=$(env_value GATEWAY_PORT)

echo "==> Pulling images (IMAGE_TAG=${IMAGE_TAG:-value in .env})"
"${COMPOSE[@]}" pull

# Databases first, so their changes are in place before the new service versions start.
echo "==> Starting databases"
"${COMPOSE[@]}" up -d --no-build --wait identity-db schedule-db booking-db payment-db

bash infrastructure/scripts/migrate.sh

echo "==> Starting / updating containers"
"${COMPOSE[@]}" up -d --no-build --remove-orphans

echo "==> Waiting for health checks"
bash infrastructure/scripts/healthcheck.sh "http://localhost:${GATEWAY_PORT:-80}"

"${COMPOSE[@]}" ps
