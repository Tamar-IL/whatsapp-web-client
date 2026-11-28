#!/usr/bin/env bash
# Validate deploy/Caddyfile (+ deploy/sites/*) in a throw-away container BEFORE
# applying it, so a typo can never take the live site down. Run in the
# production folder. Exit code 0 = valid.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; [ -f .env ] && . ./.env; set +a
docker run --rm \
  -v "$PWD/deploy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -v "$PWD/deploy/sites:/etc/caddy/sites:ro" \
  -e SITE_ADDRESS="${SITE_ADDRESS:-:443}" -e TLS_OPTS="${TLS_OPTS:-internal}" \
  caddy:2 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
echo "Caddy config is valid."
