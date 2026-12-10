#!/bin/bash
# Run the app against the local stack: `npm run dev -- -p 3100` with <worktree>/.env.test.
# Usage: tools/localstack/dev.sh <worktree> [port]
set -euo pipefail
WT="$(cd "${1:?usage: dev.sh <worktree> [port]}" && pwd)"
PORT="${2:-3100}"
ENV_FILE="$WT/.env.test"
[[ -f "$ENV_FILE" ]] || { echo "missing $ENV_FILE (run tools/localstack/up.sh first)"; exit 2; }
if grep -q nuhbytocovtywdrgwgzk "$ENV_FILE"; then echo "REFUSING: .env.test mentions the production project"; exit 3; fi
grep -q '^NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55434$' "$ENV_FILE" || { echo "REFUSING: .env.test is not the local stack"; exit 3; }
if [[ -f "$WT/.env.local" ]]; then echo "REFUSING: $WT/.env.local exists (it may hold production values); remove it from this worktree"; exit 3; fi
cd "$WT"
set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a
exec npm run dev -- -p "$PORT" -H 127.0.0.1
