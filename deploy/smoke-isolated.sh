#!/usr/bin/env bash
# Isolated smoke run (local/dev only): a throwaway database in the e2e Postgres container,
# migrations, a backend on its own port, deploy/smoke.mjs with fresh accounts, then cleanup.
# Never touches the dev database: DATABASE_URL and MIGRATION_DATABASE_URL are checked before
# any migration and the run stops if either points anywhere but the throwaway database.
#   deploy/smoke-isolated.sh            (from the repository root, backend built: npm run build)
# Env (defaults): ISO_PG_CONTAINER=tm-e2e-pg ISO_REDIS_CONTAINER=tm-e2e-redis ISO_PG_PORT=55432 ISO_REDIS_URL=redis://localhost:56379
#                 ISO_BACKEND_PORT=4100 ISO_DB=smoke_iso_<time> KEEP_DB=1 (do not drop it at the end)
# Exit codes: 0 smoke passed, 1 smoke failed, 2 refused (target check), 3 setup error.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
PG="${ISO_PG_CONTAINER:-tm-e2e-pg}"
REDIS_CONTAINER="${ISO_REDIS_CONTAINER:-tm-e2e-redis}"
PG_PORT="${ISO_PG_PORT:-55432}"
REDIS="${ISO_REDIS_URL:-redis://localhost:56379}"
PORT="${ISO_BACKEND_PORT:-4100}"
DB="${ISO_DB:-smoke_iso_$(date +%s)}"
LOG_DIR="${ISO_LOG_DIR:-$ROOT/deploy/.smoke-isolated}"
log() { echo "[smoke-isolated] $*"; }

[[ "$DB" =~ ^smoke_iso_[a-z0-9_]+$ ]] || { log "ISO_DB 'smoke_iso_' ile başlamalı: $DB"; exit 2; }
docker start "$PG" "$REDIS_CONTAINER" >/dev/null || { log "$PG / $REDIS_CONTAINER başlatılamadı"; exit 3; }
pg_env() { docker inspect "$PG" --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n "s/^$1=//p"; }
PG_USER="$(pg_env POSTGRES_USER)"; PG_PASS="$(pg_env POSTGRES_PASSWORD)"; PG_ADMIN_DB="$(pg_env POSTGRES_DB)"
for _ in $(seq 1 30); do docker exec "$PG" pg_isready -q -U "$PG_USER" && break; sleep 1; done

export DATABASE_URL="postgresql://$PG_USER:$PG_PASS@localhost:$PG_PORT/$DB"
export MIGRATION_DATABASE_URL="$DATABASE_URL"
export REDIS_URL="$REDIS" BACKEND_PORT="$PORT" SYNC_LIVE_CALLS=false

# Target check before any migration: host, port and database of both URLs, and not the dev database
# from the root .env. Values are compared, never printed.
node - "$ROOT/.env" "$DB" "$PG_PORT" <<'EOF' || { log "hedef doğrulaması başarısız: migration yapılmadı"; exit 2; }
const [envFile, db, port] = process.argv.slice(2);
const fs = require('node:fs');
const t = (name, u) => {
  let x;
  try { x = new URL(u); } catch { throw new Error(`${name} geçersiz`); }
  return { host: x.hostname, port: x.port || '5432', db: x.pathname.slice(1) };
};
const want = { host: 'localhost', port, db };
for (const name of ['DATABASE_URL', 'MIGRATION_DATABASE_URL']) {
  const got = t(name, process.env[name] ?? '');
  for (const k of Object.keys(want))
    if (got[k] !== want[k]) { console.error(`${name}.${k} beklenen hedef değil`); process.exit(1); }
}
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^(DATABASE_URL|MIGRATION_DATABASE_URL)=(.*)$/);
    if (!m) continue;
    const dev = t(m[1], m[2].replace(/^["']|["']$/g, ''));
    // Same port means the dev Postgres server itself: refused even for another database name.
    if (dev.port === port || dev.db === db) { console.error(`hedef dev ${m[1]} ile çakışıyor`); process.exit(1); }
  }
}
console.log('[smoke-isolated] hedef doğrulandı: localhost:' + port + '/' + db);
EOF

BACKEND_PID=""
cleanup() {
  [ -n "$BACKEND_PID" ] && kill "$BACKEND_PID" 2>/dev/null || true
  if [ "${KEEP_DB:-}" != 1 ]; then
    docker exec "$PG" psql -U "$PG_USER" -d "$PG_ADMIN_DB" -qc "DROP DATABASE IF EXISTS $DB WITH (FORCE)" >/dev/null \
      && log "veritabanı silindi: $DB"
  fi
}
trap cleanup EXIT

mkdir -p "$LOG_DIR"
docker exec "$PG" psql -U "$PG_USER" -d "$PG_ADMIN_DB" -qc "CREATE DATABASE $DB" >/dev/null
(cd backend && npx prisma migrate deploy >"$LOG_DIR/migrate.log" 2>&1) || { log "migration hatası: $LOG_DIR/migrate.log"; exit 3; }

# Explicit env wins over --env-file, so the root .env only fills the remaining settings.
(cd backend && exec node --env-file-if-exists=../.env dist/main) >"$LOG_DIR/backend.log" 2>&1 &
BACKEND_PID=$!
for _ in $(seq 1 60); do
  curl -fs "http://127.0.0.1:$PORT/api/v1/health" >/dev/null && break
  kill -0 "$BACKEND_PID" 2>/dev/null || { log "backend durdu: $LOG_DIR/backend.log"; exit 3; }
  sleep 1
done
NOTICE="$(grep -o "PRIVACY_NOTICE_VERSION = '[^']*'" backend/src/legal/privacy-notice.ts | cut -d"'" -f2)"
set +e
SMOKE_API="http://127.0.0.1:$PORT/api/v1" SMOKE_FRESH=1 SMOKE_PRIVACY_NOTICE_VERSION="$NOTICE" \
  node deploy/smoke.mjs | tee "$LOG_DIR/smoke.log"
rc=${PIPESTATUS[0]}
set -e
exit "$rc"
