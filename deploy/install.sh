#!/usr/bin/env sh
# One command on a fresh Linux box with Docker installed:
#   sh deploy/install.sh
set -eu
cd "$(dirname "$0")/.."
docker compose -f deploy/docker-compose.yml up -d --build
echo "CreditLedger is up on http://localhost:3000"
echo "First visit: create the owner account (business name, your name, email, password)."
echo "Backups: docker run --rm -v creditledger-data:/data -v \"$PWD/backups:/backups\" node:22-bookworm-slim node -e \"const D=require('/app/node_modules/better-sqlite3')\" 2>/dev/null || true"
