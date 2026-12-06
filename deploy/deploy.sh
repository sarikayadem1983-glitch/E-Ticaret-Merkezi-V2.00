#!/usr/bin/env bash
# INF-11: deploy and rollback on the host (docs/DEPLOY.md). Run from the repository checkout.
#   deploy/deploy.sh deploy <sha>     backup → stop backend → migrate → start <sha> → health → smoke
#   deploy/deploy.sh rollback         back to the previous image tag (schema is NOT reverted)
#   deploy/deploy.sh init             first run only: roles (setup-roles.sql) on an empty database
# Env: IMAGE_PREFIX (e.g. ghcr.io/<owner>/pazarvision), BACKUP_DIR, SECRETS_FILE, APP_ENV_FILE,
#      APP_URL (health check through Caddy), FULL_SMOKE=1 (staging only: creates test accounts).
# On failure after the switch the previous tag is started again automatically.
set -euo pipefail
cd "$(dirname "$0")"
STATE="${STATE_DIR:-/var/lib/pazarvision}"; mkdir -p "$STATE"
# COMPOSE_FILE (staging: prod + override) wins over the default file.
DC=(docker compose); [ -n "${COMPOSE_FILE:-}" ] || DC+=(-f docker-compose.prod.yml)
BACKUP_DIR="${BACKUP_DIR:-/var/backups/pazarvision}"
log() { echo "[$(date -u +%H:%M:%S)] $*"; }

wait_healthy() {
  local svc="$1" id
  for _ in $(seq 1 60); do
    id="$("${DC[@]}" ps -q "$svc")"
    [ -n "$id" ] && [ "$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null)" = healthy ] && return 0
    sleep 3
  done
  return 1
}

checks() {
  wait_healthy backend || { log "backend sağlıksız"; return 1; }
  wait_healthy frontend || { log "frontend sağlıksız"; return 1; }
  "${DC[@]}" exec -T backend wget -qO- http://127.0.0.1:4000/api/v1/health | grep -q '"status":"ok"' \
    || { log "/health ok değil"; return 1; }
  if [ -n "${APP_URL:-}" ]; then
    curl -fsS ${CURL_CA:+--cacert "$CURL_CA"} -o /dev/null "$APP_URL/login" || { log "$APP_URL/login erişilemiyor"; return 1; }
  fi
  if [ "${FULL_SMOKE:-}" = 1 ]; then
    docker run --rm --network "$("${DC[@]}" ps -q backend | xargs docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{end}}')" \
      -e SMOKE_API=http://backend:4000/api/v1 -v "$PWD/smoke.mjs:/smoke.mjs:ro" node:24-alpine node /smoke.mjs \
      > "$STATE/smoke-$APP_TAG.log" 2>&1 || { tail -5 "$STATE/smoke-$APP_TAG.log"; log "smoke başarısız"; return 1; }
    log "smoke: $(grep -c '^ok' "$STATE/smoke-$APP_TAG.log") ok"
  fi
}

start() {
  export APP_TAG="$1"
  "${DC[@]}" up -d --no-build postgres redis minio
  "${DC[@]}" up -d --no-build backend frontend caddy
}

case "${1:-}" in
  init)
    export APP_TAG="${2:-none}"
    "${DC[@]}" up -d --no-build postgres
    wait_healthy postgres
    # Passwords from the secrets file, passed as psql variables over stdin (not argv).
    "${DC[@]}" exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U postgres -d ticaret_merkezi \
      -v app_password="$TM_APP_DB_PASSWORD" -v migrator_password="$TM_MIGRATOR_DB_PASSWORD" -f -' \
      < ../database/roles/setup-roles.sql >/dev/null
    log "roller hazır"
    ;;
  deploy)
    NEW="${2:?sha gerekli}"
    PREV="$(cat "$STATE/current" 2>/dev/null || true)"
    log "deploy $NEW (önceki: ${PREV:-yok})"
    export APP_TAG="$NEW"
    "${DC[@]}" pull -q backend frontend migrate 2>/dev/null || log "pull atlandı (yerel imaj)"
    "${DC[@]}" up -d --no-build postgres redis minio
    wait_healthy postgres
    if [ -n "$PREV" ]; then
      bash ./backup.sh "$BACKUP_DIR"
    fi
    MIG_BEFORE="$("${DC[@]}" exec -T postgres psql -U postgres -d ticaret_merkezi -tAc \
      "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL" 2>/dev/null || echo 0)"
    # Old code must not run against the new schema: stop workers/API before migrating.
    "${DC[@]}" stop backend >/dev/null 2>&1 || true
    "${DC[@]}" run --rm --no-deps migrate
    MIG_AFTER="$("${DC[@]}" exec -T postgres psql -U postgres -d ticaret_merkezi -tAc \
      "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL")"
    echo "$NEW" > "$STATE/candidate"
    start "$NEW"
    if checks; then
      [ -n "$PREV" ] && echo "$PREV" > "$STATE/previous"
      echo "$NEW" > "$STATE/current"
      echo "$MIG_BEFORE $MIG_AFTER" > "$STATE/migrations-$NEW"
      log "deploy tamam: $NEW (migration $MIG_BEFORE → $MIG_AFTER)"
    else
      log "kontroller başarısız; geri dönülüyor"
      if [ -z "$PREV" ]; then log "önceki sürüm yok; elle müdahale gerekli"; exit 1; fi
      [ "$MIG_BEFORE" != "$MIG_AFTER" ] && log "UYARI: bu deploy migration uyguladı ($MIG_BEFORE → $MIG_AFTER); şema geri alınmadı (down.sql veya $BACKUP_DIR yedeği)"
      start "$PREV"; checks && log "geri dönüldü: $PREV"; exit 1
    fi
    ;;
  rollback)
    CUR="$(cat "$STATE/current")"; PREV="$(cat "$STATE/previous")"
    read -r B A < "$STATE/migrations-$CUR" || true
    if [ "${B:-0}" != "${A:-0}" ] && [ "${ALLOW_SCHEMA_AHEAD:-}" != 1 ]; then
      log "DURDU: $CUR migration uyguladı ($B → $A). Eski kod yeni şemayla çalışmayabilir."
      log "Önce down.sql veya yedekten geri yükleme; bilerek devam için ALLOW_SCHEMA_AHEAD=1."
      exit 2
    fi
    log "rollback $CUR → $PREV"
    start "$PREV"
    checks
    echo "$PREV" > "$STATE/current"; echo "$CUR" > "$STATE/previous"
    log "rollback tamam: $PREV"
    ;;
  *) sed -n '2,9p' "$0"; exit 2 ;;
esac
