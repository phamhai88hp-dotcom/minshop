#!/usr/bin/env bash
# Isolated security suite: fresh local D1 + local `wrangler dev`, then the attacks.
# Needs a finished `npm run build` (dist/server) and e2e deps (Playwright).
# Never touches the real site, real D1, R2 or Drive.
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT="${1:-/tmp/bao-mat}"
STATE=.wrangler/security-state
rm -rf "$STATE"
{
  printf 'AUTH_SECRET=%s\n' "$(openssl rand -hex 32)"
  printf 'SECRETS_KEK=%s\n' "$(openssl rand -base64 32)"
  printf 'WORKERS_CACHE_DISABLED=1\nNT_INVENTORY_ENABLED=1\n'
} > dist/server/.dev.vars
npx --no-install wrangler d1 migrations apply DB -c dist/server/wrangler.json --local --persist-to "$STATE" > /tmp/bao-mat-migrate.log 2>&1
npx --no-install wrangler dev -c dist/server/wrangler.json --persist-to "$STATE" --port 8787 > /tmp/bao-mat-dev.log 2>&1 &
DEV=$!
trap 'kill $DEV 2>/dev/null; pkill -f "workerd serve.*localhost:8787" 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do curl -s -o /dev/null http://localhost:8787/ && break; sleep 1; done
SEC_STATE="$STATE" node --experimental-strip-types e2e/security/run.mjs --out "$OUT"
