# Deploying games-backlog to Cloudflare Workers

The Workers path runs the same app on Cloudflare's free plan: the database is
D1 (SQLite at the edge, binding `DB`), media are R2 objects (binding `MEDIA`),
and there is no server to operate. It suits the group if you would rather not
run a box and funnel at all. The self-hosted Docker/Tailscale path remains
fully supported — see [DEPLOY.md](DEPLOY.md); both paths share the same code,
selected by `DB_DRIVER`.

This guide assumes a **fresh Cloudflare account**. Every wrangler command
below runs through `./scripts/wrangler.sh`, which wraps wrangler in a
Node 22 container — no Node, pnpm, or npx is needed on the host. On a
machine that does have the toolchain, the same steps work with plain
`pnpm exec wrangler <args>`.

---

## 1. Account and prerequisites

- Create a Cloudflare account (free plan is enough). R2 requires payment
  information on file even on the free tier — add a card before step 4.
- A custom domain is optional; the worker is reachable at
  `https://mondayquest.<your-subdomain>.workers.dev` without one.

## 2. Authenticate wrangler

Headless (recommended):

1. In the Cloudflare dashboard: My Profile → API Tokens → create a token
   from the **Edit Cloudflare Workers** template (covers Workers, D1, R2).
2. `export CLOUDFLARE_API_TOKEN=<token>` — `scripts/wrangler.sh` forwards it
   into the container automatically.

Alternative (interactive OAuth, no token):

```bash
./scripts/wrangler.sh login
```

The container publishes the OAuth callback port; open the printed URL in
your host browser.

## 3. Create the D1 database

```bash
./scripts/wrangler.sh d1 create mondayquest
```

Paste the printed `database_id` into the `d1_databases` block of
`wrangler.jsonc` in the repo root (it ships with a placeholder). Leave the
binding name `DB` unchanged.

## 4. Create the R2 bucket

```bash
./scripts/wrangler.sh r2 bucket create mondayquest-media
```

The bucket name must match the `r2_buckets` entry in `wrangler.jsonc`.

## 5. Apply migrations

```bash
./scripts/node.sh pnpm d1:migrate:remote
```

This runs every `drizzle/00*.sql` in order against the remote database.
Do this before the first deploy and after every upgrade that adds migrations.
On the d1 driver there are no auto-migrations at runtime.

## 6. Set secrets

```bash
openssl rand -hex 32 \
  | ./scripts/wrangler.sh secret put SESSION_SECRET

openssl rand -hex 24 \
  | ./scripts/wrangler.sh secret put SETUP_INVITE_TOKEN   # 48 hex chars
```

(`scripts/wrangler.sh` passes stdin through, so piping the value avoids the
interactive prompt.)

`SESSION_SECRET` signs session cookies; `SETUP_INVITE_TOKEN` is the
first-admin bootstrap link. On the d1 driver it is the **only** setup path
(there is no generated token or setup file). Never put secrets in
`wrangler.jsonc` vars; for local `wrangler dev` use a gitignored `.dev.vars`
(see `.dev.vars.example`).

## 7. Build and deploy

```bash
./scripts/node.sh pnpm deploy:workers
```

This builds with `DB_DRIVER=d1` + the `cloudflare_module` Nitro preset and
deploys from `.output/server` using the root `wrangler.jsonc`. The first
deploy prints the worker URL (`https://mondayquest.<subdomain>.workers.dev`).
For local testing before deploying: `pnpm dev:workers` (needs `.dev.vars`).

## 8. First admin

Open `https://<worker-url>/join/<SETUP_INVITE_TOKEN value>` and pick the
first user's name — that user becomes the admin.

**The token IS the bootstrap link and a bearer secret.** Anyone holding it
joins as the first admin while no user exists. Treat it like a password:
generate it randomly, do not paste it into chats or tickets, and remove the
`SETUP_INVITE_TOKEN` secret (`wrangler secret delete SETUP_INVITE_TOKEN` +
redeploy, or overwrite it with a random dead value) once the admin has
joined. After setup it can never create another user, but keep it out of
reach anyway — and delete it:

```bash
./scripts/wrangler.sh secret delete SETUP_INVITE_TOKEN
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
4. **Import:**

   ```bash
   ./scripts/wrangler.sh d1 execute mondayquest --remote --file=dump-inserts.sql -y
   ```

5. **Media.** R2 object keys are `<gameId>/<filename>` mirroring
   `DATA_DIR/media/`. Upload per file (or loop over the directory, or sync
   with an rclone R2 remote preserving keys):

   ```bash
   ./scripts/wrangler.sh r2 object put mondayquest-media/<gameId>/<file> \
     --file DATA_DIR/media/<gameId>/<file>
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
- **Logs:** `./scripts/wrangler.sh tail` streams worker logs. Setup tokens
  are never logged.
- **Rollback:** redeploy the previous build (`./scripts/node.sh pnpm
  deploy:workers` from the prior commit) — the code is stateless, and the D1
  database and R2 objects persist across deploys. Migrations are one-way;
  pair a code rollback with the matching migration state.
- **Secrets rotation:** changing `SESSION_SECRET` logs everyone out; admins
  re-invite members as described in [DEPLOY.md](DEPLOY.md) §11.
