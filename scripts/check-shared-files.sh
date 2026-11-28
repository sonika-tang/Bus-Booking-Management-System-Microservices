#!/usr/bin/env bash
# Checks the shared template files: each one must EXIST in every service that should
# have it, and be byte-for-byte IDENTICAL across those services. Runs in CI
# (.github/workflows/shared-files.yml). If it fails, a shared file was changed or
# deleted in only some services: apply the same change to all of them
# (shared files are owned by Member 5).
#
#   bash scripts/check-shared-files.sh
#
# Works with bash 3.2 (the macOS default): no associative arrays.

set -euo pipefail
cd "$(dirname "$0")/.."

ALL_SERVICES="identity-service schedule-service booking-service payment-service"
# Services that call other services (they have src/clients/ and utils/httpClient.js).
CALLER_SERVICES="booking-service payment-service"

# Must be in all four services.
SHARED_IN_ALL=(
  src/app.js
  src/server.js
  src/config/env.js
  src/config/db.js
  src/middleware/auth.js
  src/middleware/internalAuth.js
  src/middleware/requestId.js
  src/middleware/requestLogger.js
  src/middleware/errorHandler.js
  src/utils/AppError.js
  src/utils/logger.js
  src/utils/metrics.js
  src/routes/health.routes.js
  src/controllers/health.controller.js
  tests/template.test.js
  .dockerignore
  # folder guides
  src/config/README.md
  src/routes/README.md
  src/controllers/README.md
  src/services/README.md
  src/models/README.md
  src/middleware/README.md
  src/utils/README.md
  tests/README.md
  db/README.md
)

# Must be in the caller services only.
SHARED_IN_CALLERS=(
  src/utils/httpClient.js
  src/clients/README.md
)

status=0
checked=0

# check_files "<services>" <file>...
check_files() {
  local services="$1"
  shift
  local file service path reference
  for file in "$@"; do
    reference=""
    for service in $services; do
      path="services/$service/$file"
      if [ ! -f "$path" ]; then
        echo "MISSING:   $path"
        status=1
      elif [ -z "$reference" ]; then
        reference="$path"
      elif ! cmp -s "$reference" "$path"; then
        echo "DIFFERENT: $path does not match $reference"
        status=1
      fi
    done
    checked=$((checked + 1))
  done
}

check_files "$ALL_SERVICES" "${SHARED_IN_ALL[@]}"
check_files "$CALLER_SERVICES" "${SHARED_IN_CALLERS[@]}"

if [ "$status" -eq 0 ]; then
  echo "OK: all $checked shared files exist where they should and are identical."
fi
exit "$status"
