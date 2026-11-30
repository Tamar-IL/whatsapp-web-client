#!/usr/bin/env bash
# One-time setup of the TEST (staging) copy, on the same server and the same
# domain as production. Run it from the STAGING folder:
#
#   ./deploy/setup-staging.sh                       # production is in ~/whatsapp-web-client
#   ./deploy/setup-staging.sh /path/to/production   # if it lives elsewhere
#
# What it does (asks before changing anything):
#   1. Creates .env.staging from production's .env (same Twilio account, same
#      login password) with its own database, secret, TEST label and the
#      Twilio WhatsApp Sandbox as sender.
#   2. Gives the production web server (Caddy) the config that can route to
#      staging — validated first; the old files are backed up and restored if
#      anything is wrong. The production app itself is not restarted.
#   3. Builds and starts the staging copy.
#   4. Turns on /staging-on, /staging-off and /staging/... on your domain.
set -euo pipefail
cd "$(dirname "$0")/.."
STG="$PWD"
PROD="$(cd "${1:-$HOME/whatsapp-web-client}" 2>/dev/null && pwd || true)"

say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31mERROR: %s\033[0m\n' "$*" >&2; exit 1; }

[ -n "$PROD" ] && [ -f "$PROD/.env" ] && [ -f "$PROD/docker-compose.yml" ] \
  || die "Production folder not found (looked in ${1:-$HOME/whatsapp-web-client}). Run: $0 /path/to/production"
[ "$PROD" != "$STG" ] || die "Run this from a SEPARATE staging folder, not from production."
command -v docker >/dev/null || die "Docker is not installed."

# Safety: this script runs `docker compose up -d` in production, which starts
# the Docker Caddy. If another web server on this machine owns ports 80/443
# (e.g. a system caddy.service serving other sites), that takes those sites
# down. See docs/06-incident-two-web-servers.md.
for svc in caddy nginx apache2 httpd; do
  if systemctl is-enabled --quiet "$svc" 2>/dev/null || systemctl is-active --quiet "$svc" 2>/dev/null; then
    die "A system web server ($svc.service) is installed on this server and may serve other sites on ports 80/443.
       Running this script would start the Docker Caddy and take those sites down.
       Nothing was changed. Read docs/06-incident-two-web-servers.md first."
  fi
done
[ -n "$(cd "$PROD" && docker compose ps --status running -q caddy 2>/dev/null)" ] \
  || die "The production Docker Caddy is not running, so something else serves ports 80/443.
       Starting it would take those sites down. Nothing was changed.
       Read docs/06-incident-two-web-servers.md first."

getv() { grep -E "^$1=" "$2" 2>/dev/null | tail -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
PROD_URL="$(getv PUBLIC_BASE_URL "$PROD/.env")"; PROD_URL="${PROD_URL%/}"
[ -n "$PROD_URL" ] || die "PUBLIC_BASE_URL is missing in $PROD/.env"
STG_URL="$PROD_URL/staging"

cat <<INFO

  Production folder : $PROD   (address: $PROD_URL)
  Staging folder    : $STG    (branch: $(git rev-parse --abbrev-ref HEAD))

  After setup:
    $PROD_URL/staging-on    -> your browser sees the TEST copy
    $PROD_URL/staging-off   -> back to the real app
  Customers and every other browser keep using the real app.

INFO
read -r -p "Continue? [y/N] " ok
[ "$ok" = "y" ] || [ "$ok" = "Y" ] || die "Cancelled — nothing was changed."

# ---- 1. .env.staging --------------------------------------------------------
setkv() { # setkv KEY VALUE FILE — replace or append
  local k="$1" v="$2" f="$3"
  grep -vE "^$k=" "$f" > "$f.tmp" || true
  printf '%s=%s\n' "$k" "$v" >> "$f.tmp"
  mv "$f.tmp" "$f"
}
if [ -f .env.staging ]; then
  say "1/4 .env.staging already exists — keeping it"
else
  say "1/4 Creating .env.staging from production's .env"
  cp "$PROD/.env" .env.staging
  chmod 600 .env.staging
  for k in MAKE_WEBHOOK_URL MEDIA_PUBLIC_BASE_URL SITE_ADDRESS TLS_OPTS; do
    grep -vE "^$k=" .env.staging > .env.staging.tmp || true; mv .env.staging.tmp .env.staging
  done
  setkv PUBLIC_BASE_URL "$STG_URL" .env.staging
  setkv ENV_LABEL TEST .env.staging
  setkv SESSION_COOKIE_NAME wweb_staging.sid .env.staging
  setkv SESSION_SECRET "$(openssl rand -hex 32)" .env.staging
  setkv POSTGRES_USER wweb_staging .env.staging
  setkv POSTGRES_PASSWORD "$(openssl rand -hex 24)" .env.staging
  setkv POSTGRES_DB wweb_staging .env.staging
  setkv TWILIO_WHATSAPP_SENDER "whatsapp:+14155238886" .env.staging
  echo "   Login: same email and password as the real app."
fi

# ---- 2. production Caddy config --------------------------------------------
say "2/4 Updating the production web server config (validated first)"
BACKUP="$PROD/.backup-before-staging-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP/deploy"
cp "$PROD/docker-compose.yml" "$BACKUP/"
cp -r "$PROD/deploy/." "$BACKUP/deploy/"
restore() {
  echo "   Restoring the previous production files from $BACKUP"
  cp "$BACKUP/docker-compose.yml" "$PROD/docker-compose.yml"
  cp -r "$BACKUP/deploy/." "$PROD/deploy/"
}
mkdir -p "$PROD/deploy/sites"
cp docker-compose.yml "$PROD/docker-compose.yml"
cp deploy/Caddyfile deploy/check-caddy.sh "$PROD/deploy/"
cp deploy/sites/00-placeholder.caddy deploy/sites/00-placeholder.routes \
   deploy/sites/staging.routes.example deploy/sites/staging.caddy.example "$PROD/deploy/sites/"
if ! "$PROD/deploy/check-caddy.sh"; then restore; die "The new config did not validate. Production was left as it was."; fi
if ! (cd "$PROD" && docker compose up -d); then restore; (cd "$PROD" && docker compose up -d) || true; die "Could not apply the new config. Restored the previous one."; fi
echo "   Production is running. Backup of the old files: $BACKUP"

# ---- 3. staging stack --------------------------------------------------------
say "3/4 Building and starting the staging copy (first build takes a few minutes)"
docker compose --env-file .env.staging -f docker-compose.staging.yml up -d --build

# ---- 4. routes ----------------------------------------------------------------
say "4/4 Turning on /staging-on, /staging-off and /staging/..."
cp "$PROD/deploy/sites/staging.routes.example" "$PROD/deploy/sites/staging.routes"
if ! "$PROD/deploy/check-caddy.sh"; then rm -f "$PROD/deploy/sites/staging.routes"; die "Routes did not validate — removed them; production unchanged."; fi
(cd "$PROD" && docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile)

cat <<DONE

  ✅ Staging is ready.

  1. Open  $PROD_URL/staging-on   → orange TEST bar → log in (same password).
     Back to the real app:  $PROD_URL/staging-off

  2. Twilio Console → Messaging → Try it out → Send a WhatsApp message:
       - from your phone send "join <code>" to +1 415 523 8886 on WhatsApp
       - Sandbox settings → "When a message comes in":
           $STG_URL/webhooks/twilio/inbound
         Status callback:
           $STG_URL/webhooks/twilio/status

  Later, to test another branch:   ./deploy/staging.sh deploy <branch>

DONE
