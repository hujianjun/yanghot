#!/bin/sh
# Cloady entrypoint: migrate + seed on boot, publish the canonical URL from Cloady's own variable,
# then start the API. The resident worker is intentionally absent; an external scheduler triggers
# one-shot ticks through /api/internal/cron-tick.
set -e

if [ -z "${SITE_URL:-}" ] && [ -n "${CLOADY_PRIMARY_URL:-}" ]; then
  export SITE_URL="$CLOADY_PRIMARY_URL"
fi

node scripts/migrate.ts
node scripts/seed.ts

exec node apps/api/src/main.ts
