#!/usr/bin/env bash
# AUTH-002: proves the k6 seed (db:seed:k6) does not depend on the notification dispatcher.
# Run against a booted e2e backend (scripts/e2e-backend.sh). A background loop deletes every
# outbox row as fast as it can, the worst case of the embedded dispatcher removing a row on
# delivery or failure, while the seed runs twice: first for a new user (empty), then again for
# the same user (already exists, verified). Both runs must exit 0.
set -euo pipefail

cd "$(dirname "$0")/.."

export K6_BASE_URL="${K6_BASE_URL:-http://localhost:3100}"
export DATABASE_URL="${DATABASE_URL:-postgres://power_budget:power_budget@localhost:55432/power_budget}"
export K6_EMAIL="k6-seedcheck-$(date +%s)@e2e.test"
export K6_TX_COUNT="${K6_TX_COUNT:-200}"

(
  while true; do
    docker exec "${E2E_PG_CONTAINER:-pb-e2e-postgres-1}" psql -U power_budget -d power_budget -qAt \
      -c 'DELETE FROM notifications_outbox' > /dev/null 2>&1 || true
  done
) &
deleter=$!
trap 'kill "$deleter" 2> /dev/null || true' EXIT

for run in 1 2; do
  echo "seed run $run ($K6_EMAIL)"
  pnpm --filter @power-budget/backend db:seed:k6
done
echo "k6 seed OK with the outbox being emptied concurrently"
