#!/usr/bin/env bash
# INF-11: deploy and rollback on the host (docs/DEPLOY.md). Run from the repository checkout.
#   deploy/deploy.sh deploy <sha>     backup → stop backend → migrate → start <sha> → health → smoke
#   deploy/deploy.sh rollback         back to the previous image tag (schema is NOT reverted; refuses after a migration)
# Exit codes: 0 ok, 1 failed (previous version running again when possible), 2 refused, 3 stopped after a migration.
#   deploy/deploy.sh init             first run only: roles (setup-roles.sql) on an empty database
# Env: IMAGE_PREFIX (e.g. ghcr.io/<owner>/pazarvision), BACKUP_DIR, SECRETS_FILE, APP_ENV_FILE,
#      APP_URL (health check through Caddy), FULL_SMOKE=1 (staging only: creates test accounts).
# On failure the previous tag is started again automatically only if no migration was applied.
set -euo pipefail
cd "$(dirname "$0")"
STATE="${STATE_DIR:-/var/lib/pazarvision}"; mkdir -p "$STATE"
# COMPOSE_FILE (staging: prod + override) wins over the default file.
DC=(docker compose); [ -n "${COMPOSE_FILE:-}" ] || DC+=(-f docker-compose.prod.yml)
BACKUP_DIR="${BACKUP_DIR:-/var/backups/pazarvision}"
hostpath() { (cd "$1" && { pwd -W 2>/dev/null || pwd; }); }
log() { echo "[$(date -u +%H:%M:%S)] $*"; }

# FKC-06: a FaturaKes host (FATURAKES_DOMAIN / FATURAKES_HOSTS / APP_EXTRA_ORIGINS) needs FATURAKES_ORIGIN,
# otherwise invitation and password-reset mails started there could not be sent. Values are never printed.
check_app_env() {
  local f="${APP_ENV_FILE:-/etc/pazarvision/app.env}" v
  if [ ! -f "$f" ]; then
    # An explicitly given file that does not exist must not skip the check.
    [ -z "${APP_ENV_FILE:-}" ] && return 0
    log "HATA: APP_ENV_FILE bulunamadı ($f)"; return 1
  fi
  val() { sed -n "s/^$1=//p" "$f" | tail -1 | tr -d '\r"'"'"; }
  if [ -n "$(val FATURAKES_DOMAIN)$(val FATURAKES_HOSTS)$(val APP_EXTRA_ORIGINS)" ]; then
    v="$(val FATURAKES_ORIGIN)"
    [ -n "$v" ] || { log "HATA: FaturaKes etkin ama FATURAKES_ORIGIN yok ($f)"; return 1; }
    [[ "$v" =~ ^https://[^/[:space:]]+$ ]] || { log "HATA: FATURAKES_ORIGIN https origin olmalı (yol yok)"; return 1; }
    [[ ",$(val APP_EXTRA_ORIGINS)," == *",$v,"* ]] \
      || { log "HATA: FATURAKES_ORIGIN APP_EXTRA_ORIGINS listesinde yok"; return 1; }
  fi
  return 0
}

# The new backend refuses to start without the 2FA key; find out before anything is stopped.
# Only the length is looked at, the value is never printed.
check_secrets() {
  local f="${SECRETS_FILE:-/etc/pazarvision/secrets.env}" v
  if [ ! -f "$f" ]; then
    [ -z "${SECRETS_FILE:-}" ] && return 0
    log "HATA: SECRETS_FILE bulunamadı ($f)"; return 1
  fi
  v="$(sed -n 's/^TOTP_ENCRYPTION_KEY=//p' "$f" | tail -1 | tr -d '\r')"
  [ "${#v}" -ge 32 ] || { log "HATA: TOTP_ENCRYPTION_KEY yok veya 32 karakterden kısa ($f); docs/DEPLOY.md"; return 1; }
}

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
    curl -fsS ${CURL_CA:+--cacert "$CURL_CA"} ${CURL_OPTS:-} -o /dev/null "$APP_URL/login" || { log "$APP_URL/login erişilemiyor"; return 1; }
    # Full chain Caddy → BFF (production mode) → backend (ENFORCE_HTTPS): a wrong login must be a 401
    # from the backend, not a 426 (HTTPS not forwarded) or a 5xx.
    local code
    code="$(curl -sS ${CURL_CA:+--cacert "$CURL_CA"} ${CURL_OPTS:-} -o /dev/null -w '%{http_code}'       -H "Origin: $APP_URL" -H 'x-tm-csrf: 1' -H 'content-type: application/json'       --data '{"email":"deploy-check@invalid.example","password":"Deploy-Check-1"}' "$APP_URL/api/auth/login")"
    [ "$code" = 401 ] || { log "giriş zinciri beklenmeyen yanıt: $code (401 bekleniyordu)"; return 1; }
  fi
  if [ "${FULL_SMOKE:-}" = 1 ]; then
    # Git Bash (staging on Windows): no argument path rewriting; mounts as C:/... paths.
    # The smoke container joins the "storage" network (backend and the files. alias are there).
    local net
    net="$("${DC[@]}" ps -q backend | xargs docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' | tr ' ' '\n' | grep '_storage$')"
    MSYS_NO_PATHCONV=1 docker run --rm --network "$net" \
      -e SMOKE_API=http://backend:4000/api/v1 -e SMOKE_FORWARDED_PROTO=https \
      -e SMOKE_PRIVACY_NOTICE_VERSION="$(sed -n "s/^export const PRIVACY_NOTICE_VERSION = '\(.*\)';/\1/p" ../backend/src/legal/privacy-notice.ts)" \
      -e SMOKE_FRESH=1 ${CERTS_DIR:+-e NODE_EXTRA_CA_CERTS=/certs/ca.crt -v "$CERTS_DIR:/certs:ro"} -e SMOKE_CLIENT_IP="198.51.100.$((RANDOM % 254 + 1))" -v "$(hostpath .)/smoke.mjs:/smoke.mjs:ro" node:24-alpine node /smoke.mjs \
      > "$STATE/smoke-$APP_TAG.log" 2>&1 || { tail -5 "$STATE/smoke-$APP_TAG.log"; log "smoke başarısız"; return 1; }
    log "smoke: $(grep -c '^ok' "$STATE/smoke-$APP_TAG.log") ok"
  fi
}

# Applied migrations (0 on an empty database).
migrations() {
  "${DC[@]}" exec -T postgres psql -U postgres -d ticaret_merkezi -tAc     "SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL" 2>/dev/null || echo 0
}

start() {
  export APP_TAG="$1"
  # Every service of the compose files (staging adds mailpit); migrate is in the "tools" profile.
  "${DC[@]}" up -d --no-build --remove-orphans
}

case "${1:-}" in
  init)
    export APP_TAG="${2:-none}"
    "${DC[@]}" up -d --no-build postgres
    wait_healthy postgres
    # Passwords come from the container's env (secrets file) and reach psql as \set lines on stdin,
    # never as command-line arguments (visible in the process list). Generated values are base64url.
    "${DC[@]}" exec -T postgres sh -c '
      case "$TM_APP_DB_PASSWORD$TM_MIGRATOR_DB_PASSWORD" in *[!0-9A-Za-z_-]*) echo "parola beklenmeyen karakter içeriyor" >&2; exit 1;; esac
      { printf "\\set app_password %s\n\\set migrator_password %s\n" "$TM_APP_DB_PASSWORD" "$TM_MIGRATOR_DB_PASSWORD"; cat; } |
        psql -v ON_ERROR_STOP=1 -U postgres -d ticaret_merkezi -f -' \
      < ../database/roles/setup-roles.sql >/dev/null
    log "roller hazır"
    ;;
  deploy)
    NEW="${2:?sha gerekli}"
    # Image tag and state file name: a commit SHA in production, a short label in staging.
    [[ "$NEW" =~ ^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$ ]] || { log "geçersiz etiket: $NEW"; exit 2; }
    check_app_env || exit 2
    check_secrets || exit 2
    PREV="$(cat "$STATE/current" 2>/dev/null || true)"
    log "deploy $NEW (önceki: ${PREV:-yok})"
    export APP_TAG="$NEW"
    if ! PULL_ERR="$("${DC[@]}" pull -q backend frontend migrate 2>&1)"; then
      log "pull başarısız (yerel imaj kullanılacak): $(tail -1 <<< "$PULL_ERR")"
    fi
    "${DC[@]}" up -d --no-build postgres redis minio
    wait_healthy postgres
    if [ -n "$PREV" ]; then
      bash ./backup.sh "$BACKUP_DIR" "${BACKUP_KEEP:-14}"
    fi
    MIG_BEFORE="$(migrations)"
    # Old code must not run against the new schema: stop workers/API before migrating.
    "${DC[@]}" stop backend >/dev/null 2>&1 || true
    MIG_OK=1
    "${DC[@]}" run --rm --no-deps migrate || MIG_OK=0
    MIG_AFTER="$(migrations)"
    echo "$NEW" > "$STATE/candidate"
    # `start` fails when a container never gets healthy: that must roll back too, not exit (set -e).
    if [ "$MIG_OK" = 1 ] && start "$NEW" && checks; then
      [ -n "$PREV" ] && echo "$PREV" > "$STATE/previous"
      echo "$NEW" > "$STATE/current"
      echo "$MIG_BEFORE $MIG_AFTER" > "$STATE/migrations-$NEW"
      log "deploy tamam: $NEW (migration $MIG_BEFORE → $MIG_AFTER)"
    else
      [ "$MIG_OK" = 1 ] || log "migration başarısız"
      log "kontroller başarısız"
      if [ -z "$PREV" ]; then log "önceki sürüm yok; elle müdahale gerekli"; exit 1; fi
      if [ "$MIG_BEFORE" != "$MIG_AFTER" ]; then
        # Schema moved forward: the previous code may not work on it (and may write data the
        # new schema does not expect). Stop instead of guessing; restore from the backup taken above
        # or run the migration's down.sql, then `rollback` with ALLOW_SCHEMA_AHEAD=1 if the change was additive.
        "${DC[@]}" stop backend frontend >/dev/null 2>&1 || true
        log "DURDU: bu deploy migration uyguladı ($MIG_BEFORE → $MIG_AFTER); uygulama durduruldu, otomatik geri dönüş yapılmadı."
        log "Seçenekler: down.sql + 'deploy.sh rollback' veya $BACKUP_DIR yedeğinden geri yükleme (docs/DEPLOY.md §5)."
        echo "$MIG_BEFORE $MIG_AFTER" > "$STATE/migrations-$NEW"
        echo "$NEW" > "$STATE/current"; echo "$PREV" > "$STATE/previous"
        exit 3
      fi
      log "şema değişmedi; $PREV sürümüne geri dönülüyor"
      if start "$PREV" && checks; then log "geri dönüldü: $PREV"; else log "GERİ DÖNÜŞ DA BAŞARISIZ: elle müdahale"; fi
      exit 1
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
    start "$PREV" && checks || { log "rollback kontrolleri başarısız: elle müdahale"; exit 1; }
    echo "$PREV" > "$STATE/current"; echo "$CUR" > "$STATE/previous"
    log "rollback tamam: $PREV"
    ;;
  *) sed -n '2,9p' "$0"; exit 2 ;;
esac
