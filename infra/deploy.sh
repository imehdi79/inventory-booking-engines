#!/usr/bin/env bash
# Runs ON the Linux VPS, from anywhere inside the repo checkout.
#   infra/deploy.sh          pull, build, migrate, restart
#   infra/deploy.sh --seed   same, then seed/reset the demo data (first deploy)
set -euo pipefail

cd "$(dirname "$0")"
[ -f .env.prod ] || { echo "infra/.env.prod missing: copy .env.prod.example and fill it in" >&2; exit 1; }
dc() { docker compose -f docker-compose.prod.yml --env-file .env.prod "$@"; }

git pull --ff-only
dc build
dc up -d postgres
# Migrations on every deploy, before the new API containers start.
dc run --rm inventory-migrate
dc run --rm booking-migrate
dc up -d --remove-orphans

if [ "${1:-}" = "--seed" ]; then
  # demo:reset truncates and re-seeds each app (same job the 03:00 UTC scheduler runs).
  dc exec -T -w /app/apps/inventory-api inventory-scheduler node dist/demo/reset.js
  dc exec -T -w /app/apps/booking-api booking-scheduler node dist/demo/reset.js
fi

dc ps
for url in https://inventory-api.mehdify.com/health https://booking-api.mehdify.com/health; do
  curl -fsS --retry 10 --retry-delay 3 --retry-connrefused "$url" && echo " <- $url"
done
