# AGENTS.md

Self-hosted web app for a gaming group: persistent game backlog, one always-open
points vote for the next game, lifecycle-tied picks, swipe mode. Stack: TanStack
Start (React 19, file-based routes, server functions, Nitro), SQLite via
better-sqlite3 + Drizzle ORM, Zod, Tailwind CSS v4 (dark-only). Package manager
is **pnpm**.

**Read `docs/ARCHITECTURE.md` first** — it is the product spec and single source
of truth for the domain model, data model, and server functions. Do not violate
its fixed decisions (e.g. non-goals: no multi-group, no websockets, no light
theme).

**Read `docs/SECURITY.md` before changing auth, invites, media/imports, server
functions, HTTP handling, or deployment.** It records the nonnegotiable security
invariants, known limits, verification gate, and rollout/recovery hazards.

**Security priority (read before any security decision):** this app is
invite-only and members are assumed **benevolent**. The one thing that must
never break is the authentication gate: **every URL and server function outside
the explicit auth/join endpoints must require a valid session** — an
unauthenticated visitor must not be able to read or change anything. Defenses
against external non-member attackers (CSRF/cross-origin checks, proxy-trust
rules, public-endpoint rate limits, secrets hygiene) stay high priority.
Everything aimed at members (rate limits on authenticated endpoints,
member-input validation, CSP strictness, member-to-member abuse) is
lower-priority defense-in-depth. The no-manual-uploads and
no-arbitrary-URL-fetching rules are **feature decisions specified in
`docs/ARCHITECTURE.md` §6.2**, not security invariants — preserve them there.
When security effort is limited, spend it on the auth gate and the public
join/invite surface, not on hardening against members. Tier definitions live in
`docs/SECURITY.md` §1–2.

## Working rules

- **Commit appropriate units of work.** Each commit is one coherent change
  (feature, fix, or refactor) that stands on its own — never bundle unrelated
  changes, and don't commit work that fails the standard check
  (`pnpm typecheck && pnpm test`). When a shared file (e.g. `src/lib/config.ts`)
  carries constants for two different features, split it per change rather than
  committing it wholesale with one of them.
- **Never commit secrets.** `.env` is gitignored and stays untracked;
  `.env.example` must contain only empty or placeholder values — never a real
  generated key or token. Before committing, review `git diff --staged` for
  anything secret-shaped (keys, tokens, long hex/base64 blobs). Secrets that
  leak into history need rotation; the first-admin setup token is deliberately
  written to `DATA_DIR/setup-invite.txt` instead of server logs for this
  reason.

## Commands

```bash
pnpm install
pnpm dev            # dev server on :3000 (uses .env if present)
pnpm typecheck      # tsc --noEmit — always run before/with tests
pnpm test           # vitest unit tests (node env; tests/**, e2e excluded)
pnpm build          # vite build → .output/server/index.mjs
pnpm start          # runs the built server (node --env-file-if-exists=.env)
pnpm test:e2e       # Playwright smoke suite — REQUIRES pnpm build first
pnpm db:generate    # drizzle-kit generate migrations from schema → ./drizzle
pnpm db:migrate     # apply migrations to data/app.db
pnpm db:studio      # drizzle-kit studio (DB browser)
pnpm db:seed        # demo data ONLY; refuses to run if any user exists
```

Standard check: `pnpm typecheck && pnpm test`.

### E2E gotchas

- E2e tests spawn the **built** production server (`.output/server/index.mjs`)
  with a throwaway `DATA_DIR`, so `pnpm build` must run first.
- They use fixed port **4173** and fail fast if it is already in use (stop any
  dev/server on it).
- Global setup waits for the mode-`0600` first-time setup invite file
  (`$DATA_DIR/setup-invite.txt`) to authenticate and asserts that its token never
  appears in server logs. Tests run single-worker, no retries.
- Env: `SESSION_SECRET` required (≥ 32 bytes, e.g. `openssl rand -hex 32`);
  `COOKIE_SECURE=false` needed for plain-http LAN/dev logins; `DATA_DIR`
  (default `./data`) holds `app.db` and `media/`; optional `SETUP_INVITE_TOKEN`
  pre-sets the first-admin invite token; `TRUST_PROXY=true` enables
  X-Forwarded-For for rate limiting — only behind a sanitizing proxy.

## Code organization

```
src/
  routes/            # file-based routes (src/routeTree.gen.ts is GENERATED —
                     #   don't edit; regenerates via the TanStack router plugin)
  components/        # Feature-prefixed UI files
  server/
    auth/  games/  voting/  media/  rawg/  # each domain has the same shape:
      fns.ts         # createServerFn wrappers: middleware + zod validator, one
                      #   line delegating to service with getDb()
      schemas.ts     # zod input schemas
      service.ts     # DB-touching logic; takes (db, ...) as first args
      engine.ts      # (voting only) pure functions, no DB — unit-tested directly
    db/              # schema.ts (single source, matches ARCHITECTURE.md §4),
                      #   client.ts (getDb singleton, WAL, auto-migrates on first
                      #   access), migrate.ts, seed.ts
    rawg/           # RAWG search client + searchGamesExternal fn — no DB;
                     #   needs optional env RAWG_API_KEY (see README)
    rateLimit.ts     # in-memory token-bucket limiters (per-process); limits are
                     #   constants in src/lib/config.ts
    entry.ts         # Nitro request-body cap and loopback-only proxy trust
  lib/               # config.ts (domain constants: budgets, caps, quotas,
                      #   rate limits, TTLs), types.ts, ids.ts, rateLimit.ts
patches/             # pnpm patch for drizzle-orm@0.45.4
drizzle/             # generated SQL migrations
tests/               # mirrors src structure by domain
```

## Patterns & conventions

- **Server functions** (`src/server/*/fns.ts`): always
  `.middleware([withSession])` or `[withAdmin]` (from `src/server/auth/fns.ts`)
  plus `.validator(schemaValidator(<zodSchema>))`. Handlers are one-liners that
  call a service function passing `getDb()` and `context.user.id`.
- **Services are DB-first**: `xxxFor(db, userId, ...)` so unit tests can inject an
  in-memory DB via `tests/helpers/db.ts` (`createTestDb()` — in-memory
  better-sqlite3 + migrations, no file I/O). Media service tests use real temp
  dirs (`mkdtemp`) because images hit the filesystem via sharp.
- **Rate limiting** happens in `fns.ts` handlers (`enforceUserRateLimit` /
  `enforcePublicRateLimit` from `src/server/rateLimit.ts`) *before* the service
  call. `RateLimitError` extends `Response` so the transport keeps HTTP 429 and
  `Retry-After`; ordinary handler errors are otherwise serialized by TanStack
  Start (normally HTTP 200). Rate-limited UI reads the encoded error header via
  `clientErrorMessage` from `src/lib/errors.ts`. New public endpoints should
  pick or add a limiter constant in `src/lib/config.ts`.
- **Pure logic lives in non-React `.ts` modules** (`engine.ts`,
  `BacklogSorting.ts`, `NextPickState.ts`, `SwipeSession.ts`, …), colocated with
  the feature and unit-tested directly with plain object fixtures. Keep new
  logic out of `.tsx` files.
- **Components are named `FeatureThing.tsx`** (`GamesGameForm`, `VotingCastStepper`).
- **Imports**: server-side files import with explicit `.ts` extensions
  (`from "../db/client.ts"`) — tsconfig has `allowImportingTsExtensions` and
  `verbatimModuleSyntax` (use `import type` for types). Path aliases `#/*` and
  `@/*` both map to `./src/*`; `#/*` is the package.json `"imports"` entry.
  Note: **unit tests import via relative paths *without* the `.ts` extension**
  (`from "../../src/lib/config"`) — a different convention from server code.
- **Media pipeline**: server-side RAWG imports go through sharp → resized WebP
  (screenshots ≤1600px q80, thumbnails ≤480px q70, ULID filenames) written
  under `DATA_DIR/media/`, served through the `routes/media/$gameId/$file`
  route. Manual uploads, multipart screenshot RPCs, and browser-supplied
  screenshot URLs are removed; browser input contains only a numeric `rawgId`.
  Total-media and per-game-screenshot caps live in `src/lib/config.ts`. The
  total-media check is app-level and same-process, not an OS disk quota.
- **Zod schemas are shared** between server validation and client forms where
  practical.
- **Auth**: invite-token join → signed JWT session cookie (jose, 30-day TTL,
  `sv` session version), checked in `src/routes/__root.tsx` `beforeLoad`
  (everything except `/join/*` redirects to `/join`). First user becomes admin.
  Logout increments the user's session version; admins can mint reserved
  re-invite links (`reserved_for`) that sign an existing member back in and
  revoke that member's older cookies. Plain invites reject taken names.
  Generated setup tokens are 48 characters and written only to
  `DATA_DIR/setup-invite.txt` (mode `0600`), never logs. Setup rows stop working
  once any user exists; stale unused rows are deleted at boot and first join.
  Boot validates `COOKIE_SECURE` before setup initialization. If cookie issuance
  fails after join, do not retry the consumed link: members request a new
  reserved re-invite; admin joins automatically receive a fresh reserved
  recovery link and a best-effort mode-`0600`
  `DATA_DIR/admin-recovery-invite.txt` copy. Legacy cookies without `sv` are
  rejected unless the explicit, expiring `LEGACY_SESSION_GRACE_UNTIL` rollout
  window is set and the user is still at version 0.
  `src/server/auth/bootstrap.ts` is a Nitro plugin (wired in `vite.config.ts`).
- **Migrations**: edit `src/server/db/schema.ts`, then `pnpm db:generate`
  (never hand-write SQL in `drizzle/`). `getDb()` auto-runs migrations on first
  access, so tests and fresh boots just work.

## Gotchas

- **drizzle-orm is pinned at 0.45.4 with a pnpm patch**
  (`patches/drizzle-orm@0.45.4.patch` adds the missing `boolean` export for
  sqlite-core; referenced in `pnpm-workspace.yaml`). Upgrading drizzle-orm
  invalidates the patch — check whether it's still needed first.
- `nitro` is a **3.0 release candidate** (`3.0.261211-rc`); expect RC-level churn.
- **CSP and security headers are set in `vite.config.ts`** (Nitro routeRules),
  not in app code. `img-src` allowlists only `i.ytimg.com` and
  `media.rawg.io`; `frame-src` only `www.youtube-nocookie.com`. Adding any
  other external image/video host requires editing the CSP there.
- SQLite tables use `integer` columns with `{ mode: "boolean" }` /
  `{ mode: "timestamp_ms" }` — check `src/server/db/schema.ts` before writing
  queries.
- The **game lifecycle** is strict: `backlog → chosen → playing → finished`, one
  `playing` game at a time, enforced in an immediate transaction rather than
  only by the UI. Finishing writes the game/rating and auto-closes the voting
  round atomically (unless a `chosen` game from a forced "pick now" already
  exists). Casting/flagging only applies to `backlog` games. Voting round
  bootstrap is lazy — reading round state opens a round if none is open.
- **Media mutation ordering matters**: imports and game/screenshot deletion share
  `runMediaExclusive`; imports recheck game existence in their insert
  transaction. Delete files before DB rows so failures remain retryable, include
  pitches in game deletion, and require a matching screenshot row when serving.
- Domain constants (budget, caps, flag limits, TTLs) are defined **only** in
  `src/lib/config.ts` — never hardcode them elsewhere.
- `pnpm db:seed` refuses to run once any user exists; it's demo-only, never
  production. It writes the demo link to `DATA_DIR/demo-invite.txt` (mode
  `0600`) and never prints the token.
- E2e smoke spec is minimal by design (`tests/e2e/smoke.spec.ts`); behavior
  coverage belongs in unit tests under `tests/`.

## Deployment context

Production runs in Docker. This repo contains only the app plus the dev/local
compose (root `compose.yaml`, image `games-backlog:dev`); the production deploy
setup (`docker-compose.yml`, `app.env`, `deploy.sh`) lives **outside the repo**
in `../midgar-docker/games-backlog` (private host-services repo), so the app
repo can be pushed publicly without deploy configs or secrets. Deploy from the
repo with one command: `../midgar-docker/games-backlog/deploy.sh` (builds the
single `games-backlog:latest` image from this checkout, then rolls out with
`up -d --wait`; rollback: `../midgar-docker/games-backlog/deploy.sh rollback
<git-ref>` — it rebuilds latest from a committed tag or commit). If the repo
isn't at the sibling path, set `GB_REPO=<path>`.
Production: compose project `games-backlog-prod`, data volume
`games-backlog-prod-data-v2`, config incl. secrets committed in
`midgar-docker/games-backlog/app.env`. The previous `games-backlog-prod-data`
volume is retained outside the app for recovery; do not delete it. Production
publishes only `127.0.0.1:3000`, uses `COOKIE_SECURE=true`, and expects
Tailscale Funnel/Serve on the host to proxy to that loopback port. Full
instructions in `docs/DEPLOY.md`; operational notes in `docs/RUNBOOK.md`;
host-specific Funnel steps in `../midgar-docker/games-backlog/TAILSCALE-FUNNEL.md`.
