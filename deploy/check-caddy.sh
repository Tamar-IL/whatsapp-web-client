#!/usr/bin/env bash
# Validate deploy/Caddyfile (+ deploy/sites/*) in a throw-away container BEFORE
# applying it, so a typo can never take the live site down. Run in the
# production folder. Exit code 0 = valid.
set -euo pipefail
cd "$(dirname "$0")/.."
# Read only the two values Caddy needs (don't source .env: passwords may hold $ or spaces).
getv() { grep -E "^$1=" .env 2>/dev/null | tail -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
SITE="$(getv SITE_ADDRESS)"; TLS="$(getv TLS_OPTS)"
docker run --rm \
  -v "$PWD/deploy/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -v "$PWD/deploy/sites:/etc/caddy/sites:ro" \
  -e SITE_ADDRESS="${SITE:-:443}" -e TLS_OPTS="${TLS:-internal}" \
  caddy:2 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
echo "Caddy config is valid."
