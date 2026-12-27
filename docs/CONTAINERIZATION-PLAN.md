# Containerization plan (prod deploys, no systemd)

> **Status: implemented.** `Dockerfile`, `.dockerignore`, `compose.yaml`, and the
> DEPLOY.md Docker section are the source of truth now. Post-implementation
> corrections to this plan: pin **pnpm 12.31.0** (pnpm 10 rejects the lockfile's
> patchedDependencies format; pnpm 11 needlessly compiles better-sqlite3), no
> build toolchain is needed (better-sqlite3 13 ships arm64 prebuilds), `drizzle/`
> **is** read from disk at runtime and is copied into the runtime stage, and `/`
> returns 307 (healthcheck uses plain `r.ok` after redirect follow).
> Follow-up: the production deploy setup (`compose.prod.yaml`, `deploy.sh`,
> `env.example`, legacy systemd unit) was moved **out of the repo** to a sibling
> `games-backlog-deploy/` directory so the repo can be pushed publicly; see
> `docs/DEPLOY.md` ("First run — production") and AGENTS.md's deployment context.

Goal: build and run games-backlog as a single Docker container for production,
replacing the systemd deployment path. Single Node process + SQLite file +
media folder — no external services.

Key discovery (already verified on a local `pnpm build` output): the Nitro
build is **self-contained**. `.output/server/node_modules/` contains copies of
all runtime externals including the native modules (`better-sqlite3`,
`sharp`, `@img`, `detect-libc`, `semver`) as real directories, not symlinks.
Total `.output` size ~38MB. So the runtime stage does **not** need
`node_modules` from the repo or a prod install — only `.output` + Node 22.

## Files to create

### 1. `Dockerfile` (multi-stage)

**Builder stage** — `node:22-slim`:
- Enable pnpm via corepack. No `packageManager` field in package.json, so pin
  explicitly (lockfile is `lockfileVersion: 9.0`; use pnpm 10, e.g.
  `corepack prepare pnpm@10.30.0 --activate` or `npm i -g pnpm@10`).
- Copy install manifests **first** for layer caching:
  `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc`,
  `patches/` (the pnpm patch for drizzle-orm@0.45.4 is wired via
  `pnpm-workspace.yaml:patchedDependencies` — the build fails without it).
- `pnpm install --frozen-lockfile` (needs network; better-sqlite3 and sharp
  download prebuilds — on `node:22-slim` glibc x64/arm64 these are
  prebuilt, no toolchain needed; if a compile is ever required, add
  `python3 make g++` to the builder only).
  Use `--mount=type=cache,target=/root/.local/share/pnpm/store` for speed.
- Copy the rest of the source (`src/`, `public/` if present, `vite.config.ts`,
  `tsconfig.json`, `tsr.config.json`, `drizzle/`).
- `pnpm build` → `.output/`. Building does NOT need `SESSION_SECRET`.

**Runtime stage** — `node:22-slim` (same base ⇒ glibc matches the prebuilds):
- Create non-root user (e.g. `node` user already exists in the image; use it)
  and a `/data` dir owned by it.
- `COPY --from=build /app/.output .output`
- `ENV NODE_ENV=production DATA_DIR=/data PORT=3000`
- `VOLUME /data` (holds `app.db` + `media/`; SQLite WAL is fine on a normal
  docker volume, do not put it on NFS)
- `EXPOSE 3000`
- `HEALTHCHECK`: `wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1`
  (`/` 302-redirects to `/join` when signed out — that still counts as
  healthy; slim has no wget/curl by default, either install wget or use
  `node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok||r.status===302?0:1)).catch(()=>process.exit(1))"`).
- `ENTRYPOINT ["node", ".output/server/index.mjs"]` — run the file directly;
  do NOT use `pnpm start` (its `--env-file-if-exists=.env` flag is irrelevant
  in containers; env comes from `docker run -e` / compose).
- Startup does not need a migrate step: `getDb()` auto-runs pending
  migrations on first DB access. Never run `pnpm db:seed` in the image.

### 2. `.dockerignore`

Exclude: `node_modules`, `.output`, `data/`, `.env`, `.git`, `.crush`,
`.tanstack`, `.vscode`, `tests/`, `playwright.config.ts`, `vitest.config.ts`,
`docs/`, `deploy/`, `drizzle/*.sql` should NOT be excluded (migrations run
from `drizzle/` at runtime? — verify: if the bundled `.output` embeds the
migrations, `drizzle/` isn't needed at runtime; check
`src/server/db/migrate.ts` and the bundle first, and only copy `drizzle/`
into the runtime stage if the app reads it from disk).

### 3. `compose.yaml`

- Service `app`: `build: .`, `ports: "3000:3000"`,
  `volumes: ["games-backlog-data:/data"]` (named volume), `restart:
  unless-stopped`, `init: true` (proper PID 1 signal handling).
- Environment: `SESSION_SECRET` (required, ≥16 chars — fail fast if missing,
  the app already refuses to start), optional `PUBLIC_URL`,
  `COOKIE_SECURE`, `SETUP_INVITE_TOKEN`, `RAWG_API_KEY`. Support both
  `environment:` and an `env_file: .env` fallback so the existing `.env`
  workflow keeps working.
- No healthcheck duplication beyond the image one.

### 4. Docs

Add a "Docker deployment" section to `docs/DEPLOY.md` as the recommended
path (`docker compose up -d --build`, read the first-boot invite link via
`docker compose logs app`, keep the Tailscale Funnel/Serve step — it proxies
to `localhost:3000` exactly as before). Mark the systemd section as the
non-container alternative (do not delete it unless asked).

## Verification (must all pass)

1. `docker build -t games-backlog .` succeeds.
2. `docker run --rm -e SESSION_SECRET=0123456789abcdef -p 3000:3000 -v gb-data:/data games-backlog`
   starts, logs the first-time setup invite link, `curl -sI localhost:3000/`
   returns 302 to `/join`.
3. Restart the container: data persists (invite link does NOT regenerate —
   DB survived).
4. `docker compose up -d --build` works end-to-end with a `.env` file.
5. Confirm the runtime image contains no repo `node_modules`, runs as
  non-root, and `/data` is writable by the app user (first boot creates
   `app.db` there).
6. `pnpm typecheck && pnpm test` still pass (no source changes expected,
   but confirm nothing was broken).

## Constraints / gotchas

- drizzle-orm is pinned 0.45.4 **with a pnpm patch** — `patches/` and
  `pnpm-workspace.yaml` must be in the build context before install.
- `.npmrc` contains `ignore-workspace-root-check=true` — copy it too.
- nitro is a 3.0 RC — if `.output/server/node_modules` ever stops being
  self-contained in a future nitro bump, the Dockerfile runtime stage must
  gain a prod `pnpm install` (watch for it).
- `SESSION_SECRET` must stay stable across container restarts or every
  session/invite invalidates.
- Keep all env var names exactly as documented in DEPLOY.md §3.
- Do not add multi-group/websockets/light-theme anything (non-goals).
