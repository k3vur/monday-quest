# Deploying MondayQuest to Cloudflare Workers

The Workers path runs the same app on Cloudflare's free plan: the database is
D1 (SQLite at the edge, binding `DB`), media are R2 objects (binding `MEDIA`),
and there is no server to operate. It suits the group if you would rather not
run a box and funnel at all. The self-hosted Docker/Tailscale path remains
fully supported — see [DEPLOY.md](DEPLOY.md); both paths share the same code,
selected by `DB_DRIVER`.

On the Workers path, **deploying is a push to `main`**: GitHub Actions
(`.github/workflows/ci.yml`) runs the checks and, on `main`, builds the worker,
ensures its resources exist, applies D1 migrations, and deploys the prebuilt
bundle. `wrangler.jsonc` is the single Workers config (D1 binding `DB`, R2
binding `MEDIA`, non-secret vars, observability). `wrangler` remains installed
only for the local dev runtime behind `pnpm dev:workers` and for bulk D1
imports (the cf CLI has no `d1 execute --file`).

This guide assumes a **fresh Cloudflare account**. Every cf command below runs
through `./scripts/cf.sh`, which wraps the `cf` CLI in a Node 22 container —
no Node, pnpm, or npx is needed on the host. On a machine that does have the
toolchain, the same steps work with plain `pnpm exec cf <args>`. Likewise
`./scripts/node.sh pnpm <script>` runs pnpm scripts in the same container.

## How deployment works

Pushing to `main` triggers a single workflow with two jobs:

1. **`check`** always runs (on pull requests too): `pnpm install
   --frozen-lockfile`, `pnpm typecheck`, and `pnpm test`.
2. **`deploy`** runs only for pushes to `main`, after `check`, and is queued
   rather than cancelled mid-deploy:
   - **Guard** — fails immediately with a pointer to this file if
     `CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_ACCOUNT_ID` is missing.
   - **Build** — `pnpm build:workers` (`DB_DRIVER=d1` + the `cloudflare_module`
     Nitro preset), then `node scripts/bos-from-nitro.mjs` converts the Nitro
     output to cf's Build Output Specification at `.cloudflare/output/v1`.
   - **Ensure R2 bucket** — lists buckets and creates `mondayquest-media` if it
     does not exist yet (idempotent; first run only).
   - **Migrations** — `cf d1 migrations apply <database uuid> --dir drizzle`
     (via `pnpm d1:migrate:remote`), tracked in the `d1_migrations` table:
     already-applied files are skipped, so every deploy is safe to re-run. On
     the fresh remote D1 the first deploy applies all `drizzle/0*.sql` files in
     order.
   - **Deploy** — `cf deploy --prebuilt --secrets-file "$RUNNER_TEMP/secrets.env"`
     uploads the prebuilt bundle and the runtime secrets (below). The Worker is
     created on the first deploy.

There are no PR preview deploys, tags, or manual dispatches: `main` is what is
running in production. To roll back, `git revert` on `main` and push (see
Operations).

### The deploy secrets file

Production runtime secrets are never stored in `wrangler.jsonc` or in the
workflow file. Each deploy builds a short-lived dotenv file at
`$RUNNER_TEMP/secrets.env` (mode `600`) from GitHub Actions secrets:

- `SESSION_SECRET` — required; the deploy fails if the GitHub secret is empty.
- `SETUP_INVITE_TOKEN` — included only while the GitHub secret exists (delete
  it after the first admin joins; see First admin).
- `RAWG_API_KEY` — included only when the GitHub secret is set.

`cf deploy --prebuilt --secrets-file` uploads those values as Worker secrets
with the new worker version, and a step that always runs (`if: always()`) removes
the file afterwards. Because the file is rebuilt on every deploy, **removing a
GitHub secret removes that secret from the Worker on the next deploy** — that
is how `SETUP_INVITE_TOKEN` and `RAWG_API_KEY` are dropped. The file is dotenv
format, where values expand `$VAR` from the process environment: generated
`openssl rand -hex` secrets are plain hex and safe, but never put a literal `$`
in a secret. Never commit these values anywhere in the repo.

## 1. One-time setup

This is the only part that needs credentials and dashboard clicks.

Prerequisites:

- A Cloudflare account (the free plan is enough). R2 requires payment
  information on file even on the free tier — add a card first.
- The repo on GitHub, `main` branch.

Steps:

1. **Create the API token.** In the Cloudflare dashboard: My Profile → API
   Tokens → Create Token → start from the **Edit Cloudflare Workers** template
   (it covers Workers Scripts/Routes/KV/Tail, R2 Storage Write, and Account
   Settings Read), then **add the missing permission: Account → D1 → Edit** —
   the template does not include D1, and the migrations step fails with a 403
   without it. Copy the token.
2. **Add GitHub Actions secrets.** In the GitHub repo: Settings → Secrets and
   variables → Actions → New repository secret:
   - `CLOUDFLARE_API_TOKEN` — the token from step 1.
   - `CLOUDFLARE_ACCOUNT_ID` — your account id (dashboard right sidebar).
   - `SESSION_SECRET` — generate with `openssl rand -hex 32`.
   - `SETUP_INVITE_TOKEN` — generate with `openssl rand -hex 24` (48 hex
     characters); temporary, deleted after the first admin joins.
   - `RAWG_API_KEY` — optional; see the RAWG section.
3. **Push to `main`.** Watch the Actions run: `check` → guard → build → ensure
   R2 bucket → apply the 7 D1 migrations → deploy.
4. Open `https://mondayquest.<subdomain>.workers.dev/join/<SETUP_INVITE_TOKEN
   value>`, pick the first admin name, then delete `SETUP_INVITE_TOKEN` from
   the GitHub secrets and push again (see First admin).

Pushes made **before** the secrets exist are safe: the `check` job still runs,
and the deploy job fails fast in its guard step with "GitHub Actions secrets
not configured — see docs/CF-DEPLOY.md". That is by design — add the secrets
and push again.

## 2. Resource state

The Cloudflare resources are deliberately minimal and mostly created by CI:

- **D1** — database `mondayquest` already exists; its id is committed in
  `wrangler.jsonc` (`d1_databases[].database_id`). That id is a Cloudflare
  resource id, not a credential. The database was created empty: the first CI
  deploy applies all `drizzle/0*.sql` migrations to it automatically.
- **R2** — bucket `mondayquest-media` is created by the CI deploy job on its
  first run (the ensure-bucket step is idempotent).
- **Worker** — `mondayquest` is created by `cf deploy --prebuilt` on the first
  deploy. Observability is enabled in `wrangler.jsonc` so log tailing works
  without extra setup.

No manual `d1 create`, bucket creation, migration run, or secret upload is
needed for a fresh account.

## 3. First admin

Open `https://mondayquest.<subdomain>.workers.dev/join/<SETUP_INVITE_TOKEN
value>` and pick the first user's name — that user becomes the admin.

**The token IS the bootstrap link and a bearer secret.** Anyone holding it
joins as the first admin while no user exists. Treat it like a password:
generate it randomly, do not paste it into chats or tickets, and never commit
it. On the d1 driver `SETUP_INVITE_TOKEN` is the **only** bootstrap path
(there is no generated token or setup file). After setup it can never create
another user, but keep it out of reach anyway:

1. Delete the `SETUP_INVITE_TOKEN` secret in the GitHub repo settings.
2. Push to `main` so the next deploy drops it from the Worker — an empty
   commit is fine:

   ```bash
   git commit --allow-empty -m "Drop setup invite token from Worker secrets"
   git push
   ```

Then invite the rest of the group from `/settings` as usual.

## 4. RAWG API key

`RAWG_API_KEY` is an **optional** GitHub Actions secret. Set it to a free key
from https://rawg.io/apidocs and push (or re-run the deploy) to upload it as a
Worker secret. Without it, RAWG game search and image import are disabled on
the Workers path — manual game entry still works. The key never goes to the
browser.

## 5. Local Workers development

Local workers dev works without Cloudflare credentials. The flow is unchanged:

```bash
cp .dev.vars.example .dev.vars      # fill in SESSION_SECRET (>= 64 hex chars)
./scripts/node.sh pnpm d1:migrate:local  # apply migrations to local D1 state (idempotent)
./scripts/node.sh pnpm dev:workers       # local wrangler dev on :8787
```

- `.dev.vars` is gitignored and read by the local `wrangler dev` runtime; see
  `.dev.vars.example` for the variables and local notes (`COOKIE_SECURE=false`
  locally). Production values never come from this file.
- `pnpm d1:migrate:local` runs `cf d1 migrations apply --local --persist-to
  .wrangler/state`, tracked in `d1_migrations`: fresh state applies all
  migrations, and a second run is a no-op.
- **Root-owned state:** the Docker wrappers run as root, so `.wrangler/state`
  (and `.cloudflare/state`) is created root-owned and the host user cannot
  remove it. Clean local D1 state with:

  ```bash
  docker run --rm -v "$PWD":/app -w /app node:22-slim rm -rf .wrangler/state
  ```

  then re-run `pnpm d1:migrate:local`.

## 6. Operations

- **Deploy** — push to `main`. For manual ops from a workstation,
  `./scripts/node.sh pnpm deploy:workers` builds, converts to the cf Build
  Output, and runs `cf deploy --prebuilt` with `CLOUDFLARE_API_TOKEN` exported
  (`./scripts/node.sh` forwards it into the container). The manual script does
  not pass a secrets file — use push-to-`main` when deploying secret changes.
- **Logs** — `./scripts/cf.sh observability tail --worker mondayquest` streams
  Worker logs. Observability is enabled via `wrangler.jsonc` (the BOS
  conversion fails if it is missing), so no extra setup is needed. Setup tokens
  are never logged.
- **Rollback** — `git revert` the offending commit on `main` and push; CI
  redeploys the previous code. D1 and R2 persist across deploys, and migrations
  are one-way: pair a code rollback with the matching migration state (a revert
  never undoes a schema change). An old-code rollback can also remove
  session-version enforcement — see `docs/SECURITY.md` §3.
- **Secret rotation** — `SESSION_SECRET`: update the GitHub Actions secret to a
  new `openssl rand -hex 32` value and push (an empty commit is fine). Everyone
  is logged out; admins re-invite members as described in [DEPLOY.md](DEPLOY.md)
  §11. Rotating `RAWG_API_KEY` only needs the GitHub secret updated and a push.
- **Rate limiting** — add a free Cloudflare edge rate-limiting rule on `/join*`
  in the dashboard. The app's own public join/invite limits are durable fixed
  windows in D1 (keyed by `CF-Connecting-IP`), but an edge rule in front of the
  unauthenticated join surface is cheap extra protection.
- **Custom domain** — optional; add a custom domain/route for the Worker in the
  Cloudflare dashboard. The worker is reachable at
  `https://mondayquest.<your-subdomain>.workers.dev` without one.

## 7. Troubleshooting

- **Deploy job fails: "GitHub Actions secrets not configured — see
  docs/CF-DEPLOY.md"** — the `CLOUDFLARE_API_TOKEN` /
  `CLOUDFLARE_ACCOUNT_ID` GitHub Actions secrets are missing (or
  `SESSION_SECRET` is missing in the "Write deploy secrets file" step). This
  fail-fast behavior is by design for pushes made before setup; add the
  secrets and push again.
- **Migrations step fails with 403 "The given account is not valid or is not
  authorized to access this service" (error code 7403)** — the API token lacks
  the **D1 Edit** permission. The Edit Cloudflare Workers template does not
  include D1; edit the token (or create a new one) with Account → D1 → Edit,
  update the `CLOUDFLARE_API_TOKEN` GitHub secret, and re-run the failed job
  from the Actions run page.
- **Already-migrated database** — if `cf d1 migrations list <uuid> --dir
  drizzle` lists migration files as unapplied while the schema already exists
  (for example because the old one-shot migration script executed the SQL
  directly without recording it in `d1_migrations`), bootstrap the tracking
  table: insert the applied filenames into `d1_migrations` via
  `cf d1 query <uuid> --sql=...`, then let the normal migrations apply run.
  The table shape is `id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL`. For the current 7
  files in `drizzle/` (the `<uuid>` placeholders are the `database_id` in
  `wrangler.jsonc`):

  ```bash
  ./scripts/cf.sh d1 query <uuid> --sql "
  CREATE TABLE IF NOT EXISTS d1_migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE,
    applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
  );
  INSERT OR IGNORE INTO d1_migrations (name) VALUES
    ('0000_superb_scalphunter.sql'),
    ('0001_modern_harrier.sql'),
    ('0002_handy_captain_marvel.sql'),
    ('0003_uneven_spacker_dave.sql'),
    ('0004_unknown_nova.sql'),
    ('0005_fresh_butterfly.sql'),
    ('0006_serious_nightmare.sql');"
  ./scripts/node.sh pnpm d1:migrate:remote   # applies only what is still unapplied
  ```

  (`cf d1 query` is remote-only; it has no `--local` equivalent.)
- **`workers.dev` URL not serving** — a brand-new Cloudflare account may not
  have a `workers.dev` subdomain registered yet. Register/pick one in the
  dashboard (Workers & Pages → Settings); the first deploy prints the worker
  URL `https://mondayquest.<subdomain>.workers.dev`.
- **`cf deploy` complains about an active traffic split** — in a
  non-interactive CI session cf cannot prompt; if it ever reports that it would
  replace an active traffic split, re-run with `--force` (add it to the deploy
  command). This is the documented cf behavior for CI sessions.

## Appendix: migrating data from the self-hosted instance

Do this while the old instance still runs, then cut over:

1. **Stop writes.** Announce a freeze; the old app is read-only for the
   migration window.
2. **Migrations first** so the D1 tables exist before the dump is imported:
   either let the first CI deploy apply them (push to `main` first), or run
   `./scripts/node.sh pnpm d1:migrate:remote` (tracked in `d1_migrations`,
   re-runnable).
3. **Dump and extract INSERTs** (on the host running the old instance):

   ```bash
   sqlite3 data/app.db .dump > dump.sql
   grep -E '^INSERT INTO' dump.sql \
     | grep -v 'INSERT INTO sqlite_sequence' \
     | grep -v 'INSERT INTO "__drizzle_migrations"' \
     > dump-inserts.sql
   ```

   Only `INSERT` statements are wanted — the dump's `CREATE TABLE`s and
   indexes are already created by the drizzle migrations and would conflict.
   Drop the `__drizzle_migrations` and `sqlite_sequence` rows for the same
   reason.
4. **Import.** This stays on wrangler: `cf d1 query` has no `--file` option,
   and Cloudflare recommends wrangler for bulk imports of large SQL files.
   Run it in the same Node container the other scripts use (with
   `CLOUDFLARE_API_TOKEN` exported and `-e CLOUDFLARE_API_TOKEN=...` added to
   the docker flags):

   ```bash
   docker run --rm -i -v "$PWD":/app -v "$PWD/node_modules":/app/node_modules \
     -v /etc/ssl/certs:/etc/ssl/certs:ro -w /app node:22-slim \
     bash -lc 'corepack enable; corepack prepare pnpm@12.31.0 --activate; \
       pnpm exec wrangler d1 execute mondayquest --remote --file=dump-inserts.sql -y'
   ```

5. **Media.** R2 object keys are `<gameId>/<filename>` mirroring
   `DATA_DIR/media/`. Upload per file or loop over the directory (adjust
   `data/media` if `DATA_DIR` differs):

   ```bash
   (cd data/media && find . -type f | sed 's|^\./||') | while IFS= read -r key; do
     ./scripts/cf.sh r2 objects put "$key" \
       --bucket-name mondayquest-media --file "data/media/$key"
   done
   ```

   (Or sync with an rclone R2 remote preserving keys.)
6. Legacy screenshot rows (pre-port) keep `content_type = 'image/webp'`
   (migration 0004's default) and their files were `.webp`, so they serve
   correctly; their `bytes` stay `NULL` and are not backfilled — legacy usage
   simply does not count against the media quota until rows are rewritten.
7. Verify: open the worker URL, sign in, check games/media/vote state, then
   retire or archive the old instance. D1 is durable — the data now lives in
   Cloudflare, not in the repo or the worker.
