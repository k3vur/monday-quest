# Deploying games-backlog

This is the short version for a tired human. Follow it top to bottom on the machine
that will host the app (a small Linux box, VM, or Raspberry Pi on your tailnet).

The app is a single Node process plus one SQLite database and a media folder. No
external services and no reverse proxy to configure.

**Docker is the recommended way to run it** — see "Docker deployment" below.
Sections 1–6 (systemd/manual) are the non-container alternative, kept for
machines that prefer a bare-metal install. The production deploy setup lives
outside this repo (see "First run — production"); the repo itself ships only
the app, its `Dockerfile`, and the dev `compose.yaml`.

---

## Docker deployment (recommended)

One container: a single Node process, SQLite and media on a named volume. No
external services, no systemd. Everything about **env vars (section 3), first
boot (section 7), Tailscale (section 8) and backups (section 9)** applies
unchanged — only the run command differs.

### Prerequisites

- Docker Engine 24+ with the Compose plugin (`docker compose version`).
- The source tree (clone or copy), and `openssl` for the session secret.

### First run — quick start (repo compose)

Good enough for a single trusted host; this uses the dev compose that ships
with the repo:

```bash
cd games-backlog
cp .env.example .env
openssl rand -hex 32        # paste the output into SESSION_SECRET= in .env
docker compose up -d --build
docker compose logs app     # read the first-time setup invite link
```

`compose.yaml` reads `SESSION_SECRET` from the shell or from `.env` (the app
refuses to start without it, ≥16 chars) and passes through the optional vars
(`PUBLIC_URL`, `COOKIE_SECURE`, `SETUP_INVITE_TOKEN`, `RAWG_API_KEY`).

### First run — production (separate deploy directory)

The production deploy setup is intentionally **kept outside this repo** (so the
repo can be pushed anywhere without deploy configs or host-specific setup). It
is a small directory sitting next to the repo checkout:

```
games-backlog-deploy/     # sibling of the games-backlog repo, NOT in the repo
  compose.prod.yaml       # never builds; runs image games-backlog:${GB_VERSION}
  deploy.sh               # build version-tagged image from the repo + roll out
  env.example             # template for .env (SESSION_SECRET + optional vars)
  .env                    # created by deploy.sh from env.example (never commit)
  games-backlog.service   # legacy non-container systemd unit (alternative)
```

First run:

```bash
cd games-backlog-deploy
cp env.example .env
openssl rand -hex 32        # paste the output into SESSION_SECRET= in .env
./deploy.sh                 # build + roll out, waits until healthy
docker compose -f compose.prod.yaml --env-file .env logs app
                            # read the first-time setup invite link
```

`deploy.sh` expects the app repo at `../games-backlog` (sibling checkout); if
it lives elsewhere, set `GB_REPO=/path/to/games-backlog`. It builds a
**version-tagged** image (`games-backlog:<tag>`, tag = `git describe` or a UTC
timestamp), writes the tag into `.env` as `GB_VERSION`, and starts
`compose.prod.yaml` — which never builds, it only runs the pinned tag. That
keeps the repo (dev) and the deployment (prod) cleanly separated:

| Thing | Dev (repo root `compose.yaml`) | Production (`games-backlog-deploy/`) |
|---|---|---|
| Image | `games-backlog:dev` (built on the fly) | `games-backlog:<version>` (pinned) |
| Compose project | default (`games-backlog`) | `games-backlog-prod` |
| Data volume | `games-backlog-data` | `games-backlog-prod-data` |
| Env | repo `.env` | `games-backlog-deploy/.env` |

`.env` carries `SESSION_SECRET` (the app refuses to start without it, ≥16
chars) plus the optional vars (`PUBLIC_URL`, `COOKIE_SECURE`,
`SETUP_INVITE_TOKEN`, `RAWG_API_KEY`). `DATA_DIR` and `PORT` are pinned to
`/data` and `3000` by the compose file — do not override them.

If anything still listens on host port 3000 (e.g. the old systemd unit), stop
it first: `sudo systemctl disable --now games-backlog`.

### Everyday

```bash
cd games-backlog-deploy
./deploy.sh                  # new version: build, roll out, wait healthy
./deploy.sh status           # service state + kept image tags
docker compose -f compose.prod.yaml --env-file .env logs -f app
./deploy.sh rollback <tag>   # return to a previously deployed image
```

The script keeps the last 5 image tags for rollback (`KEEP=3 ./deploy.sh` to
change, `KEEP=0` to never prune). The image runs as a non-root user and has a
built-in healthcheck on `/` — `--wait` means a deploy only reports success
once the container is actually healthy. Migrations run automatically on first
database access, so there is no migrate step.

### Data, updates, exposure

- Everything the app owns lives in the `games-backlog-prod-data` named volume
  (`app.db` + `media/`). Back it up with:

  ```bash
  docker run --rm -v games-backlog-prod-data:/data -v "$PWD":/backup alpine \
    tar czf /backup/games-backlog-data.tar.gz -C /data .
  ```

- To update: sync/pull the repo, then `./deploy.sh` in the deploy directory.
  Users stay signed in as long as `SESSION_SECRET` in `.env` is unchanged.

- Exposure is exactly section 8: Tailscale Funnel/Serve on the host proxies to
  `http://localhost:3000`, which the published port already maps to.

---

## 1. Prerequisites

*(Non-container deployment only — Docker users can skip to section 3.)*

- **Node.js 22** (any install method works). Check with `node --version` — it must
  print `v22.x`.
- **pnpm** (v11+). `corepack enable` is the easiest way to get it; check with
  `pnpm --version`. (The lockfile records `patchedDependencies` as a bare hash,
  which pnpm 10 cannot install with `--frozen-lockfile`.)
- A Unix user for the service (the examples below use `games-backlog`), and
  `openssl` for generating the session secret.
- Optional: **Tailscale** on this machine, if you want to reach the app from
  outside your home network (see step 8).

## 2. Put the code in place

```bash
sudo useradd --system --home-dir /opt/games-backlog --shell /usr/sbin/nologin games-backlog
sudo mkdir -p /opt/games-backlog
sudo chown games-backlog:games-backlog /opt/games-backlog
```

Copy or clone the repository into `/opt/games-backlog`, then as the
`games-backlog` user (or with `sudo -u games-backlog`):

```bash
cd /opt/games-backlog
pnpm install --frozen-lockfile
```

## 3. Configure `.env`

```bash
cd /opt/games-backlog
cp .env.example .env
```

Generate a session secret and put it in `.env`:

```bash
openssl rand -hex 32
```

Edit `.env` and replace the `SESSION_SECRET` value with that output. It must be at
least 16 characters; the app **refuses to start** without it. Keep the same secret
across restarts. If you change it, everyone has to join again with a new invite
link.

All env vars:

| Variable | Required | Meaning |
|---|---|---|
| `SESSION_SECRET` | yes | Signing key for session cookies (use `openssl rand -hex 32`) |
| `SETUP_INVITE_TOKEN` | no | Fixed first-admin invite token; see step 7 |
| `DATA_DIR` | no | Where the database and media live (default `./data`) |
| `PORT` | no | Port to listen on (default `3000`) |
| `COOKIE_SECURE` | no | `true`/`false` (default `true`). Set `false` **only** for trusted home-network `http://` testing, so browsers accept the login cookie (see step 8) |
| `PUBLIC_URL` | no | Host used when printing the first-boot setup link (default `http://localhost:3000`) |

Make `.env` unreadable to other users:

```bash
chmod 600 .env
```

## 4. Migrate the database

```bash
pnpm db:migrate
```

This creates `data/app.db` (or `$DATA_DIR/app.db`). The app also runs pending
migrations on startup, but running this step explicitly is the safe habit.

Do **not** run `pnpm db:seed` in production — that is demo data for local
development only.

## 5. Build

```bash
pnpm build
```

This produces `.output/server/index.mjs` and `.output/public/`. Building does not
need `SESSION_SECRET`; only running the server does.

## 6. Run it

### Option A — systemd (non-container alternative)

`games-backlog.service` is a ready-made unit template. It ships with the
deploy directory next to the repo (not inside it); copy it from wherever your
deploy setup lives, e.g. `../games-backlog-deploy/games-backlog.service`:

```bash
sudo cp ../games-backlog-deploy/games-backlog.service /etc/systemd/system/games-backlog.service
sudo systemctl daemon-reload
sudo systemctl enable --now games-backlog
sudo systemctl status games-backlog
```

Notes:

- The unit assumes the code is at `/opt/games-backlog`, the user is
  `games-backlog`, and `.env` is at `/opt/games-backlog/.env`.
- `ExecStart=node .output/server/index.mjs` relies on systemd's default `PATH`.
  If `which node` is not in `/usr/bin` or `/usr/local/bin` (for example with
  nvm), edit the unit and use the absolute path: `ExecStart=/home/you/.local/share/pi-node/current/bin/node .output/server/index.mjs`,
  then `sudo systemctl daemon-reload && sudo systemctl restart games-backlog`.
- The unit sets `Environment=SESSION_SECRET=` and then `EnvironmentFile=...`.
  systemd applies `EnvironmentFile` after `Environment`, so the value in `.env`
  wins.
- The app listens on all interfaces on port 3000. That is fine on a home LAN or
  tailnet; see step 8 for exposure.

Watch the logs:

```bash
journalctl -u games-backlog -f
```

### Option B — manual (quick test)

```bash
cd /opt/games-backlog
pnpm start
```

`pnpm start` loads `.env` automatically (`node --env-file-if-exists=.env`). For a
non-default env file or port, export the values yourself before running:

```bash
SESSION_SECRET=... DATA_DIR=/srv/games-backlog/data PORT=3000 pnpm start
```

## 7. First boot and first admin

On the very first boot with an empty database, the server logs a one-time setup
invite link:

```text
[games-backlog] First-time setup invite link: http://localhost:3000/join/<token>
```

With systemd, read it with `journalctl -u games-backlog -n 100`. The link is
valid for 24 hours and works once.

- **The printed URL is `http://localhost:3000/...` by default.** Open it from the
  server itself, or replace the `http://localhost:3000` part with the address
  the group will use (for example `https://your-machine.your-tailnet.ts.net` or
  `http://<lan-ip>:3000`). The path `/join/<token>` is what matters.
- Prefer to choose the token yourself? Set `SETUP_INVITE_TOKEN=<something-long>`
  in `.env` **before the first boot**, then open `/join/<that-token>`. No link is
  generated in that case; the log just says the env token is ready. Remove the
  variable after the first admin has joined.
- Optional: set `PUBLIC_URL=https://your-public-host` in `.env` so the boot log
  prints the full public link instead of localhost.

Open the link, pick the first user's name. The first user is automatically the
**admin**. Then go to **Settings → Invite links** and create a single-use invite
link (7-day expiry) for every other member. Share those `/join/<token>` links in
your group chat.

## 8. Exposure with Tailscale

The server binds to all interfaces on port 3000 and does no TLS itself. Put it
behind Tailscale:

- **Public HTTPS via Funnel** (anyone with the URL can reach the join page; the
  app still requires a session/invite for everything else):

  ```bash
  tailscale funnel 443 on
  tailscale funnel status
  ```

  Funnel proxies `https://<machine>.<tailnet>.ts.net` to `http://localhost:3000`.
  No app changes needed. Media files live outside the public static dir and are
  only served to signed-in users.

- **Private, tailnet-only (recommended if Funnel is unwanted):**

  ```bash
  tailscale serve 443 on
  ```

  Same idea, but only devices on your tailnet can reach it. Swap
  `tailscale funnel 443 off` / `tailscale serve 443 off` to stop.

- **LAN-only, no Tailscale at all:** the Nitro server listens on all interfaces
  (`*:3000`), so `http://<lan-ip>:3000` is reachable directly from phones and
  laptops on the same home network (open TCP 3000 if a firewall blocks it).
  One caveat: session cookies are marked `secure` by default, so browsers will
  not store the login cookie over plain `http://` on a LAN IP — pages load, but
  signing in will not stick. For testing over plain `http://` on a trusted home
  network, set `COOKIE_SECURE=false` in `.env` and restart the server: the
  session cookie is then set without `Secure` and login works from LAN devices.
  Treat this as a testing escape hatch only — switch it back (`COOKIE_SECURE=true`
  or remove the variable) before exposing the app via Tailscale Funnel or any
  HTTPS proxy, since non-Secure cookies can be sniffed/overridden on the wire.

## 9. Backups and restore

Everything the app owns lives under `DATA_DIR` (default `./data` inside the app
directory):

- `data/app.db` (SQLite database; WAL files may appear next to it)
- `data/media/` (uploaded screenshots)

**Backup** = copy the `data/` directory somewhere safe while the app is idle (or
stop the service briefly):

```bash
sudo systemctl stop games-backlog
sudo tar czf ~/games-backlog-backup-$(date +%F).tar.gz -C /opt/games-backlog data
sudo systemctl start games-backlog
```

**Restore** = put the directory back and restart:

```bash
sudo systemctl stop games-backlog
sudo tar xzf ~/games-backlog-backup-YYYY-MM-DD.tar.gz -C /opt/games-backlog
sudo systemctl start games-backlog
```

Back up `.env` too (separately, since it holds `SESSION_SECRET`).

## 10. Updating

Docker users: `docker compose up -d --build` (see the Docker deployment section
above). The steps below are for the systemd/manual deployment.

```bash
cd /opt/games-backlog
# update the source (git pull / copy new files)
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm build
sudo systemctl restart games-backlog
```

Users stay signed in across updates as long as `SESSION_SECRET` is unchanged.

## Troubleshooting

- **`Refusing to start: SESSION_SECRET env required (>= 16 chars)`** — `.env` is
  missing, unreadable, or `SESSION_SECRET` is too short. Fix `.env`; for systemd
  make sure the unit's `EnvironmentFile=` path exists.
- **Service exits immediately under systemd** — check the Node path (see step 6).
- **Lost the first-time setup link** — for systemd:
  `journalctl -u games-backlog | grep "setup invite link"`. If it expired, delete
  the unused setup row or set `SETUP_INVITE_TOKEN` and restart before any user
  has joined.
- **Everyone got logged out** — `SESSION_SECRET` changed. Generate invites in
  `/settings` (or set `SETUP_INVITE_TOKEN`) and have each member join again.
- **Check it is up** — `curl -I http://localhost:3000/join` should return 200.
