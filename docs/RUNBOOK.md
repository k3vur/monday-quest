# Runbook — running games-backlog

Operational README: how to run the app, configure it, and what its API
surface is. For the product/domain spec see
[ARCHITECTURE.md](ARCHITECTURE.md); for security invariants and known limits see
[SECURITY.md](SECURITY.md); for the production deployment (Cloudflare
Workers, GitHub Actions) see [CF-DEPLOY.md](CF-DEPLOY.md). Production runs on
Workers; local development, tests, and e2e run the same code on the sqlite
driver directly on the host.

## 1. Requirements

- Node.js (version pinned by `.nvmrc`) + pnpm 12.31.0 (`packageManager` in
  package.json) for local dev, tests, and e2e
- Cloudflare access for production (D1 database, R2 bucket, Workers deploy via
  GitHub Actions — [CF-DEPLOY.md](CF-DEPLOY.md))
- Writable `DATA_DIR` (default `./data`) for SQLite, media, and invite files
  (sqlite driver only — local dev/tests/e2e)
- A `SESSION_SECRET` of at least 32 bytes, e.g. `openssl rand -hex 32`

## 2. Configuration

The sqlite driver (local dev, tests, e2e) reads `.env`; the d1 (Workers)
driver reads Cloudflare bindings (`DB`, `MEDIA` in `wrangler.jsonc`), Workers
secrets uploaded by CI from GitHub Actions secrets
([CF-DEPLOY.md](CF-DEPLOY.md)), and `.dev.vars` for local
`pnpm dev:workers`.

| Variable | Required | Default | Purpose |
|----------|----------|---------|---------|
| `SESSION_SECRET` | yes | — | Signs session JWTs; minimum 32 UTF-8 bytes. On d1: supplied as a GitHub Actions secret and deployed by CI ([CF-DEPLOY.md](CF-DEPLOY.md)) |
| `DB_DRIVER` | no | `sqlite` | `sqlite` (better-sqlite3 + `data/app.db`; local dev/tests/e2e) or `d1` (Cloudflare D1 binding `DB`; the workers build sets it via `build:workers`) |
| `DATA_DIR` | no | `./data` | Holds `app.db`, `media/`, and protected invite files (sqlite driver only) |
| `PORT` | no | `3000` | Listen port (sqlite driver) |
| `COOKIE_SECURE` | no | `true` | Set `false` only for plain-http LAN testing; production uses `true` (on d1 it is pinned `true` in the `COOKIE_SECURE` var) |
| `SETUP_INVITE_TOKEN` | no | — | Optional first-admin token, at least 32 random characters; remove after setup. On d1 it is a Workers secret and the **only** bootstrap path |
| `LEGACY_SESSION_GRACE_UNTIL` | no | — | Temporary ISO expiry for cookies without a session version during a session-version rollout; normally empty |
| `PUBLIC_URL` | no | `http://localhost:<port>` | Base URL written into setup/demo invite files |
| `RAWG_API_KEY` | no | — | Server-only RAWG key for search and image imports; manual game entry still works without it |
| `TRUST_PROXY` | no | `false` | `true` trusts forwarded-IP headers only from loopback peers (sqlite driver only — local testing behind a sanitizing loopback proxy; d1 uses `CF-Connecting-IP` instead) |

Keep `.env` at mode `0600`. The app refuses to boot with a missing/short session
secret, an invalid `COOKIE_SECURE`, a short env setup token, or an invalid
legacy-grace timestamp. Setup initialization errors also fail the boot rather
than leaving an app without a recovery path.

## 3. Running

Local dev (sqlite driver):

```bash
pnpm install
pnpm db:migrate        # or rely on auto-migration on first DB access
pnpm dev               # dev server with HMR on :3000
```

Local node server (sqlite driver; this is also what the e2e suite spawns):

```bash
pnpm build             # → .output/server/index.mjs
pnpm start             # node --env-file-if-exists=.env .output/server/index.mjs
```

Production is Cloudflare Workers (d1 driver; deploys run on push to `main`
via `.github/workflows/ci.yml` — see [CF-DEPLOY.md](CF-DEPLOY.md)):

```bash
pnpm build:workers     # DB_DRIVER=d1 NITRO_PRESET=cloudflare_module vite build
pnpm dev:workers       # local workers dev server on :8787 (needs .dev.vars)
pnpm deploy:workers    # manual ops deploy: build + BOS conversion + cf deploy --prebuilt
pnpm d1:migrate:local  # cf d1 migrations apply --local --persist-to .wrangler/state (tracked, re-runnable)
pnpm d1:migrate:remote # cf d1 migrations apply (tracked in d1_migrations, re-runnable)
```

Migrations: the sqlite driver auto-applies pending migrations on first DB
access; the d1 driver never does — CI applies them on every push to `main`
(`pnpm d1:migrate:remote`, tracked in `d1_migrations`, re-runnable; see
CF-DEPLOY.md). Migrations 0004–0006 matter for the port:
0004 adds `app_counters`, `rate_windows`, and `screenshots.content_type` /
`screenshots.bytes`; 0005 adds `rounds_singleton_idx` (one open/picking
round); 0006 adds `games_single_playing_idx` (one playing game).

**Updating production:** push to `main` — CI runs the checks, applies
migrations, and deploys. Rollback is `git revert` on `main` + push; D1 and R2
persist across deploys and migrations are one-way, so pair a code rollback
with the matching migration state. Normal updates keep users signed in when
`SESSION_SECRET` is unchanged and their session version still matches.
Logout and reserved re-invite use increment that version and revoke older
cookies for that member.

### First-boot and demo invite files

- With no users and no env setup token, boot writes a 48-character, 24-hour,
  single-use setup link to `$DATA_DIR/setup-invite.txt` (mode `0600`). The token
  is never logged. Setup-created rows are rejected once any user exists; boot
  removes stale unused setup rows and the first successful join removes the
  others atomically. Boot validates `COOKIE_SECURE` before creating setup state.
  The file is removed before cookie issuance, including when issuance fails.
  Restart before first setup to rewrite a lost file or replace an expired token.
  (Sqlite driver only — local dev.)
- If admin cookie issuance fails after join, a **new** single-use reserved link
  is returned to that join client and copied best-effort to
  `$DATA_DIR/admin-recovery-invite.txt` (mode `0600`, sqlite driver only). The
  consumed link cannot be retried. Successful admin sign-in removes the recovery
  file; boot does not delete it as stale setup state.
- Setting `SETUP_INVITE_TOKEN` uses that token instead and removes any stale
  generated setup file. Remove the env variable after the first admin joins.
- On the d1 driver there are no invite files and no generated token: bootstrap
  runs lazily per isolate from the first join/invite-lookup request and
  validates `SETUP_INVITE_TOKEN` (a Workers secret) only. Public invite GETs
  may trigger that env-token validation and stale-row cleanup — never token
  generation, never file writes.
- `pnpm db:seed` is local-demo-only and refuses a database with users. It writes
  `$DATA_DIR/demo-invite.txt` (mode `0600`) instead of logging the token. Delete
  that file after use and never run the seed against production data.
- Invite files and backups containing unclaimed links are bearer credentials.
  Protect them like `.env`; do not commit them or include them in public bug
  reports.

## 4. HTTP surface

### Pages (HTML, session required except join)

| Route | Purpose |
|-------|---------|
| `/` | Dashboard: current game, voting CTA / pick-pending panel, round state |
| `/backlog` | Backlog list with voting and nope toggles |
| `/games/new` | Add a game (RAWG search + manual form) |
| `/games/$id` | Game detail: pitches, trailer, screenshots, voting |
| `/games/$id/edit` | Edit game fields (title, pitch, trailer) |
| `/finished` | Played history and group stats |
| `/swipe` | Tinder-style deck over the backlog |
| `/settings` | Name, invites + re-invites (admin), logout |
| `/join`, `/join/$token` | Invite-link join flow (unauthenticated; reserved re-invites sign existing members back in) |

Anything not under `/join/*` redirects there when no valid session cookie
exists. Public invite lookups do not create or replace setup tokens; on the
sqlite driver setup bootstrap runs only in the server boot plugin, and on the
d1 driver their requests may only trigger lazy env-token validation and
stale-row cleanup (never token generation, never file writes).

### Media (authenticated, private)

`GET /media/$gameId/$file` requires a session and a matching screenshot row
(legacy `_t.webp` thumbnail URLs map back to the full-image row), then streams
the stored object from `DATA_DIR/media/` (sqlite) or the R2 `MEDIA` bucket
(d1) with a path-traversal guard and
`Cache-Control: private, max-age=86400`. The `Content-Type` comes from the
row's `content_type` (legacy rows default to `image/webp`). Files/objects are
never in a public static dir, so unauthenticated requests or orphaned objects
cannot leak them. The importer or an admin can delete an image; deletion
removes storage objects before rows so a storage failure remains retryable.

### Server functions (the internal API)

All data mutations/reads go through TanStack Start **server functions**
(`createServerFn`), not a public REST API. Every function validates input with
Zod and requires a session (or admin), except the explicit join/invite-lookup
endpoints. Defined in `src/server/<domain>/fns.ts`:

| Function | Domain | Method | Auth | Input → output |
|----------|--------|--------|------|----------------|
| `joinWithInvite` | auth | POST | — | `{ token, name }` → session cookie |
| `logout` | auth | POST | session | increments session version and clears cookie |
| `getMe` | auth | GET | session | `{ id, name, isAdmin, lovesLeft }` |
| `updateMyName` | auth | POST | session | `{ name }` |
| `createInviteToken` | auth | POST | admin | `{}` → `{ token }` |
| `createReInviteToken` | auth | POST | admin | `{ userId }` → reserved `{ token }` |
| `listMembers` | auth | GET | admin | member rows for re-invites |
| `listInviteTokens` | auth | GET | admin | token rows |
| `clearExpiredTokens` | auth | POST | admin | `{}` |
| `validateInviteToken` | auth | GET | — | generic token validity check |
| `getJoinStatus` | auth | GET | — | setup/bootstrap state |
| `listGames` | games | GET | session | `{ status? }` → `GameSummary[]` |
| `getGame` | games | GET | session | `{ id }` → full detail |
| `createGame` | games | POST | session | game form + optional numeric `rawgId` → `{ id }`; RAWG import is best-effort |
| `updateGame` | games | POST | session | `{ id, ...form }` |
| `deleteGame` | games | POST | admin | `{ id }` (also deletes pitches and media; storage objects removed first, rows + media-byte decrement in one batch) |
| `finishGame` | games | POST | admin | `{ gameId }` → `{}` (playing → finished; the vote stays open — no round close) |
| `addPitch` | games | POST | session | `{ gameId, text }` (one per member per game, not the creator) |
| `editPitch` | games | POST | session | `{ id, text }` (own pitch) |
| `deletePitch` | games | POST | session | `{ id }` (own pitch or admin) |
| `searchGamesExternal` | rawg | GET | session | `{ query }` → RAWG matches; needs `RAWG_API_KEY` |
| `deleteScreenshot` | media | POST | session | `{ id }` (importer or admin) |
| `listScreenshots` | media | GET | session | `{ gameId }` → screenshot rows |
| `getRound` | voting | GET | session | round state + ranked backlog |
| `setVote` | voting | POST | session | `{ gameId, level: ok \| love \| none }` → `{ lovesLeft }` (love limit 2 per round, guard-enforced) |
| `flagGame` / `unflagGame` | voting | POST | session | `{ gameId }` (max 2 active flags) |
| `getSwipeDeck` | voting | GET | session | unswiped backlog cards |
| `recordSwipe` | voting | POST | session | `{ gameId, liked }` (idempotent) |
| `resetMySwipes` | voting | POST | session | `{}` |
| `pickNow` | voting | POST | admin | forced round close into picking (rejected while a game is playing) |
| `confirmPick` | voting | POST | admin | `{ gameId }` → starts the game, consume/halve casts, new round; rejected while a game is playing |

There is no screenshot-upload RPC and no `screenshotUrls` input. Unknown legacy
fields are stripped by Zod and cannot trigger fetching.

TanStack Start serializes ordinary handler-thrown application errors back to the
client (normally with HTTP 200), so the browser still rejects the call and shows
the message; do not write probes that assume those errors use HTTP 400. Rate
limiting is different: `RateLimitError` is a thrown `Response`, preserving the
real HTTP 429 and `Retry-After` headers. Rate-limited UI uses
`clientErrorMessage` to read the encoded same-origin error header. A malformed
RPC envelope that fails before the handler can still produce a server error.

## 5. External API and import limits

- **RAWG API** — fixed server-side endpoints under
  `https://api.rawg.io/api/games`; search and detail JSON have an 8-second
  timeout and a 1 MiB response cap. The API key is never sent to the browser.
- **RAWG images** — when a game is created with `rawgId`, the server fetches the
  detail record itself and considers at most 6 unique `media.rawg.io` HTTPS
  images (cover first, then `short_screenshots`). Redirects are rejected
  (`redirect: "manual"` + 3xx check), each response has a 10-second timeout
  and 15 MiB streaming cap, and valid images (jpeg/png/webp, checked by magic
  signature) are stored **as original bytes** — no re-encode, no thumbnails.
  Browser-supplied image URLs are never accepted.
- Failed image fetches/decodes are skipped. Import failure does not roll back a
  newly created game; the server logs only the game and RAWG ids, not URLs,
  keys, paths, or the original error.
- Trailer embeds and their posters are client-side requests to the allowlisted
  YouTube hosts. There are no other outbound API integrations.

## 6. Quotas, rate limits, and HTTP hardening

Domain constants live only in `src/lib/config.ts`:

- Request bodies: 1 MiB maximum.
- Games: 1000 total; the cap check and insert are one guarded atomic INSERT.
- Media: 1 GiB app-level quota tracked as a transactional counter
  (`app_counters.media_bytes`; guarded reservation before each object save,
  decrement on delete — a crash drifts it HIGH, i.e. stricter), 30 screenshot
  rows per game absolute cap (guarded INSERT), and at most 6 images considered
  per RAWG import. Legacy rows with `bytes NULL` are not backfilled.
- Token buckets (capacity / refill): join 10 / 1 per minute per IP; invite
  lookup 60 / 1 per second per IP; invite creation 20 / 1 per 3 seconds per
  admin; RAWG search 30 / 1 per 2 seconds per user; game creation 6 / 1 per 10
  seconds per user. Limited requests return HTTP 429 with `Retry-After`.
  Member-facing (Tier 2) limits are in-memory per-process/per-isolate. On the
  d1 driver the public (Tier 1) join/invite-lookup limits are durable fixed
  windows in the `rate_windows` table keyed by `CF-Connecting-IP` — the window
  is one full bucket refill and a burst at a window boundary can pass up to
  2× the nominal capacity; the sqlite path keeps in-memory buckets.

Member-facing rate limiters are in-memory per-process (per-isolate on
Workers); there is no import queue. The media quota is the transactional
`app_counters.media_bytes` counter, not a filesystem scan or a hard
cross-process ceiling. Guarded DB writes protect row caps and lifecycle
transitions on both drivers.

Nitro route rules add CSP, HSTS, `X-Content-Type-Options: nosniff`,
`X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and a restrictive
Permissions-Policy. The CSP allowlists only the app, required RAWG/YouTube
images, and YouTube embeds; it still permits inline scripts/styles
(`unsafe-inline`) and is not a nonce-based strict CSP. Cross-origin RPC requests
are rejected by the framework. `TRUST_PROXY=true` enables forwarded-IP parsing
only for loopback peers (sqlite driver only); on d1, public rate limits key off
`CF-Connecting-IP`.

## 7. Data & storage layout

```
$DATA_DIR/                          # sqlite driver only (local dev/tests/e2e)
  app.db              # SQLite (WAL mode), drizzle migrations auto-applied
  app.db-wal/app.db-shm (while running)
  media/
    <gameId>/         # original RAWG images, <ulid>.<jpg|png|webp>; full
                      # images serve the thumbnail role too (no separate
                      # thumb files); legacy _t.webp URLs alias to the full row
  setup-invite.txt    # only before first-admin setup; mode 0600
  demo-invite.txt     # only after local demo seed; mode 0600
```

On the d1 driver state lives in Cloudflare: the database (D1 binding `DB`)
and media objects (R2 binding `MEDIA`, key `<gameId>/<filename>`) — durable
and managed by Cloudflare; see [CF-DEPLOY.md](CF-DEPLOY.md) for operations.

Local sqlite data: stop the dev server and copy the whole `DATA_DIR` to back
up; restore is the reverse. Remove unclaimed invite files before making a
backup public or sending it to anyone else; treat backup files as secrets
while they contain valid links.

## 8. Health & troubleshooting

- **Is it up?** `GET /` returns success (a redirect to `/join` when
  unauthenticated is still healthy).
- **Boot fails with `SESSION_SECRET env required`** (local node server) — set
  at least 32 bytes in `.env` and keep the file mode `0600`. On Workers the
  secret comes from GitHub Actions via CI ([CF-DEPLOY.md](CF-DEPLOY.md)).
- **Boot fails with `COOKIE_SECURE env must be 'true' or 'false'`** — correct the
  value and restart. Validation happens before setup initialization; use `true`
  for HTTPS and `false` only for trusted LAN HTTP testing.
- **Lost the setup link** (sqlite driver, local) — read
  `$DATA_DIR/setup-invite.txt`. If it is absent/expired and no user has joined,
  restart the server. Do not search logs for the token; it is deliberately not
  logged. On d1 there is no file: bootstrap uses the `SETUP_INVITE_TOKEN`
  Worker secret only.
- **Can't log in over LAN http** (local) — set `COOKIE_SECURE=false` on trusted
  networks only; restore `true` for HTTPS.
- **Everyone got logged out** — check whether `SESSION_SECRET` changed, the
  30-day JWT expired, the session version changed, or a legacy-grace window
  expired. An admin with a valid session creates reserved re-invites in
  `/settings`; each successful re-invite revokes that member's older cookies.
  If the admin is locked out too, use the operator break-glass in
  [TELEGRAM-RELOGIN.md](TELEGRAM-RELOGIN.md) (mint a reserved re-invite
  directly in D1).
- **Join succeeded but the session cookie could not be set** — the account is
  committed and the consumed link cannot be retried. For an admin, use the new
  recovery link shown in the error (sqlite local dev also copies it to
  `$DATA_DIR/admin-recovery-invite.txt`). For another member, ask an admin with
  a valid session for a new reserved re-invite. Check browser cookie/storage
  policy and HTTPS configuration before using the new link.
- **RAWG search shows "not configured"** — set `RAWG_API_KEY` (`.env` locally;
  GitHub Actions secret on Workers) and restart/redeploy. Manual game creation
  remains available.
- **429 responses** — wait for `Retry-After`. On d1, public limits key off
  `CF-Connecting-IP`; on the sqlite driver, `TRUST_PROXY` matters only behind a
  sanitizing loopback proxy — do not enable it for direct untrusted clients.
- **E2E port conflict** — Playwright uses fixed port 4173; stop anything
  listening there before `pnpm test:e2e`.
- **Voting reset rollout (ok/love model)** — the ok/love voting change
  (votes table, `games.heat`) ships against a **reset** database — no data
  was migrated. Do the steps in this order:
  1. Wipe remote D1 — drop all tables **including `d1_migrations`** (or
     recreate the database). Wipe **before** pushing, never after: wiping
     after the new worker deployed removes the tables it is serving.
  2. Ensure the `SETUP_INVITE_TOKEN` GitHub secret exists (re-add a fresh
     `openssl rand -hex 24` value if it was deleted after the first admin
     joined — CF-DEPLOY.md §3).
  3. Push `main`: CI re-applies every migration to the empty D1 and deploys
     the new worker. Between the wipe and the deploy landing, the old
     worker errors on every request — accepted, there is nothing to serve.
  4. Open `https://<worker-host>/join/<SETUP_INVITE_TOKEN value>`, join as
     first admin, then delete the secret and push again (CF-DEPLOY.md §3);
     invite the group from `/settings`.
- Logs: Workers — `pnpm exec cf observability tail --worker mondayquest`
  (observability is enabled in `wrangler.jsonc`); local node server —
  stdout/stderr. Setup, admin-recovery, and demo tokens must never appear there.
