#!/usr/bin/env bash
# R-35: creates the isolated local e2e database (default tm_e2e) and its roles/privileges.
# Never touches POSTGRES_DB. Safe to re-run. Migrations are applied by the e2e global setup.
# Usage: bash database/scripts/prepare-e2e-db.sh [db-name]
set -euo pipefail
export MSYS_NO_PATHCONV=1

REPO="$(cd "$(dirname "$0")/../.." && pwd)"
CONTAINER=tm-postgres
DB="${1:-tm_e2e}"
die() { echo "HATA: $*" >&2; exit 2; }

[[ "$DB" =~ ^tm_e2e(_[a-z0-9_]+)?$ ]] || die "veritabanı adı tm_e2e* olmalı: $DB"
envval() { grep -E "^$1=" "$REPO/.env" | tail -n1 | cut -d= -f2- | tr -d '\r"'; }
SOURCE_DB="$(envval POSTGRES_DB)"
PG_SUPER="$(envval POSTGRES_USER)"
APP_PW="$(envval TM_APP_DB_PASSWORD)"
MIG_PW="$(envval TM_MIGRATOR_DB_PASSWORD)"
[ -n "$PG_SUPER" ] && [ -n "$APP_PW" ] && [ -n "$MIG_PW" ] || die ".env eksik (POSTGRES_USER/TM_APP_DB_PASSWORD/TM_MIGRATOR_DB_PASSWORD)"
[ "$DB" != "$SOURCE_DB" ] || die "dev veritabanı kullanılamaz: $DB"

psql_su() { docker exec -i "$CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -U "$PG_SUPER" "$@"; }

if [ "$(psql_su -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname = '$DB'")" != "1" ]; then
  psql_su -d postgres -c "CREATE DATABASE \"$DB\""
  echo "oluşturuldu: $DB"
else
  echo "mevcut: $DB"
fi
# Same passwords as .env, so existing role passwords stay unchanged.
psql_su -d "$DB" -v app_password="$APP_PW" -v migrator_password="$MIG_PW" < "$REPO/database/roles/setup-roles.sql" >/dev/null
echo "roller ve yetkiler hazır: $DB (migration'ları e2e global setup uygular)"
