#!/usr/bin/env bash
# INF-11: one-time local staging setup (OPS-03 §11: staging = local dev machine).
#   deploy/staging/setup.sh <dir outside the repo, e.g. ~/pazarvision-staging>
# Creates: certs/ (local CA + one cert for *.pazarvision.localhost and mailpit), secrets.env
# (deploy/generate-secrets.mjs), app.env (staging domains), staging.env (compose variables).
# Nothing here is used in production.
set -euo pipefail
# Git Bash would rewrite "/CN=..." into a Windows path.
export MSYS2_ARG_CONV_EXCL="/CN="
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# Docker on Windows (Git Bash) needs C:/... paths in compose variables.
native() { (cd "$1" && { pwd -W 2>/dev/null || pwd; }); }
DIR="${1:?hedef klasör gerekli}"; mkdir -p "$DIR/certs"; DIR="$(cd "$DIR" && pwd)"
case "$DIR/" in "$ROOT"/*) echo "HATA: staging klasörü repo dışında olmalı" >&2; exit 2;; esac
D=pazarvision.localhost; C="$DIR/certs"
if [ ! -f "$C/ca.crt" ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=PazarVision staging CA" \
    -keyout "$C/ca.key" -out "$C/ca.crt" 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -subj "/CN=$D" -keyout "$C/staging.key" -out "$C/staging.csr" 2>/dev/null
  printf "subjectAltName=DNS:%s,DNS:*.%s,DNS:mailpit\nextendedKeyUsage=serverAuth\n" "$D" "$D" > "$C/ext.cnf"
  openssl x509 -req -in "$C/staging.csr" -CA "$C/ca.crt" -CAkey "$C/ca.key" -CAcreateserial -days 365 \
    -extfile "$C/ext.cnf" -out "$C/staging.crt" 2>/dev/null
  # Containers run as non-root users: the key must be readable inside the bind mount.
  chmod 644 "$C/staging.key"; rm -f "$C/staging.csr" "$C/ext.cnf"
fi
[ -f "$DIR/secrets.env" ] || node "$ROOT/deploy/generate-secrets.mjs" "$DIR/secrets.env"
sed -e "s/pazarvision\.com\.tr/$D/g" \
    -e "s#^TLS=.*#TLS=/certs/staging.crt /certs/staging.key#" \
    -e "s#^SYNC_LIVE_CALLS=.*#SYNC_LIVE_CALLS=false#" \
    -e "s#^SMTP_HOST=.*#SMTP_HOST=mailpit#" -e "s#^SMTP_PORT=.*#SMTP_PORT=1025#" \
    -e "s#^ACME_EMAIL=.*#ACME_EMAIL=staging@$D#" \
    "$ROOT/deploy/app.env.example" > "$DIR/app.env"
R="$(native "$ROOT")"; N="$(native "$DIR")"
cat > "$DIR/staging.env" <<ENV
COMPOSE_PROJECT_NAME="pazarvision-staging"
COMPOSE_PATH_SEPARATOR="|"
COMPOSE_FILE="$R/deploy/docker-compose.prod.yml|$R/deploy/staging/docker-compose.staging.yml"
SECRETS_FILE="$N/secrets.env"
APP_ENV_FILE="$N/app.env"
CERTS_DIR="$N/certs"
STATE_DIR="$DIR/state"
BACKUP_DIR="$DIR/backups"
BIND_ADDR="127.0.0.1"
HTTP_PORT="80"
HTTPS_PORT="443"
FILES_DOMAIN="files.$D"
APP_URL="https://app.$D"
CURL_CA="$N/certs/ca.crt"
# Windows curl (schannel) cannot check revocation for the local CA.
CURL_OPTS="--ssl-no-revoke"
FULL_SMOKE="1"
ENV
echo "hazır: $DIR (kullanım: set -a; . $DIR/staging.env; set +a; deploy/deploy.sh ...)"
