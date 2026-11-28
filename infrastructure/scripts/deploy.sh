#!/usr/bin/env bash
# Deploys or updates the stack on the cloud VM, using images from the registry.
# Run it ON THE VM, from anywhere inside the repo:
#
#   bash infrastructure/scripts/deploy.sh                    # uses IMAGE_TAG from .env
#   IMAGE_TAG=<git-commit-sha> bash infrastructure/scripts/deploy.sh   # deploy a specific version
#
# Steps: pull images -> start/update containers -> wait until every health check passes.
# Exit code 0 means the deployment is healthy (the CD workflow relies on this).

set -euo pipefail
cd "$(dirname "$0")/../.."

if [ ! -f .env ]; then
  echo ".env is missing. Run: cp .env.example .env  and fill in the production values." >&2
  exit 1
fi

COMPOSE=(docker compose -f docker-compose.yml -f infrastructure/docker-compose.prod.yml --profile monitoring)
GATEWAY_PORT="$(grep -E '^GATEWAY_PORT=' .env | cut -d= -f2 || true)"

echo "==> Pulling images (IMAGE_TAG=${IMAGE_TAG:-value in .env})"
"${COMPOSE[@]}" pull

echo "==> Starting / updating containers"
"${COMPOSE[@]}" up -d --no-build --remove-orphans

echo "==> Waiting for health checks"
bash infrastructure/scripts/healthcheck.sh "http://localhost:${GATEWAY_PORT:-80}"

"${COMPOSE[@]}" ps
