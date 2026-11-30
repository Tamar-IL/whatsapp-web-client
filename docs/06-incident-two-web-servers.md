# Incident: app.swenlly.com and portal.swenlly.com lost HTTPS after the staging setup (2026-11-29)

## What happened

After `deploy/setup-staging.sh` ran on the server, the main swenlly sites
(`app.swenlly.com`, `portal.swenlly.com`) stopped working with
**`ERR_SSL_PROTOCOL_ERROR`**. `whatsapp.swenlly.com` kept working.

Note: the bare domain `swenlly.com` points at this server in DNS, but no web
server here is configured for it (on purpose: see the comment at the top of
`/etc/caddy/Caddyfile`), so it shows the same error. That is not part of this
incident.

## Why

The server runs **two** web servers that both want ports **80 and 443**:

| Web server | Installed as | Serves |
| --- | --- | --- |
| **System Caddy** | `caddy.service` (systemd), config `/etc/caddy/Caddyfile`, managed by the *swenlly* project's `deploy/bootstrap-server.sh` | `app.swenlly.com`, `portal.swenlly.com` → `127.0.0.1:3000` |
| **Docker Caddy** | the `caddy` service in this repo's `docker-compose.yml` | `whatsapp.swenlly.com` only |

Only one program can listen on a port. The staging setup script ran
`docker compose up -d` in the **production** folder. That command starts
**every** service in `docker-compose.yml`, including the Docker Caddy. The
Docker Caddy took ports 80/443, and the system Caddy failed. The Docker Caddy
has no certificate for the swenlly sites, so it dropped the TLS handshake. The
browser shows that as `ERR_SSL_PROTOCOL_ERROR`.

Two more weak points made it worse:
- `caddy.service` was **disabled**, so after a reboot it would not start either.
- Nothing checked *all* domains after the change, only the WhatsApp one.

How it was confirmed:

```bash
ss -tlnp | grep -E ':80 |:443 '                          # docker-proxy owned 80/443
systemctl list-units --type=service --all | grep caddy   # caddy.service failed
cat /etc/caddy/Caddyfile                                 # no whatsapp.swenlly.com there
```

## The fix (applied 2026-11-30): one web server for everything

The **system Caddy** is now the only web server on ports 80/443. It serves
all the sites:

| Domain | Goes to |
| --- | --- |
| `app.swenlly.com`, `portal.swenlly.com` | `127.0.0.1:3000` (as before) |
| `whatsapp.swenlly.com` | `127.0.0.1:3001` → the WhatsApp `app` container |

This block was added at the end of `/etc/caddy/Caddyfile` (the old file is
saved as `/etc/caddy/Caddyfile.before-whatsapp`):

```caddyfile
whatsapp.swenlly.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3001
}
```

Caddy sets `X-Forwarded-Proto`/`-Host` itself, so secure login cookies keep working.

In the production folder, `~/whatsapp-web-client/docker-compose.override.yml`
(server only, ignored by git):

```yaml
services:
  app:
    ports:
      - "127.0.0.1:3001:3000"   # reachable only from this server, for the system Caddy
  caddy:
    profiles: ["disabled"]     # the Docker Caddy never starts on this server
```

Docker Compose reads the override automatically, so the normal update command
(`git pull && docker compose up -d --build`) keeps this layout.
`caddy.service` is now **enabled** (`systemctl enable --now caddy`), so it starts
after a reboot.

## Rules so it does not happen again

1. **Only the system Caddy listens on 80/443 on this server.** Never delete
   `docker-compose.override.yml` in the production folder.
2. **`/etc/caddy/Caddyfile` is overwritten** when the swenlly project's
   `deploy/bootstrap-server.sh` runs. The `whatsapp.swenlly.com` block must also
   be in that project's `deploy/caddy/Caddyfile`, or it disappears again.
3. **Staging must go through the system Caddy too.** The `deploy/sites/*.routes`
   and `*.caddy` files are read only by the Docker Caddy, which no longer runs
   here. `deploy/setup-staging.sh` now refuses to run when a system web server is
   installed, and changes nothing.
4. **Before any change to Caddy, validate first:**
   ```bash
   caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile && systemctl reload caddy
   ```
   `systemctl reload` keeps the old config running if the new one is invalid.
5. **After any change, check every domain**, not only the one you changed:
   ```bash
   for d in app.swenlly.com portal.swenlly.com whatsapp.swenlly.com; do
     printf '%s  ' "$d"; curl -s -o /dev/null -w '%{http_code}\n' "https://$d" || echo FAILED
   done
   ```

## Rollback (back to the Docker Caddy for WhatsApp only)

This takes app/portal down again, so use it only in an emergency:

```bash
systemctl disable --now caddy
cp /etc/caddy/Caddyfile.before-whatsapp /etc/caddy/Caddyfile
cd ~/whatsapp-web-client && rm -f docker-compose.override.yml && docker compose up -d
```
