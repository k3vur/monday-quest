# AGENTS.md

Invite-only web app for a gaming group, production on Cloudflare Workers:
persistent game backlog, one always-open
ok/love vote for the next game, lifecycle-tied picks, swipe mode. Stack: TanStack
Start (React 19, file-based routes, server functions, Nitro), Zod, Tailwind CSS
v4 (dark-only). Package manager is **pnpm**. The database layer is
**dual-driver**: env `DB_DRIVER` selects better-sqlite3 (local dev, tests,
e2e — `data/app.db`) or Cloudflare D1 (Workers, binding `DB`). Services see
one async Drizzle surface (`src/server/db/client.ts`); multi-instance
invariants are guarded single statements (`UPDATE/INSERT ... WHERE
<precondition> [RETURNING]`) or the atomic `runBatch` helper
(`src/server/db/batch.ts`) — no interactive transactions. Media go through the
`src/server/media/store.ts` seam (filesystem on sqlite, R2 binding `MEDIA` on
workers) as **original bytes** — no sharp, no re-encode, no thumbnails.

**Read `docs/ARCHITECTURE.md` first** — it is the product spec and single source
of truth for the domain model, data model, and server functions. Do not violate
its fixed decisions (e.g. non-goals: no multi-group, no websockets, no light
theme).

**Read `docs/SECURITY.md` before changing auth, invites, media/imports, server
functions, HTTP handling, or deployment.** It records the nonnegotiable security
invariants, known limits, verification gate, and rollout/recovery hazards.

**TanStack API reference lives in `.agents/skills/`** (`react-start`,
`react-router`, `router-query`, `server-components`, `migrate-from-nextjs`,
`migrate-from-react-router`): before reaching for a TanStack Start/Router API
(hooks, loaders, SSR/RSC integration), load the matching skill instead of
guessing at the API surface — these are versioned reference docs for the
pinned versions in this repo.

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
pnpm db:seed       # demo data ONLY; refuses to run if any user exists
pnpm build:workers # DB_DRIVER=d1 NITRO_PRESET=cloudflare_module vite build
pnpm dev:workers   # local workers dev server on :8787 (needs .dev.vars)
pnpm deploy:workers # manual ops deploy: build:workers + BOS conversion + cf deploy --prebuilt
pnpm d1:migrate:local  # cf d1 migrations apply --local --persist-to .wrangler/state (tracked, re-runnable)
pnpm d1:migrate:remote # cf d1 migrations apply (tracked in d1_migrations, re-runnable; CI runs it on main)
pnpm rawg:backfill-slugs # one-off ops: backfill games.rawg_slug from the RAWG API (local sqlite; also writes a .sql file for a manual D1 execute)
```

Standard check: `pnpm typecheck && pnpm test`.

**Host toolchain:** Node + pnpm run directly on the host — Node via nvm
(version pinned by `.nvmrc`), pnpm pinned at **12.31.0** (`packageManager`
in package.json, matching CI). **nvm is installed as a fish plugin**
(`~/.config/fish/functions/nvm.fish`), so non-fish shells have no node on
PATH and versions live under `~/.local/share/nvm/v<version>/bin` (no
`versions/node/` nesting). For non-fish shells, prepend the matching bin dir
to PATH first, e.g.
`export PATH="$HOME/.local/share/nvm/v26.15.1/bin:$PATH"`. Run every command
plainly — `pnpm typecheck && pnpm test`, and `pnpm exec cf <args>` for
Cloudflare ops
(export `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` for headless auth).
CI (`.github/workflows/ci.yml`) runs the same Node + pnpm on the runner. The former Docker
wrappers (`scripts/node.sh`, `scripts/cf.sh`) were removed in the host-tooling
migration — do not recreate them: running pnpm inside a root container over
the bind-mounted repo leaves root-owned files (`node_modules`, lockfiles,
`.wrangler/state`) that the host user cannot modify or delete.

Workers tooling is Cloudflare's `cf` CLI (a devDependency, run via
`pnpm exec cf`); `wrangler.jsonc` is the single workers config. wrangler remains
installed as a devDependency only for the local dev runtime behind
`dev:workers` (`wrangler dev`) and bulk D1 imports (cf d1 has no `--file`).
Deploys run in `.github/workflows/ci.yml` on push to `main` (check job, then
build + BOS conversion + bucket ensure + migrations + `cf deploy --prebuilt`),
with credentials and runtime secrets from GitHub Actions secrets.

### E2E gotchas

- E2e tests spawn the **built** production server (`.output/server/index.mjs`)
  with a throwaway `DATA_DIR`, so `pnpm build` must run first.
- They use fixed port **4173** and fail fast if it is already in use (stop any
  dev/server on it).
- Global setup waits for the mode-`0600` first-time setup invite file
  (`$DATA_DIR/setup-invite.txt`) to authenticate and asserts that its token never
  appears in server logs. Tests run single-worker, no retries.
- The e2e harness pins its own server env (`tests/e2e/global-setup.ts`:
generated `SESSION_SECRET`, `COOKIE_SECURE=false`, blanked
`SETUP_INVITE_TOKEN`/`RAWG_API_KEY`/`TRUST_PROXY`, throwaway `DATA_DIR`) —
no `.env` is needed for e2e. Those vars matter for dev/prod servers:
`SESSION_SECRET` required (≥ 32 bytes, e.g. `openssl rand -hex 32`);
`COOKIE_SECURE=false` needed for plain-http LAN/dev logins; `DATA_DIR`
(default `./data`) holds `app.db` and `media/`; optional `SETUP_INVITE_TOKEN`
pre-sets the first-admin invite token; `TRUST_PROXY=true` enables
X-Forwarded-For for rate limiting — only behind a sanitizing proxy.
- Run on the host: `pnpm build && pnpm test:e2e`. A first run on a machine
  needs the one-time `pnpm exec playwright install chromium` (browsers land in
  `~/.cache/ms-playwright`); if system libraries are missing,
  `pnpm exec playwright install-deps chromium` needs root (sudo).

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
                      #   client.ts (driver switch on DB_DRIVER),
                      #   client.sqlite.ts (better-sqlite3, WAL, auto-migrates
                      #   on first access), client.d1.ts (D1 binding via
                      #   globalThis.__env__), platform.ts (driver + Workers
                      #   bindings), batch.ts (runBatch), migrate.ts, seed.ts
    rawg/           # RAWG search client + searchGamesExternal fn — no DB;
                     #   needs env RAWG_API_KEY (required to add games; see README)
    rateLimit.ts     # public limits: per-process token buckets on sqlite,
                     #   durable fixed windows in rate_windows on d1; member
                     #   limits stay in-memory per-isolate; constants in
                     #   src/lib/config.ts
    entry.ts         # Nitro request-body cap and loopback-only proxy trust
  lib/               # config.ts (domain constants: vote limits, caps, quotas,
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
- **Services are DB-first and async**: `xxxFor(db, userId, ...)` so unit tests
  can inject a DB via `tests/helpers/db.ts` (`createTestDb()` — in-memory
  better-sqlite3 + migrations, no file I/O). All services `await` — the shared
  Drizzle surface is async on both drivers. Media service tests use real temp
  dirs (`mkdtemp`) because images hit the filesystem via the store seam.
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
- **Components are named `FeatureThing.tsx`** (`GamesGameForm`, `VotingVoteControls`).
- **Imports**: server-side files import with explicit `.ts` extensions
  (`from "../db/client.ts"`) — tsconfig has `allowImportingTsExtensions` and
  `verbatimModuleSyntax` (use `import type` for types). Path aliases `#/*` and
  `@/*` both map to `./src/*`; `#/*` is the package.json `"imports"` entry.
  Note: **unit tests import via relative paths *without* the `.ts` extension**
  (`from "../../src/lib/config"`) — a different convention from server code.
- **Media pipeline**: server-side RAWG imports fetch HTTPS `media.rawg.io`
  images (allowlist + `redirect: "manual"` with 3xx rejection, timeouts,
  streaming byte caps) and store them **as original bytes** through
  `src/server/media/store.ts` — `DATA_DIR/media/<gameId>/` on sqlite, R2
  (binding `MEDIA`, key `<gameId>/<filename>`) on workers. No sharp, no
  re-encode, no thumbnails: full images serve both roles and legacy `_t.webp`
  URLs alias to the full-image row. Content types are limited to
  jpeg/png/webp with magic-signature checks. Manual uploads, multipart
  screenshot RPCs, and browser-supplied screenshot URLs are removed; games are
  created only from a RAWG match (createGame input: title + optional pitch +
  required numeric `rawgId`, unique per game; `rawgSlug` links to the public
  RAWG page via `rawgGameUrl` in `src/lib/rawg.ts`). Caps live in `src/lib/config.ts`:
  the total-media quota is the transactional `app_counters.media_bytes`
  counter (guarded reservation before save, decrement on delete), not a
  filesystem check.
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
  `src/server/auth/bootstrap.ts` is a Nitro plugin (wired in
  `vite.config.ts`) that runs setup bootstrap at boot on sqlite; on d1
  bootstrap runs lazily per isolate from the first join/invite-lookup request
  (`ensureSetupReady`) and `SETUP_INVITE_TOKEN` is the only bootstrap path.
- **Migrations**: edit `src/server/db/schema.ts`, then `pnpm db:generate`
  (never hand-write SQL in `drizzle/`). On sqlite, `getDb()` auto-runs
  migrations on first access, so tests and fresh boots just work; on d1
  migrations run via `pnpm d1:migrate:remote` (cf), never auto-applied.

## Gotchas

- **drizzle-orm is pinned at 0.45.4 with a pnpm patch**
  (`patches/drizzle-orm@0.45.4.patch` adds the missing `boolean` export for
  sqlite-core; referenced in `pnpm-workspace.yaml`). Upgrading drizzle-orm
  invalidates the patch — check whether it's still needed first.
- `nitro` is pinned to the stable date-versioned 3.0 line (`3.0.26122300`);
  TypeScript is 7.x (tsgo). Runtime Node is **26** in CI and local dev
  (pinned by `.nvmrc`). `@types/node` stays on 22 as a safe subset;
  better-sqlite3 v13 is N-API-based and loads on Node 26.
- **CSP and security headers are set in `vite.config.ts`** (Nitro routeRules),
  not in app code. `img-src` allowlists only `i.ytimg.com` and
  `media.rawg.io`; `frame-src` only `www.youtube-nocookie.com`. Adding any
  other external image/video host requires editing the CSP there.
- **`router.invalidate()` alone does not refetch loader queries** that use
  `staleTime: "static"` — the re-run loader returns the cached Query data, so
  `useSuspenseQuery` subscribers never see the mutation. After a mutation,
  invalidate the affected query keys with `queryClient.invalidateQueries(...)`
  (pattern in `src/lib/mutations.ts` and `GamesPitchSection.tsx`); keep
  `router.invalidate()` only as a safety net for non-Query pages.
- SQLite tables use `integer` columns with `{ mode: "boolean" }` /
  `{ mode: "timestamp_ms" }` — check `src/server/db/schema.ts` before writing
  queries.
- The **game lifecycle** is strict: `backlog → chosen → playing → finished`,
  one `playing` game at a time, enforced by guarded single writes backed by
  partial unique indexes (`games_single_playing_idx`, `rounds_singleton_idx`),
  not only by the UI. Finishing commits the guarded game finish + rating
  batch, **then** calls the idempotent `closeOpenRound` (a crash between them
  leaves a finished game with the round still open — recoverable;
  `ARCHITECTURE.md` §3.5). Voting/flagging only applies to `backlog` games.
  Voting round bootstrap is lazy — reading round state opens a round if none
  is open.
- **Never reintroduce `db.transaction` in services** — D1 has no interactive
  transactions; use guarded single statements or `runBatch` (atomic native D1
  batch / one immediate better-sqlite3 transaction). **Never add raw `sql`
  fragments as `runBatch` items** — they execute eagerly on sqlite and lack
  the `.stmt` form D1's batch expects (`src/server/db/batch.ts` documents
  this).
- Domain constants (vote limits, caps, flag limits, TTLs) are defined **only** in
  `src/lib/config.ts` — never hardcode them elsewhere.
- `pnpm db:seed` refuses to run once any user exists; it's demo-only, never
  production, and writes its single invite batch via `runBatch`. It writes
  the demo link to `DATA_DIR/demo-invite.txt` (mode `0600`) — sqlite-only; on
  d1 there are no invite files and no demo path. Never print the token.
- **Media mutation ordering matters**: imports and game/screenshot deletion
  remove storage objects **before** DB rows so failures remain retryable, and
  rows plus the media-byte decrement go in one `runBatch`. Import inserts are
  guarded (`INSERT ... WHERE EXISTS game AND count < cap`); there is no
  `runMediaExclusive` queue anymore. Include pitches in game deletion and
  require a matching screenshot row (legacy `_t.webp` aliases map to the full
  row) when serving.
- E2e smoke spec is minimal by design (`tests/e2e/smoke.spec.ts`); behavior
  coverage belongs in unit tests under `tests/`. E2e remains node-based
  (sqlite driver, built server, fixed port 4173) — the workers build is not
  exercised by the suite.

## Deployment context

**Production runs on Cloudflare Workers.** Local development, tests, and e2e
run the same code on the sqlite driver (`DB_DRIVER` default `sqlite`) with
`DATA_DIR` (default `./data`) holding `app.db` and `media/`; `pnpm dev` and
`pnpm build && pnpm start` run the Nitro node server on the host. The old
self-hosted Docker/Tailscale production path was removed — do not recreate
it.

**Cloudflare Workers:** deployed by GitHub Actions (`.github/workflows/ci.yml`)
on every push to `main`: the `check` job runs typecheck + tests, then the
`deploy` job builds the prebuilt worker (`pnpm build:workers`), converts it to
the cf Build Output (`scripts/bos-from-nitro.mjs`), ensures the R2 bucket,
applies D1 migrations (`pnpm d1:migrate:remote`, tracked in `d1_migrations`),
and runs `cf deploy --prebuilt` with runtime secrets from a `--secrets-file`
built from GitHub Actions secrets. `wrangler.jsonc` is the single workers
config (D1 binding `DB`, R2 binding `MEDIA`); `pnpm deploy:workers` remains for
manual ops deploys. The sqlite-vs-d1 switch is env `DB_DRIVER` (the workers
build defines it); setup bootstrap on d1 needs `SETUP_INVITE_TOKEN` (a Worker
secret uploaded by CI). Operator procedure in `docs/CF-DEPLOY.md`.
Deploy-token gotcha: the Cloudflare **Edit Cloudflare Workers** API-token
template does **not** include D1 — add the Account → D1 → Edit permission or
the CI migrations step fails with 403 (code 7403); troubleshooting lives in
`docs/CF-DEPLOY.md`.

Operational notes in `docs/RUNBOOK.md`; the proposed Telegram re-login design
and the operator D1 break-glass live in `docs/TELEGRAM-RELOGIN.md`.
