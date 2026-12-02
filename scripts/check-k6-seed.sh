#!/usr/bin/env bash
# AUTH-002: proves the k6 seed (db:seed:k6) does not depend on the notification dispatcher.
# Run against a booted LOCAL e2e backend (scripts/e2e-backend.sh). A background loop deletes
# the outbox rows of the seeded user only, as fast as it can (the worst case of the embedded
# dispatcher removing a row on delivery or failure), while the seed runs twice: first for a new
# user (empty), then again for the same user (already exists, verified). Both runs must exit 0,
# the loop must have deleted at least one of the seeded user's rows, and a canary outbox row of
# someone else must survive.
set -euo pipefail

cd "$(dirname "$0")/.."

export K6_BASE_URL="${K6_BASE_URL:-http://localhost:3100}"
export DATABASE_URL="${DATABASE_URL:-postgres://power_budget:power_budget@localhost:55432/power_budget}"
export K6_EMAIL="k6-seedcheck-$(date +%s)@e2e.test"
export K6_TX_COUNT="${K6_TX_COUNT:-200}"
CONTAINER="${E2E_PG_CONTAINER:-pb-e2e-postgres-1}"

# The check writes and deletes rows: never on a shared database.
host="$(printf '%s' "$DATABASE_URL" | sed -E 's#^[a-z]+://([^@]*@)?([^:/?]+).*#\2#')"
case "$host" in
  localhost | 127.0.0.1 | "$CONTAINER") ;;
  *)
    echo "refusing to run: DATABASE_URL host '$host' is not local" >&2
    exit 1
    ;;
esac

work="$(mktemp -d)"
sql() { docker exec "$CONTAINER" psql -U power_budget -d power_budget -v ON_ERROR_STOP=1 -qAt "$@"; }

canary="canary-$K6_EMAIL"
sql -c "INSERT INTO notifications_outbox (id, recipient_email, kind, dedupe_key, sent_at)
        VALUES (gen_random_uuid(), '$canary', 'seedcheck_canary', 'canary', now())"

(
  while true; do
    sql -c "DELETE FROM notifications_outbox
             WHERE recipient_user_id = (SELECT id FROM users WHERE email = '$K6_EMAIL')
         RETURNING id" >> "$work/deleted" 2>> "$work/errors" || echo failed >> "$work/errors"
  done
) &
deleter=$!
cleanup() {
  kill "$deleter" 2> /dev/null || true
  sql -c "DELETE FROM notifications_outbox WHERE recipient_email = '$canary'" > /dev/null || true
}
trap cleanup EXIT

for run in 1 2; do
  echo "seed run $run ($K6_EMAIL)"
  pnpm --filter @power-budget/backend db:seed:k6
done

kill "$deleter" 2> /dev/null || true
wait "$deleter" 2> /dev/null || true
if [ -s "$work/errors" ]; then
  echo "the outbox deleter failed:" >&2
  cat "$work/errors" >&2
  exit 1
fi
deleted="$(wc -l < "$work/deleted" | tr -d ' ')"
if [ "$deleted" -lt 1 ]; then
  echo "the deleter removed no outbox row of the seeded user: the race was not exercised" >&2
  exit 1
fi
survivors="$(sql -c "SELECT count(*) FROM notifications_outbox WHERE recipient_email = '$canary'")"
if [ "$survivors" != "1" ]; then
  echo "another recipient's outbox row was deleted" >&2
  exit 1
fi
echo "k6 seed OK: $deleted seeded-user outbox row(s) deleted concurrently, canary survived"
