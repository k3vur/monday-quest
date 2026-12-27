# Containerization notes

> **Status: implemented.** The authoritative files are `Dockerfile`, `.dockerignore`,
> the repo's dev/local `compose.yaml`, and `docs/DEPLOY.md`. Production deploy
> files live outside the repo in `games-backlog/` inside the private
> `midgar-docker` host-services repo. This note replaces the original historical
> plan; do not use older revisions for deployment commands or env requirements.

## Image

The multi-stage `Dockerfile` uses `node:22-slim` for build and runtime:

- The builder pins pnpm 12.31.0, installs with the lockfile and the drizzle patch,
  copies the source, and runs `pnpm build`.
- The runtime copies only `.output/` and the on-disk `drizzle/` migrations. It
  does not need the repo's `node_modules` or a production install.
- The app runs as the existing non-root `node` user. `/data` is owned by that
  user and holds `app.db`, WAL files, `media/`, and protected invite files.
- The healthcheck uses Node's global fetch because the slim image has no
  curl/wget. `getDb()` applies pending migrations on first access; there is no
  separate container migrate step. Never run `pnpm db:seed` in production.

## Compose paths

- **Dev/local:** root `compose.yaml` builds `games-backlog:dev` and publishes
  `3000:3000` on all host interfaces for trusted, firewalled LAN use only.
- **Production:** `../midgar-docker/games-backlog/docker-compose.yml` runs the
  single `games-backlog:latest` image (built by `deploy.sh`) and publishes only `127.0.0.1:3000:3000`. Tailscale
  Serve/Funnel on the host must target that exact loopback address. The
  production project is `games-backlog-prod`; its current volume is
  `games-backlog-prod-data-v2` (the previous `games-backlog-prod-data` volume is
  retained for recovery).

Production uses `COOKIE_SECURE=true` and `TRUST_PROXY=true` for the intended
sanitizing loopback Tailscale proxy. Do not copy those settings to a direct,
untrusted deployment. Keep all env files at mode `0600` and out of the build
context/repo.

## Runtime requirements

- `SESSION_SECRET` is required and must be at least 32 bytes; generate it with
  `openssl rand -hex 32`.
- Optional vars are documented in `.env.example` and `docs/DEPLOY.md §3`,
  including `RAWG_API_KEY`, `SETUP_INVITE_TOKEN`, `PUBLIC_URL`, and the temporary
  `LEGACY_SESSION_GRACE_UNTIL` rollout setting.
- First boot writes `/data/setup-invite.txt` with mode `0600`; the token is not
  logged. Read it with `docker compose … exec app cat /data/setup-invite.txt`.
- `drizzle-orm` stays pinned at 0.45.4 with `patches/` and
  `pnpm-workspace.yaml` in the build context. Nitro is a 3.0 RC; recheck the
  self-contained output and native modules when upgrading either.

## Verification

Run the normal gate before building/deploying:

```bash
pnpm typecheck && pnpm test
pnpm build && pnpm test:e2e
```

For a container change, also build the image, boot it with a throwaway volume
and a randomly generated secret, verify the setup file and healthcheck, restart
to confirm data persistence, and confirm the runtime user can write `/data`.
Do not put real secrets, invite links, or production data in command output,
logs, tests, or this repository. Full production and rollback instructions are
in `docs/DEPLOY.md`.
