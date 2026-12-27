# Deploying games-backlog to Cloudflare Workers

The Workers path runs the same app on Cloudflare's free plan: the database is
D1 (SQLite at the edge, binding `DB`), media are R2 objects (binding `MEDIA`),
and there is no server to operate. It suits the group if you would rather not
run a box and funnel at all. The self-hosted Docker/Tailscale path remains
fully supported — see [DEPLOY.md](DEPLOY.md); both paths share the same code,
selected by `DB_DRIVER`.

This guide assumes a **fresh Cloudflare account**. Every cf command below runs
through `./scripts/cf.sh`, which wraps the `cf` CLI in a Node 22 container —
no Node, pnpm, or npx is needed on the host. On a machine that does have the
toolchain, the same steps work with plain `pnpm exec cf <args>`. The cf CLI
reads `cloudflare.config.ts`; Nitro still merges the root `wrangler.jsonc`
into the workers build, so both files must stay in sync (same worker name,
compatibility date, bindings, and vars). wrangler remains installed as a
devDependency because `wrangler dev` is the local workers runtime behind
`pnpm dev:workers` and bulk D1 imports fall back to it (the cf CLI has no
`d1 execute --file`).

---

## 1. Account and prerequisites

- Create a Cloudflare account (free plan is enough). R2 requires payment
  information on file even on the free tier — add a card before step 4.
- A custom domain is optional; the worker is reachable at
  `https://mondayquest.<your-subdomain>.workers.dev` without one.

## 2. Authenticate cf

Headless (recommended):

1. In the Cloudflare dashboard: My Profile → API Tokens → create a token
   from the **Edit Cloudflare Workers** template (covers Workers, D1, R2).
2. `export CLOUDFLARE_API_TOKEN=<token>` — `scripts/cf.sh` forwards it into
   the container automatically (optionally also
   `export CLOUDFLARE_ACCOUNT_ID=<account id>`).

Alternative (interactive OAuth, no token):

```bash
./scripts/cf.sh auth login          # or --no-browser for a headless shell
```

Open the printed authorization URL in your host browser (device flow by
default, so no callback port is needed). `./scripts/cf.sh whoami` checks the
current identity.

## 3. Create the D1 database

```bash
./scripts/cf.sh d1 create --name mondayquest
```

The command prints JSON containing the database `uuid`. Paste that uuid into
**both** the `DB` binding of `cloudflare.config.ts` and the `d1_databases`
block of `wrangler.jsonc` in the repo root (both ship with a placeholder).
Leave the binding name `DB` unchanged.

## 4. Create the R2 bucket

```bash
./scripts/cf.sh r2 buckets create --name mondayquest-media
```

The bucket name must match the `MEDIA` binding in `cloudflare.config.ts` (and
`r2_buckets` in `wrangler.jsonc`).

## 5. Apply migrations

```bash
./scripts/node.sh pnpm d1:migrate:remote
```

This runs every `drizzle/0*.sql` in order against the remote database via
`cf d1 query` (the database id is read from `cloudflare.config.ts`). Do this
before the first deploy and after every upgrade that adds migrations. On the
d1 driver there are no auto-migrations at runtime.

## 6. Set secrets

```bash
printf '%s' "$(openssl rand -hex 32)" \
  | ./scripts/cf.sh workers secrets update SESSION_SECRET --worker mondayquest

printf '%s' "$(openssl rand -hex 24)" \
  | ./scripts/cf.sh workers secrets update SETUP_INVITE_TOKEN --worker mondayquest   # 48 hex chars
```

(`scripts/cf.sh` passes stdin through; the value can also be passed inline
with `--text` and `--type secret_text`.)

`SESSION_SECRET` signs session cookies; `SETUP_INVITE_TOKEN` is the
first-admin bootstrap link. On the d1 driver it is the **only** setup path
(there is no generated token or setup file). Never put secrets in
`cloudflare.config.ts`/`wrangler.jsonc` vars; for local `pnpm dev:workers` use
a gitignored `.dev.vars` (see `.dev.vars.example`).

## 7. Build and deploy

```bash
./scripts/node.sh pnpm deploy:workers
```

This builds with `DB_DRIVER=d1` + the `cloudflare_module` Nitro preset,
converts the `.output` tree into cf's Build Output Specification at
`.cloudflare/output/v1` (scripts/bos-from-nitro.mjs), and deploys the
prebuilt bundle with `cf deploy --prebuilt`. The first deploy prints the
worker URL (`https://mondayquest.<subdomain>.workers.dev`). For local testing
before deploying: `pnpm dev:workers` (needs `.dev.vars`).

## 8. First admin

Open `https://<worker-url>/join/<SETUP_INVITE_TOKEN value>` and pick the
first user's name — that user becomes the admin.

**The token IS the bootstrap link and a bearer secret.** Anyone holding it
joins as the first admin while no user exists. Treat it like a password:
generate it randomly, do not paste it into chats or tickets, and remove the
`SETUP_INVITE_TOKEN` secret (`cf workers secrets delete SETUP_INVITE_TOKEN
--worker mondayquest --force` + redeploy, or overwrite it with a random dead
value) once the admin has joined. After setup it can never create another
user, but keep it out of reach anyway — and delete it:

```bash
./scripts/cf.sh workers secrets delete SETUP_INVITE_TOKEN --worker mondayquest --force
```

Then invite the rest of the group from `/settings` as usual.

## 9. Migrating data from the self-hosted instance

Do this while the old instance still runs, then cut over:

1. **Stop writes.** Announce a freeze; the old app is read-only for the
   migration window.
2. **Migrations first** (step 5), so the D1 tables exist before the dump is
   imported.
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
   `CLOUDFLARE_API_TOKEN` exported and `-e CLOUDFLARE_API_TOKEN=...` added
   to the docker flags):

   ```bash
   docker run --rm -i -v "$PWD":/app -v "$PWD/node_modules":/app/node_modules \
     -v /etc/ssl/certs:/etc/ssl/certs:ro -w /app node:22-slim \
     bash -lc 'corepack enable; corepack prepare pnpm@12.31.0 --activate; \
       pnpm exec wrangler d1 execute mondayquest --remote --file=dump-inserts.sql -y'
   ```
5. **Media.** R2 object keys are `<gameId>/<filename>` mirroring
   `DATA_DIR/media/`. Upload per file (or loop over the directory, or sync
   with an rclone R2 remote preserving keys):

   ```bash
   ./scripts/cf.sh r2 objects put "<gameId>/<file>" \
     --bucket-name mondayquest-media --file DATA_DIR/media/<gameId>/<file>
   ```
6. Legacy screenshot rows (pre-port) keep `content_type = 'image/webp'`
   (migration 0004's default) and their files were `.webp`, so they serve
   correctly; their `bytes` stay `NULL` and are not backfilled — legacy usage
   simply does not count against the media quota until rows are rewritten.
7. Verify: open the worker URL, sign in, check games/media/vote state, then
   retire or archive the old instance. D1 is durable — the data now lives in
   Cloudflare, not in the repo or the worker.

## 10. Operations

- **Rate limiting:** add a free Cloudflare edge rate-limiting rule on
  `/join*` in the dashboard. The app's own public join/invite limits are
  durable fixed windows in D1 (keyed by `CF-Connecting-IP`), but an edge rule
  in front of the unauthenticated join surface is cheap extra protection.
- **Logs:** `./scripts/cf.sh observability tail --worker mondayquest` streams
  worker logs. Observability is already enabled via the deployed worker
  config (see `cloudflare.config.ts`), so no extra setup is needed. Setup
  tokens are never logged.
- **Rollback:** redeploy the previous build (`./scripts/node.sh pnpm
  deploy:workers` from the prior commit) — the code is stateless, and the D1
  database and R2 objects persist across deploys. Migrations are one-way;
  pair a code rollback with the matching migration state.
- **Secrets rotation:** changing `SESSION_SECRET` logs everyone out; admins
  re-invite members as described in [DEPLOY.md](DEPLOY.md) §11.
