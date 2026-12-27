# Deploying games-backlog

This guide is for the machine that will host the app (a small Linux box, VM, or
Raspberry Pi). The app is a single Node process plus SQLite and a media folder.
RAWG is an optional outbound integration; there is no built-in TLS. The
intended public/private HTTPS path is Tailscale Serve/Funnel on the host.

A second, fully supported path runs the same app on **Cloudflare Workers**
(D1 database, R2 media) with no server to operate — see
[CF-DEPLOY.md](CF-DEPLOY.md). Everything below stays valid for the
self-hosted path.

**Docker is recommended.** The production deploy setup lives **outside this
repo** — in `games-backlog/` inside the private `midgar-docker` host-services
repo, a sibling of this checkout — so the app repo can stay public without
host-specific config or secrets. The repo contains only the app, its
`Dockerfile`, and the dev/local `compose.yaml`.

---

## Docker deployment (recommended)

One container runs one Node process. SQLite, media, and invite files live on a
named volume. The production compose file publishes **only
`127.0.0.1:3000:3000`**; do not change that to `3000:3000` for a public host.

### Prerequisites

- Docker Engine 24+ with the Compose plugin (`docker compose version`).
- The source tree and `openssl` for the session secret.
- Tailscale on the host if using Serve/Funnel (section 8).

### First run — production (separate deploy directory)

The deploy directory lives in the private midgar-docker host-services repo,
next to the app checkout:

```
midgar-docker/                     # private host-services repo (sibling dir)
  games-backlog/                   # this deployment
    docker-compose.yml             # runs the single image games-backlog:latest
    app.env                        # real config incl. secrets; committed (repo is private)
    deploy.sh                      # builds games-backlog:latest + rolls out
    systemd/games-backlog.service  # legacy manual/systemd alternative
```

First run:

```bash
cd midgar-docker/games-backlog
openssl rand -hex 32        # paste the output into SESSION_SECRET= in app.env
# Set PUBLIC_URL to the HTTPS origin users will open, if known.
./deploy.sh                 # build + roll out; waits for health
docker compose exec app cat /data/setup-invite.txt
```

The last command reads the protected setup file directly; the token is not in
the container log. See section 7 before opening the link.

`deploy.sh` expects the app repo as a sibling checkout (`../../games-backlog`
from the deploy directory); set `GB_REPO=/path/to/games-backlog` if it lives
elsewhere. It builds the single production tag `games-backlog:latest` from the
working tree and rolls it out; the built image carries `revision`/`version`
labels (visible via `./deploy.sh status`) recording what it was built from.
There are no kept per-deploy image tags — `rollback <git-ref>` rebuilds
`latest` from a committed tag or commit, so a dirty (uncommitted) deploy state
cannot be rolled back to; commit first if that exact state must be
rollback-able. The compose file never builds. Real config including secrets is
committed in `app.env` — deliberate,
because midgar-docker is a private credentials-holding repo; never make that
repo public without rotating `app.env` first.

| Thing | Dev (repo root `compose.yaml`) | Production (`midgar-docker/games-backlog/`) |
|---|---|---|
| Image | `games-backlog:dev` (built on the fly) | `games-backlog:latest` (single tag, built by `deploy.sh`) |
| Compose project | default (`games-backlog`) | `games-backlog-prod` |
| Data volume | `games-backlog-data` | `games-backlog-prod-data-v2` |
| Env | repo `.env` | `midgar-docker/games-backlog/app.env` (committed) |
| Host port | `3000:3000` (LAN/dev only; firewall it) | `127.0.0.1:3000:3000` |

If an old manual service listens on port 3000, stop it first:
`sudo systemctl disable --now games-backlog`.

### Everyday

```bash
cd midgar-docker/games-backlog
./deploy.sh                  # new version: build latest, roll out, wait healthy
./deploy.sh status           # service state + running image revision
docker compose logs -f app
./deploy.sh rollback <ref>   # rebuild latest from a git tag/commit and roll out
```

The image runs as a non-root user and has a
healthcheck on `/`. Migrations run automatically on first database access.

**Rollback warning:** an image from before session-version enforcement does not
honor logout/re-invite revocation. Rolling back can make an older, unexpired
cookie valid again. After a security-related revocation, rotate
`SESSION_SECRET` and re-invite everyone instead of relying on an old-image
rollback. See section 11.

### Dev/local repo compose (not the public production path)

```bash
cd games-backlog
cp .env.example .env
# set SESSION_SECRET= to the output of: openssl rand -hex 32
chmod 600 .env
docker compose up -d --build
docker compose exec app cat /data/setup-invite.txt
```

This dev compose publishes port 3000 on all host interfaces for LAN testing.
Use it only on a trusted/firewalled host. Production uses the separate deploy
directory and loopback-only port above.

---

## 1. Prerequisites (manual/systemd alternative)

Docker users can skip to section 3.

- **Node.js 22** (`node --version` must print `v22.x`).
- **pnpm** (v11+). The lockfile uses the pnpm 11+ `patchedDependencies` format.
- A Unix service user (examples use `games-backlog`) and `openssl`.
- Optional: Tailscale for private or public HTTPS exposure.

## 2. Put the code in place (manual/systemd alternative)

```bash
sudo useradd --system --home-dir /opt/games-backlog --shell /usr/sbin/nologin games-backlog
sudo mkdir -p /opt/games-backlog
sudo chown games-backlog:games-backlog /opt/games-backlog
```

Copy or clone the repository into `/opt/games-backlog`, then as the service user:

```bash
cd /opt/games-backlog
pnpm install --frozen-lockfile
```

## 3. Configure `.env`

```bash
cd /opt/games-backlog       # manual/systemd alternative only
cp .env.example .env
chmod 600 .env
openssl rand -hex 32        # paste into SESSION_SECRET=
```

`SESSION_SECRET` must contain at least **32 UTF-8 bytes**; the app refuses to
boot otherwise. Keep it stable across restarts. Rotating it invalidates every
session and requires re-invites. Never commit or publicly post `.env`.
(Production Docker instead keeps its config in
`midgar-docker/games-backlog/app.env`, committed to that private repo.)

| Variable | Required | Meaning |
|---|---|---|
| `SESSION_SECRET` | yes | Session signing key; use `openssl rand -hex 32` (32 bytes / 64 hex characters) |
| `SETUP_INVITE_TOKEN` | no | Fixed first-admin token, at least 32 random characters; remove after setup |
| `LEGACY_SESSION_GRACE_UNTIL` | no | Temporary ISO timestamp for the session-version rollout in section 11; empty in normal operation |
| `DATA_DIR` | no | Database, media, and invite-file directory (default `./data`; production Docker pins `/data`) |
| `PORT` | no | Listen port (default `3000`; production Docker pins `3000`) |
| `COOKIE_SECURE` | no | Default `true`. Set `false` only for trusted plain-http LAN testing; production HTTPS uses `true` |
| `PUBLIC_URL` | no | Public origin written into setup/admin-recovery/demo invite files (default `http://localhost:<port>`) |
| `RAWG_API_KEY` | no | Server-only key enabling RAWG search and cover/screenshot imports |
| `TRUST_PROXY` | no | Default `false`. `true` trusts forwarded-IP headers only from loopback; use only behind a sanitizing loopback proxy. Production compose pins `true` for Tailscale |

The app also refuses to boot for an invalid `COOKIE_SECURE`, short env setup
token, invalid legacy-grace timestamp, or setup-file/database initialization
failure. Do not bypass those errors with a publicly exposed unrecoverable boot.

## 4. Migrate the database (manual/systemd alternative)

```bash
pnpm db:migrate
```

This creates `data/app.db` (or `$DATA_DIR/app.db`). Docker and normal app boot
also apply pending migrations automatically on first DB access.

Do **not** run `pnpm db:seed` in production. It is demo-only, refuses a database
with users, and writes a bearer link to `DATA_DIR/demo-invite.txt`.

## 5. Build (manual/systemd alternative)

```bash
pnpm build
```

This produces `.output/server/index.mjs` and `.output/public/`. Building does
not need `SESSION_SECRET`; running the server does.

## 6. Run it (manual/systemd alternative)

### Option A — systemd

The unit template ships in the deploy directory, not the repo:

```bash
sudo cp ../midgar-docker/games-backlog/systemd/games-backlog.service /etc/systemd/system/games-backlog.service
sudo systemctl daemon-reload
sudo systemctl enable --now games-backlog
sudo systemctl status games-backlog
```

The unit assumes code at `/opt/games-backlog`, user `games-backlog`, and `.env`
at `/opt/games-backlog/.env`. If Node is not in systemd's default `PATH`, edit
`ExecStart` to use its absolute path, then daemon-reload and restart.

### Option B — manual quick test

```bash
cd /opt/games-backlog
pnpm start
```

`pnpm start` loads `.env` with `node --env-file-if-exists=.env`.

A manual Node process listens on all interfaces by default. Use the host
firewall or a loopback reverse proxy; do not expose it directly to an untrusted
network. Production Docker instead publishes only to `127.0.0.1`.

## 7. First boot and first admin

With an empty database and no `SETUP_INVITE_TOKEN`, boot generates a
48-character, 24-hour, single-use setup token and writes the full link to:

```
$DATA_DIR/setup-invite.txt       # production Docker: /data/setup-invite.txt
```

The file is mode `0600`; the token is deliberately **not printed to logs**.
Read it as the service user (the Docker command is in the first-run section).
The file is removed after a successful join.

- If `PUBLIC_URL` is unset, the link uses `http://localhost:<port>`. Open it on
  the server or replace only the origin with the group's HTTPS/LAN origin; the
  `/join/<token>` path is the credential.
- Setting `PUBLIC_URL=https://your-public-host` before boot writes the correct
  public origin directly.
- If the file is lost or the token expires before any user joins, restart the
  server. Boot rewrites an existing valid token's file or replaces an expired
  generated token. Public invite-page requests never run the disk-based setup
  bootstrap (on the Cloudflare d1 driver, their requests may only trigger
  lazy env-token validation and stale-row cleanup — never token generation,
  never file writes).
- To choose the token instead, set `SETUP_INVITE_TOKEN` to at least 32 random
  characters before first boot and open `/join/<token>`. This removes any stale
  generated setup file. Remove the env variable after the first admin joins.

Open the link and pick the first user's name. The first user becomes **admin**.
In **Settings → Invite links**, create single-use 7-day invites for other
members. For a member who loses a session, create a **reserved re-invite** for
that existing member instead; it signs them back into the same account and
revokes their older cookies. Plain invites reject duplicate names
case-insensitively and cannot take over an existing account.

Keep an unused reserved re-invite for the admin in a password manager or other
offline secret store. If no admin has a valid session or reserved link, the web
UI has no account-recovery path.

## 8. Exposure with Tailscale

Production Docker publishes only `127.0.0.1:3000`. Configure Tailscale Serve to
proxy HTTPS to that exact loopback target:

```bash
tailscale serve --bg https=443 http://127.0.0.1:3000
tailscale serve status
```

Verify the status shows port 443 forwarding to `http://127.0.0.1:3000` (not an
unused/old port). Production compose sets `TRUST_PROXY=true` for this loopback
proxy; do not enable that setting for direct untrusted clients.

- **Private tailnet only (recommended):** leave Funnel off. Only tailnet devices
  can reach the Serve endpoint.
- **Public HTTPS via Funnel:** after verifying the Serve target, run
  `tailscale funnel 443 on` and `tailscale funnel status`. Anyone can reach the
  join page, but data and media still require a valid session/invite.
- Use `tailscale funnel 443 off` to remove public exposure and
  `tailscale serve 443 off` to remove the Serve configuration.

The app sets `Secure` cookies by default, HSTS, CSP, frame/nosniff/referrer
headers, and a permissions policy. Media is outside the public static directory
and is served only after session authentication. The CSP still allows inline
scripts/styles; it is not a nonce-based strict CSP.

**LAN-only manual installation:** a manual Node process listens on all
interfaces, so `http://<lan-ip>:3000` can work on a trusted firewalled LAN.
Browsers normally reject `Secure` cookies over plain HTTP; set
`COOKIE_SECURE=false` only for that trusted testing case, then restore `true`
before any HTTPS/public exposure. The production Docker port is loopback-only
and is not a LAN-direct deployment.

## 9. Backups and restore

Everything the app owns lives under `DATA_DIR` (`/data` in production Docker):

- `app.db` plus SQLite WAL/SHM files while running
- `media/` containing RAWG-imported images stored as original bytes (no
  thumbnails; full images serve both roles)
- `setup-invite.txt` before first-admin setup, `admin-recovery-invite.txt` after
  an admin cookie-issuance failure, and `demo-invite.txt` after a local demo
  seed, all mode `0600`

Stop the app before a consistent backup. Remove unclaimed invite files first or
treat the backup as a bearer credential; never publish a backup containing
valid setup/demo/invite links.

Manual/systemd example:

```bash
sudo systemctl stop games-backlog
sudo tar czf ~/games-backlog-backup-$(date +%F).tar.gz -C /opt/games-backlog data
sudo systemctl start games-backlog
```

Production Docker example (run from `midgar-docker/games-backlog`, a private
checkout):

```bash
docker compose stop app
docker run --rm -v games-backlog-prod-data-v2:/data -v "$PWD":/backup alpine \
  tar czf /backup/games-backlog-data.tar.gz -C /data .
docker compose start app
chmod 600 games-backlog-data.tar.gz
```

Restore by stopping the app, replacing the data directory/volume contents, and
restarting. Back up the manual setup's `.env` separately and securely because
it contains `SESSION_SECRET` and possibly other credentials; production Docker
config (`app.env`) is carried by the private midgar-docker repo. A backup also contains session
version state; restoring an older DB can make previously revoked, unexpired
cookies valid again.

## 10. Updating

Docker users: back up first, sync/pull the repo, then run `./deploy.sh` in the
deploy directory. Manual/systemd:

```bash
cd /opt/games-backlog
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm build
sudo systemctl restart games-backlog
```

Normal updates keep users signed in when `SESSION_SECRET` is unchanged and the
cookie's session version still matches the user row. Sessions last 30 days;
logout and successful reserved re-invites increment that version and revoke
older cookies. The first rollout of session-version enforcement requires the
explicit procedure below.

## 11. Session-version rollout (required once for this release)

Older JWTs have no `sv` (session version) claim. The new app rejects them by
default. A short, explicit grace window prevents locking out the admin during
migration; it is **not** a permanent compatibility mode.

1. **Back up first.** Protect the data backup and `.env` as secrets. Confirm the
   current admin can sign in on the old version.
2. **Set a short expiry.** In the production `.env`, set
   `LEGACY_SESSION_GRACE_UNTIL` to an ISO timestamp a few hours ahead, for
   example `2026-04-01T18:00:00Z` (use the actual current date/time). Keep
   `SESSION_SECRET` unchanged and `COOKIE_SECURE=true`. An invalid timestamp
   refuses the boot.
3. **Deploy the new image.** The migration adds `users.session_version`
   defaulting to 0. During the window, a legacy cookie is accepted only while
   its user is still at version 0 and `Date.now()` is before the expiry. New
   cookies carry `sv` and are checked against the row on every request.
4. **Migrate the admin first.** In `/settings`, create a reserved re-invite for
   the admin's own existing account. Open it in a fresh browser/private window
   and verify the new session works. Successful re-invite increments the
   admin's version and immediately invalidates the old cookie.
5. **Re-invite every other member.** Each person opens their own reserved link
   once and verifies access. Do not use plain invites for existing names. A
   valid new admin session can still mint re-invites after the grace expiry.
6. **Remove the grace variable only after every member has verified a new
   cookie.** Redeploy/restart with `LEGACY_SESSION_GRACE_UNTIL` empty or removed.
   This does not invalidate new `sv` cookies. Delete stale setup/demo files and
   protect or remove backups containing unclaimed links.

**Lockout hazard:** if the admin has not verified a new cookie or saved an
unused reserved admin re-invite before the grace expires, the old admin cookie
stops working and no admin may remain who can mint re-invites. Do not let the
window expire before step 4 is verified. If lockout occurs, use the offline
reserved admin link or a secured manual DB/backup recovery; plain invite links
cannot recover an existing account.

**Rollback hazard:** rolling back to an image without session-version checks
also rolls back logout/re-invite revocation. Old unexpired cookies may work
again. For a security incident, rotate `SESSION_SECRET` and re-invite everyone
rather than treating rollback as revocation.

## Troubleshooting

- **`Refusing to start: SESSION_SECRET env required (>= 32 bytes)`** — `.env` is
  missing/unreadable or the secret is too short. Generate a new 32-byte value
  if this is first setup; changing an existing production secret logs everyone
  out.
- **Service exits immediately** — check the Node path, env file permissions,
  setup-file write errors, and invalid env values in the service log.
- **Lost the first-time setup link** — read `$DATA_DIR/setup-invite.txt` as the
  service user. If absent/expired and no user has joined, restart to rewrite or
  replace it. Do not grep logs for the token; it is not logged.
- **Admin join succeeded but its cookie could not be set** — use the new
  single-use recovery link in the error or read
  `$DATA_DIR/admin-recovery-invite.txt` as the service user. The consumed link
  cannot be retried; successful admin sign-in removes the recovery file.
- **Everyone got logged out** — check secret rotation, the 30-day expiry,
  session-version changes, and legacy-grace expiry. A valid admin creates
  reserved re-invites in `/settings`. If no admin session/reserved link remains,
  use the offline recovery path described in section 11.
- **A member lost their session** — admin creates a reserved re-invite for that
  member. Successful use revokes the member's older cookies.
- **RAWG images/search do not work** — verify `RAWG_API_KEY` and outbound HTTPS
  access to `api.rawg.io` and `media.rawg.io`. Manual game entry still works;
  import failure does not delete the newly created game.
- **All users share a rate-limit bucket** — verify the loopback proxy sanitizes
  forwarded-IP headers and `TRUST_PROXY=true`; leave it false for direct clients.
- **Check it is up** — `curl -I http://127.0.0.1:3000/join` should return 200.
