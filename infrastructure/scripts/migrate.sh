#!/usr/bin/env bash
# Applies new db/init SQL files to databases that already have data.
# MySQL only runs db/init on an empty volume, so a file added later never runs on the VM by itself.
# Safe to run any time: a file is skipped if it isn't in this version yet or the database already has it.
#
#   docker compose up -d --wait payment-db   # locally the database must be running
#   bash infrastructure/scripts/migrate.sh   # deploy.sh runs it on every deployment
#
# New database change: add the SQL file to db/init, then add an apply_once line at the bottom.

set -euo pipefail
cd "$(dirname "$0")/../.."

# Runs the SQL from stdin as root inside the database container.
run_sql() {
  docker compose exec -T "$1" sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N "$0"' "$2"
}

# apply_once <db service> <database> <sql file> <table> <a column the file adds>
apply_once() {
  local service=$1 database=$2 file=$3 table=$4 column=$5

  if [ ! -f "$file" ]; then
    echo "$file: not in this version, skipped"
    return
  fi

  local found
  found=$(run_sql "$service" "$database" <<<"SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '$table' AND COLUMN_NAME = '$column'")
  if [ "$found" -gt 0 ]; then
    echo "$file: already applied"
  else
    echo "$file: applying"
    run_sql "$service" "$database" <"$file"
  fi
}

echo "==> Applying database changes"
apply_once payment-db payment_db services/payment-service/db/init/002_payment_checks.sql payments provider_checked_at
