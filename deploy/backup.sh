#!/usr/bin/env bash
# INF-11 / OPS-03: verified backup of the compose stack (prod or local staging).
#   deploy/backup.sh <out-dir> [keep=14]
# 1. pg_dump -Fc inside the postgres container (as postgres), written .part then renamed.
# 2. Verification: restore into a throwaway database in the same container, compare per-table
#    row counts with the source, drop it. 3. MinIO data as tar. 4. SHA-256 manifest.
# 5. WAL archive copied (rsync to backup-1 is the timer's job, docs/DEPLOY.md).
# Exit 0 only if everything succeeded. Retention removes only this script's own older runs.
set -euo pipefail
# Git Bash (staging on Windows) must not rewrite container paths such as /data.
export MSYS_NO_PATHCONV=1
OUT="${1:?çıktı klasörü gerekli}"; KEEP="${2:-14}"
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

COUNTS="SELECT string_agg(table_name || '=' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text, ',' ORDER BY table_name) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"
SRC="$(psql_c -d ticaret_merkezi -c "$COUNTS")"
psql_c -d postgres -c "CREATE DATABASE $CHECK_DB" >/dev/null
"${DC[@]}" exec -T postgres pg_restore -U postgres -d "$CHECK_DB" --no-owner --no-privileges < "$DIR/db.dump"
DST="$(psql_c -d "$CHECK_DB" -c "$COUNTS")"
[ "$SRC" = "$DST" ] || { echo "HATA: geri yükleme satır sayıları eşleşmiyor" >&2; exit 1; }
TABLES="$(tr ',' '\n' <<< "$SRC" | grep -c .)"

"${DC[@]}" exec -T minio tar -C /data -cf - . > "$DIR/objects.tar"
"${DC[@]}" exec -T postgres sh -c 'tar -C /wal-archive -cf - .' > "$DIR/wal.tar"
(cd "$DIR" && sha256sum db.dump objects.tar wal.tar > SHA256SUMS)

DONE=1
ls -1d "$OUT"/backup-* 2>/dev/null | sort | head -n "-$KEEP" | while read -r old; do rm -rf -- "$old"; done
echo "ok: $DIR; $TABLES tablo geri yüklemede eşit"
