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
pnpm db:seed        # demo data ONLY; refuses to run if any user exists
```

Standard check: `pnpm typecheck && pnpm test`.

### E2E gotchas

- E2e tests spawn the **built** production server (`.output/server/index.mjs`)
  with a throwaway `DATA_DIR`, so `pnpm build` must run first.
- They use fixed port **4173** and fail fast if it is already in use (stop any
  dev/server on it).
- Global setup waits for the first-time setup invite link printed in the server
  log (`[games-backlog] First-time setup invite link: …`) to authenticate.
  Tests run single-worker, no retries.
- Env: `SESSION_SECRET` required (≥16 chars, e.g. `openssl rand -hex 32`);
  `COOKIE_SECURE=false` needed for plain-http LAN/dev logins; `DATA_DIR`
  (default `./data`) holds `app.db` and `media/`.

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
  lib/               # config.ts (domain constants: budget 10, cap 5, halve
                      #   carryover, 2-flag block threshold), types.ts, ids.ts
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
  better-sqlite3 + migrations, no file I/O).
- **Pure logic lives in non-React `.ts` modules** (`engine.ts`,
  `BacklogSorting.ts`, `NextPickState.ts`, `SwipeSession.ts`, …), colocated with
  the feature and unit-tested directly with plain object fixtures. Keep new
  logic out of `.tsx` files.
- **Components are named `FeatureThing.tsx`** (`GamesGameForm`, `VotingCastStepper`).
- **Imports**: server-side files import with explicit `.ts` extensions
  (`from "../db/client.ts"`) — tsconfig has `allowImportingTsExtensions` and
  `verbatimModuleSyntax` (use `import type` for types). Path aliases `#/*` and
  `@/*` both map to `./src/*`; `#/*` is the package.json `"imports"` entry.
  Note: **unit tests import via relative paths**, not the alias.
- **Zod schemas are shared** between server validation and client forms where
  practical.
- **Auth**: invite-token join → signed JWT session cookie (jose), checked in
  `src/routes/__root.tsx` `beforeLoad` (everything except `/join/*` redirects to
  `/join`). First user becomes admin. `src/server/auth/bootstrap.ts` is a Nitro
  plugin (wired in `vite.config.ts`).
- **Migrations**: edit `src/server/db/schema.ts`, then `pnpm db:generate`
  (never hand-write SQL in `drizzle/`). `getDb()` auto-runs migrations on first
  access, so tests and fresh boots just work.

## Gotchas

- **drizzle-orm is pinned at 0.45.4 with a pnpm patch**
  (`patches/drizzle-orm@0.45.4.patch` adds the missing `boolean` export for
  sqlite-core; referenced in `pnpm-workspace.yaml`). Upgrading drizzle-orm
  invalidates the patch — check whether it's still needed first.
- `nitro` is a **3.0 release candidate** (`3.0.261211-rc`); expect RC-level churn.
- SQLite tables use `integer` columns with `{ mode: "boolean" }` /
  `{ mode: "timestamp_ms" }` — check `src/server/db/schema.ts` before writing
  queries.
- The **game lifecycle** is strict: `backlog → chosen → playing → finished`, one
  `playing` game at a time; finishing auto-closes the voting round (unless a
  `chosen` game from a forced "pick now" already exists). Casting/flagging only
  applies to `backlog` games. Voting round bootstrap is lazy — reading round
  state opens a round if none is open.
- Domain constants (budget, caps, flag limits, TTLs) are defined **only** in
  `src/lib/config.ts` — never hardcode them elsewhere.
- `pnpm db:seed` refuses to run once any user exists; it's demo-only, never
  production.
- E2e smoke spec is minimal by design (`tests/e2e/smoke.spec.ts`); behavior
  coverage belongs in unit tests under `tests/`.

## Deployment context

Production runs in Docker. This repo contains only the app plus the dev/local
compose (root `compose.yaml`, image `games-backlog:dev`); the production deploy
setup (`compose.prod.yaml`, `deploy.sh`, `env.example`) lives **outside the
repo** in a sibling directory, `../games-backlog-deploy`, so the repo can be
pushed publicly without deploy configs. Deploy from the repo with one command:
`../games-backlog-deploy/deploy.sh` (builds a version-tagged `games-backlog:<tag>`
image from this checkout, then rolls out with `up -d --wait`; rollback:
`../games-backlog-deploy/deploy.sh rollback <tag>`). If the repo isn't at the
sibling path, set `GB_REPO=<path>`. Production: compose project
`games-backlog-prod`, data volume `games-backlog-prod-data`, secrets in
`games-backlog-deploy/.env`. Host exposure is Tailscale Funnel/Serve →
`localhost:3000`. Full instructions in `docs/DEPLOY.md`.
