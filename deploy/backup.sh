#!/usr/bin/env bash
# INF-11 / OPS-03: verified backup of the compose stack (prod or local staging).
#   deploy/backup.sh <out-dir> [keep=14]
# 1. pg_dump -Fc inside the postgres container (as postgres), written .part then renamed.
# 2. Verification: restore into a throwaway database in the same container and compare its per-table
#    row counts with the rows inside the dump itself (same snapshot, so live writes cannot make it
#    fail), then drop it. 3. MinIO data as tar. 4. SHA-256 manifest.
# Copying the folder off the host is a separate step (docs/DEPLOY.md §4).
# Exit 0 only if everything succeeded. Retention removes only this script's own older runs.
set -euo pipefail
# Git Bash (staging on Windows) must not rewrite container paths such as /data.
export MSYS_NO_PATHCONV=1
OUT="${1:?çıktı klasörü gerekli}"; KEEP="${2:-14}"
case "$KEEP" in ''|*[!0-9]*|0) echo "HATA: saklanacak yedek sayısı en az 1 olmalı" >&2; exit 2;; esac
DC=(docker compose); [ -n "${COMPOSE_FILE:-}" ] || DC+=(-f "$(dirname "$0")/docker-compose.prod.yml")
TS="$(date -u +%Y%m%dT%H%M%SZ)"; DIR="$OUT/backup-$TS"; CHECK_DB="tm_backup_check_$$"
mkdir -p "$DIR"; chmod 700 "$OUT" "$DIR"
psql_c() { "${DC[@]}" exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -tAq "$@"; }
DONE=0
cleanup() {
  psql_c -d postgres -c "DROP DATABASE IF EXISTS $CHECK_DB" >/dev/null 2>&1 || true
  # An incomplete backup must not look like a usable one (or count toward retention).
  [ "$DONE" = 1 ] || rm -rf -- "$DIR"
}
trap cleanup EXIT

"${DC[@]}" exec -T postgres pg_dump -U postgres -Fc ticaret_merkezi > "$DIR/db.dump.part"
mv "$DIR/db.dump.part" "$DIR/db.dump"

# Rows per table in the dump: count the COPY data lines of each public table.
FROM_DUMP="$("${DC[@]}" exec -T postgres pg_restore -f - --data-only < "$DIR/db.dump" | awk '
  /^COPY public\./ { t = $2; sub(/^public\./, "", t); gsub(/"/, "", t); n = 0; inside = 1; next }
  inside && /^\\.$/ { print t "=" n; inside = 0; next }
  inside { n++ }' | LC_ALL=C sort | paste -sd, -)"
COUNTS="SELECT string_agg(table_name || '=' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text, ',' ORDER BY table_name COLLATE \"C\") FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"
psql_c -d postgres -c "CREATE DATABASE $CHECK_DB" >/dev/null
"${DC[@]}" exec -T postgres pg_restore -U postgres -d "$CHECK_DB" --no-owner --no-privileges < "$DIR/db.dump"
RESTORED="$(psql_c -d "$CHECK_DB" -c "$COUNTS")"
[ -n "$FROM_DUMP" ] && [ "$FROM_DUMP" = "$RESTORED" ] || { echo "HATA: geri yüklenen satır sayıları dump ile eşleşmiyor" >&2; exit 1; }
TABLES="$(tr ',' '\n' <<< "$RESTORED" | grep -c .)"

"${DC[@]}" exec -T minio tar -C /data -cf - . > "$DIR/objects.tar"
(cd "$DIR" && sha256sum db.dump objects.tar > SHA256SUMS)

DONE=1
ls -1d "$OUT"/backup-* 2>/dev/null | sort | head -n "-$KEEP" | while read -r old; do rm -rf -- "$old"; done
echo "ok: $DIR; $TABLES tablo geri yüklemede eşit"
