#!/bin/bash
# Stop the local test stack. Leaves gestelit-migcheck-db (and its databases) running.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
CTX="--context colima"
NET=gestelit-localstack
LOCALSTACK_DB=x LOCALSTACK_DB_PASSWORD=x LOCALSTACK_JWT_SECRET=x \
  docker $CTX compose -p gestelit-localstack -f "$HERE/docker-compose.yml" down --remove-orphans
docker $CTX network disconnect "$NET" gestelit-migcheck-db 2>/dev/null || true
docker $CTX network rm "$NET" >/dev/null 2>&1 || true
echo "DOWN (gestelit-migcheck-db left running)"
