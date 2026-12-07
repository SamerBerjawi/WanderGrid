#!/bin/sh
# Starts the two throwaway databases with the same limits (2 CPUs, 4 GB each), runs the benchmark, removes them.
# Usage: sh local.sh [run.mjs options]. Needs Docker and Node 20+. Never touches a WanderGrid database.
set -e
cd "$(dirname "$0")"
LIMITS="--cpus=2 --memory=4g"
docker rm -f wg-bench-stock wg-bench-postgis >/dev/null 2>&1 || true
docker run -d --name wg-bench-stock $LIMITS -e POSTGRES_USER=bench -e POSTGRES_PASSWORD=bench -e POSTGRES_DB=bench -p 55432:5432 postgres:15-alpine >/dev/null
docker run -d --name wg-bench-postgis $LIMITS -e POSTGRES_USER=bench -e POSTGRES_PASSWORD=bench -e POSTGRES_DB=bench -p 55433:5432 postgis/postgis:15-3.4-alpine >/dev/null
for c in wg-bench-stock wg-bench-postgis; do until docker exec $c pg_isready -U bench -d bench >/dev/null 2>&1; do sleep 1; done; done
sleep 3
[ -d node_modules ] || npm install --no-audit --no-fund >/dev/null
node run.mjs --stock postgres://bench:bench@localhost:55432/bench --postgis postgres://bench:bench@localhost:55433/bench \
  --cold "docker restart wg-bench-stock wg-bench-postgis" "$@"
docker stats --no-stream wg-bench-stock wg-bench-postgis || true
docker rm -f wg-bench-stock wg-bench-postgis >/dev/null
