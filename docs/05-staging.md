# Test environment (staging)

A second, separate copy of the app on the **same server**, for trying changes
before they reach the real app. It has its own database, files and settings,
and talks only to the **Twilio WhatsApp Sandbox** — so it can never message a
real customer. It shows an orange **TEST** bar; the tab title starts with `[TEST]`.

There are two ways to reach it:

| | **A. Same domain (recommended — works today)** | B. Own subdomain |
| --- | --- | --- |
| Address | your usual domain — a switch decides which copy *your* browser sees | `staging.<your-domain>` |
| New DNS record | no | yes |
| New NetFree approval | **no** | yes (wait) |
| Files | `deploy/sites/staging.routes` | `deploy/sites/staging.caddy` |

## How option A works

- `https://<your-domain>/staging-on` — **your browser** now sees the TEST copy
  (a cookie, kept for 30 days).
- `https://<your-domain>/staging-off` — back to the real app (also a link in
  the orange bar).
- `https://<your-domain>/staging/…` — used only by the Twilio Sandbox
  (webhooks and media) to reach the TEST copy.

Every request without that cookie or prefix — your customers' webhooks, any
other browser — goes to production exactly as before. The two copies use
different login cookies, so switching never logs you out of the other one.

## The flow

1. A change is pushed to a branch (e.g. `claude/…`).
2. Deploy that branch to staging: `./deploy/staging.sh deploy <branch>`.
3. Open `/staging-on`, try it with your test phone.
4. Happy → merge the branch into `main`.
5. Update production as usual: `git pull && docker compose up -d --build`.

## Before anything: who owns ports 80/443?

> ⚠️ **Read [06-incident-two-web-servers.md](06-incident-two-web-servers.md)
> first.** On 2026-11-29 the setup took `app.swenlly.com` and `portal.swenlly.com` down: it ran
> `docker compose up -d` in production, which started the Docker Caddy and
> pushed out the system Caddy (`caddy.service`) that served them. Since 2026-11-30 the system Caddy serves every site on this server, and the Docker Caddy is disabled there.
> The setup script now refuses to run when a system web server is installed.
> Do the manual steps below only if the Docker Caddy is the **only** web server
> on the server.

## Quick setup (option A) — one script

On the server, as root:

```bash
cd ~
git clone https://github.com/tamar-il/whatsapp-web-client.git whatsapp-staging
cd whatsapp-staging
git checkout <branch-to-test>
./deploy/setup-staging.sh
```

It asks once, then: creates `.env.staging` from production's `.env` (own
database and secret, same login, Twilio Sandbox as sender), updates the
production web-server config (validated first, old files backed up and
restored on any error — the production app is not restarted), builds and
starts staging, and turns on `/staging-on`. At the end it prints the two URLs
to paste into the Twilio Sandbox settings.

> **Next time you update production** after this, run `git checkout -- .`
> before `git pull` in the production folder (the script changed a few tracked
> config files there; they come back identical once the branch is merged).

The manual steps below do the same thing by hand.

## One-time setup (option A) — by hand

### 1. Update production once — safely
The production web server (Caddy) needs the new config that can route to
staging. In the production folder:

```bash
cd ~/whatsapp-web-client
git pull
./deploy/check-caddy.sh          # validates the new config without touching the live site
docker compose up -d             # only if the check printed "Caddy config is valid."
```

`docker compose up -d` also creates the shared `wweb-edge` network. Open your
site and confirm it still works.

### 2. Second checkout for staging

```bash
cd ~
git clone https://github.com/tamar-il/whatsapp-web-client.git whatsapp-staging
cd whatsapp-staging
cp .env.staging.example .env.staging
```

Edit `.env.staging` — every `CHANGE_ME`:
- `PUBLIC_BASE_URL=https://<your-domain>/staging`  ← same domain + `/staging`
- a **different** `POSTGRES_PASSWORD` and `SESSION_SECRET` (`openssl rand -base64 32`)
- keep `SESSION_COOKIE_NAME=wweb_staging.sid` and `ENV_LABEL=TEST`
- Twilio: same account SID / token, sender = the sandbox number (next step)

Admin password hash:

```bash
./deploy/staging.sh hash
```

Paste it into `.env.staging` as `ADMIN_PASSWORD_HASH`.

### 3. Twilio WhatsApp Sandbox
Twilio Console → **Messaging → Try it out → Send a WhatsApp message**:
1. Note the sandbox number (usually `+1 415 523 8886`) and the join code.
2. From your phone send `join <code>` to that number on WhatsApp.
3. **Sandbox settings**:
   - When a message comes in: `https://<your-domain>/staging/webhooks/twilio/inbound`
   - Status callback: `https://<your-domain>/staging/webhooks/twilio/status`

Sandbox limits: it only reaches joined phones; a join expires after 3 days
without messages (send `join <code>` again).

### 4. Start staging

```bash
./deploy/staging.sh deploy <branch-to-test>
```

### 5. Turn on the routes
In the **production** folder:

```bash
cd ~/whatsapp-web-client
cp deploy/sites/staging.routes.example deploy/sites/staging.routes
./deploy/check-caddy.sh && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

`caddy reload` refuses an invalid config and keeps the current one running, so
this step cannot break the live site.

Open `https://<your-domain>/staging-on` → orange TEST bar → log in.

## Everyday commands (in `~/whatsapp-staging`)

```bash
./deploy/staging.sh deploy <branch>   # try another branch
./deploy/staging.sh logs              # watch the log
./deploy/staging.sh down              # stop staging (data kept)
```

If staging is stopped while your browser is switched to it, the page shows an
error — open `/staging-off`.

## Option B — own subdomain (later, once NetFree approves it)

1. DNS **A record** `staging.<your-domain>` → the server IP; submit it to NetFree.
2. In `.env.staging`: `PUBLIC_BASE_URL=https://staging.<your-domain>`, and
   point the Sandbox webhooks at `https://staging.<your-domain>/webhooks/twilio/...`.
3. In the production folder:
   ```bash
   cp deploy/sites/staging.caddy.example deploy/sites/staging.caddy   # set domain + email
   ./deploy/check-caddy.sh && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
   ```
4. You can then delete `deploy/sites/staging.routes` (and reload) to drop option A.

## Notes
- Staging uses about as much memory as production; a 4 GB server runs both.
- Database changes (migrations) run on staging first — if one fails,
  production is untouched.
- AI agent: use a separate OpenAI key with a low monthly limit for staging.
