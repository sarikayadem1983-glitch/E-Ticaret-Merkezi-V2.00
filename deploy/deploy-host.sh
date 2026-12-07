#!/usr/bin/env bash
# INF-11: production host entry point (called by .github/workflows/deploy.yml over SSH, or by hand).
#   sudo deploy/deploy-host.sh deploy <sha> | rollback
# Loads /etc/pazarvision/deploy.env (IMAGE_PREFIX, APP_URL, BACKUP_DIR, ...) and logs to /var/log.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "root olarak çalıştırın (sudo)" >&2; exit 2; }
set -a; . /etc/pazarvision/deploy.env; set +a
: "${IMAGE_PREFIX:?deploy.env içinde IMAGE_PREFIX gerekli}"
# Prod never runs the full smoke test (it creates accounts).
unset FULL_SMOKE
LOG="/var/log/pazarvision/deploy-$(date -u +%Y%m%dT%H%M%SZ).log"; mkdir -p "$(dirname "$LOG")"
exec > >(tee -a "$LOG") 2>&1
exec "$(dirname "$0")/deploy.sh" "$@"
