#!/bin/bash
# Bring up the local test stack for visual checks.
# Usage: tools/localstack/up.sh <worktree> <db>
#   1. builds a FRESH database <db> on the local container gestelit-migcheck-db
#      (tools/migcheck.sh: 21 Jan schema dump + every migration in <worktree>)
#   2. writes <worktree>/.env.test (local JWT secret + anon/service_role keys)
#   3. starts PostgREST (127.0.0.1:55433) and the gateway (127.0.0.1:55434)
#   4. checks a real service-key query through the gateway
# Set SKIP_MIGCHECK=1 to keep the existing database (and its seed).
# Never touches production, BINA or any hosted service.
set -euo pipefail
WT="$(cd "${1:?usage: up.sh <worktree> <db>}" && pwd)"
DB="${2:?usage: up.sh <worktree> <db>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
CTX="--context colima"
C=gestelit-migcheck-db
NET=gestelit-localstack
MIGCHECK="${MIGCHECK:-/Users/idantal/Gestelit-wp/tools/migcheck.sh}"
[[ "$DB" =~ ^[a-z0-9_]+$ ]] || { echo "db name must be lowercase letters, digits and _"; exit 2; }

docker $CTX ps --format '{{.Names}}' | grep -qx "$C" || { echo "container $C is not running (start it first)"; exit 2; }

echo "== env: $WT/.env.test"
node "$HERE/gen-env.mjs" "$WT" "$DB"
if grep -q nuhbytocovtywdrgwgzk "$WT/.env.test"; then echo "REFUSING: .env.test mentions the production project"; exit 3; fi

if [[ "${SKIP_MIGCHECK:-0}" != "1" ]]; then
  echo "== database: migcheck $DB"
  "$MIGCHECK" "$WT" "$DB"
fi

PSQL="docker $CTX exec -i -e PGPASSWORD=postgres $C psql -U supabase_admin -h localhost -v ON_ERROR_STOP=1 -q"
echo "== roles and grants"
# authenticator ships without a password in this image; PostgREST logs in over the docker network (scram).
$PSQL -d postgres -c "ALTER ROLE authenticator WITH LOGIN PASSWORD 'localstack';" >/dev/null
$PSQL -d "$DB" < "$HERE/grants.sql" >/dev/null

echo "== network $NET"
docker $CTX network inspect "$NET" >/dev/null 2>&1 || docker $CTX network create "$NET" >/dev/null
docker $CTX inspect -f '{{json .NetworkSettings.Networks}}' "$C" | grep -q "\"$NET\"" || docker $CTX network connect "$NET" "$C"

echo "== compose up"
docker $CTX compose -p gestelit-localstack -f "$HERE/docker-compose.yml" --env-file "$WT/.env.test" up -d --force-recreate --remove-orphans

echo "== health"
SERVICE_KEY="$(grep '^SUPABASE_SERVICE_ROLE_KEY=' "$WT/.env.test" | cut -d= -f2-)"
ok=0
for _ in $(seq 1 40); do
  code=$(curl -s -o /dev/null -w '%{http_code}' -H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY" \
    "http://127.0.0.1:55434/rest/v1/stations?select=id&limit=1" || true)
  if [[ "$code" == "200" ]]; then ok=1; break; fi
  sleep 0.5
done
if [[ $ok != 1 ]]; then
  echo "health check FAILED (last HTTP $code)"; docker $CTX compose -p gestelit-localstack logs --tail 30; exit 1
fi
echo "== supabase-js checks"
node "$HERE/check-supabase.mjs" --env "$WT/.env.test"
echo "PostgREST    http://127.0.0.1:55433  (direct)"
echo "Gateway      http://127.0.0.1:55434  (/rest/v1 live; /storage/v1, /realtime/v1, /auth/v1 answer 503)"
echo "Next steps:  node scripts/seed-visual-check.mjs --env $WT/.env.test"
echo "             tools/localstack/dev.sh $WT     # app on http://127.0.0.1:3100"
echo "UP: db=$DB"
