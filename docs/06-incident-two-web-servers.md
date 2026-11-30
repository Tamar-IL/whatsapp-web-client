# Incident: the main site lost HTTPS after the staging setup (2026-11-29)

## What happened

After `deploy/setup-staging.sh` ran on the server, the main site
`https://swenlly.com` stopped working with **`ERR_SSL_PROTOCOL_ERROR`**.
`whatsapp.swenlly.com` kept working.

## Why

The server runs **two** web servers that both want ports **80 and 443**:

| Web server | Installed as | Serves |
| --- | --- | --- |
| **System Caddy** | `caddy.service` (systemd), config in `/etc/caddy/Caddyfile` | `swenlly.com` (and the other sites on the server) |
| **Docker Caddy** | the `caddy` service in this repo's `docker-compose.yml` | only `$SITE_ADDRESS` (`whatsapp.swenlly.com`) |

Only one program can listen on a port. The staging setup script ran
`docker compose up -d` in the **production** folder. That command starts
**every** service in `docker-compose.yml`, including the Docker Caddy. The
Docker Caddy took ports 80/443, and the system Caddy failed
(`caddy.service … failed`). The Docker Caddy has no `swenlly.com` site, so it
has no certificate for it and drops the TLS handshake. That drop is what the
browser shows as `ERR_SSL_PROTOCOL_ERROR`.

Nothing was wrong with the certificates themselves, and nothing in the Caddy
config files removed `swenlly.com`. The Caddyfile in this repo never contained
it.

How it was confirmed:

```bash
ss -tlnp | grep -E ':80 |:443 '                     # docker-proxy owns 80/443
systemctl list-units --type=service --all | grep caddy   # caddy.service failed
docker ps --format '{{.Names}}\t{{.Status}}\t{{.Ports}}' # caddy container started at setup time
```

## Rules so it does not happen again

1. **One web server owns ports 80/443 on this server.** Before running anything
   that starts containers in production, know which one it is:
   ```bash
   ss -tlnp | grep -E ':80 |:443 '
   systemctl is-active caddy nginx apache2
   ```
2. **If the system Caddy is the one** (it serves `swenlly.com` and the other
   sites), the Docker Caddy must never start. Create, on the server only (it is
   not committed), `~/whatsapp-web-client/docker-compose.override.yml`:
   ```yaml
   services:
     caddy:
       profiles: ["disabled"]   # the system Caddy serves 80/443 on this server
   ```
   Docker Compose reads this file automatically, so `docker compose up -d`
   (including the normal update command) no longer starts the Docker Caddy.
   The system Caddy must then route `whatsapp.swenlly.com` (and staging) to the
   app itself.
3. **If you move everything into the Docker Caddy instead**, add every other
   site (e.g. `swenlly.com`) as a file in `deploy/sites/<name>.caddy`, validate
   with `./deploy/check-caddy.sh`, and then turn the system Caddy off for good,
   so it cannot grab the ports after a reboot:
   ```bash
   systemctl disable --now caddy
   ```
4. **Never run `docker compose up -d` in production without checking the list
   above.** `deploy/setup-staging.sh` now does this check itself and stops,
   changing nothing, if a system web server is installed or the production
   Docker Caddy is not already the one running.
5. **After any change**, open *every* domain on the server, not only the one
   you changed:
   ```bash
   for d in swenlly.com whatsapp.swenlly.com; do
     printf '%s  ' "$d"; curl -s -o /dev/null -w '%{http_code}\n' "https://$d" || echo FAILED
   done
   ```

## Quick rollback (if it happens again)

Give the ports back to the system Caddy:

```bash
cd ~/whatsapp-web-client
docker compose stop caddy
systemctl reset-failed caddy
systemctl start caddy
```

To undo the rollback, run `systemctl stop caddy`, then `docker compose start caddy`.
