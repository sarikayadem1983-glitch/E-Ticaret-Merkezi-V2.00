#!/usr/bin/env sh
# INF-14 chaos test on a throwaway compose project: kill the Redis master and measure how long a
# Sentinel-aware client cannot write. Passes under 60 s. Needs Docker and backend/node_modules.
set -eu
cd "$(dirname "$0")"
PROJECT=tm-redis-ha-test
MODULES="${MODULES:-$(cd ../backend/node_modules && { pwd -W 2>/dev/null || pwd; })}"
SECRETS="$(mktemp ./.chaos-env.XXXXXX)"
printf 'REDIS_PASSWORD=chaos-test-only-password\n' > "$SECRETS"
# Git Bash on Windows: keep /paths inside docker arguments as they are.
export MSYS_NO_PATHCONV=1
export SECRETS_FILE="$SECRETS" APP_ENV_FILE="$SECRETS" APP_TAG=chaos
compose() { docker compose -p "$PROJECT" -f docker-compose.prod.yml -f docker-compose.redis-ha.yml "$@"; }
cleanup() { compose down -v >/dev/null 2>&1 || true; rm -f "$SECRETS"; }
[ -n "${KEEP:-}" ] || trap cleanup EXIT

compose up -d redis redis-replica sentinel-1 sentinel-2 sentinel-3
sleep 15

# The probe writes every 200 ms through Sentinel and prints the longest gap between two successes.
PROBE='
const { Redis } = require("/m/node_modules/ioredis");
const r = new Redis({
  sentinels: [1, 2, 3].map((i) => ({ host: "sentinel-" + i, port: 26379 })),
  name: "tm", password: "chaos-test-only-password", sentinelPassword: "chaos-test-only-password",
  enableOfflineQueue: false, maxRetriesPerRequest: 1, commandTimeout: 1000, connectTimeout: 2000,
  reconnectOnError: (e) => (e.message.startsWith("READONLY") ? 2 : false),
});
r.on("error", () => {});
let last = 0, worst = 0, ok = 0, failed = 0;
const end = Date.now() + 75000;
(async () => {
  while (Date.now() < end) {
    try { await r.incr("probe"); const now = Date.now(); if (last) worst = Math.max(worst, now - last); last = now; ok++; }
    catch { failed++; }
    await new Promise((s) => setTimeout(s, 200));
  }
  console.log(JSON.stringify({ ok, failed, longestOutageMs: worst, endedWritable: Date.now() - last < 2000 }));
  process.exit(worst < 60000 && Date.now() - last < 2000 ? 0 : 1);
})();
'
docker rm -f "$PROJECT-probe" >/dev/null 2>&1 || true
docker run -d --name "$PROJECT-probe" --network "${PROJECT}_redisnet" -v "$MODULES:/m/node_modules:ro" node:22-alpine node -e "$PROBE" >/dev/null
sleep 10
echo "Killing the master..."
compose kill redis
status=$(docker wait "$PROJECT-probe")
docker logs "$PROJECT-probe"
docker rm "$PROJECT-probe" >/dev/null
exit "$status"
