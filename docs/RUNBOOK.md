# Runbook — running games-backlog

Operational README: how to run the app, configure it, and what its API
surface is. For the product/domain spec see
[ARCHITECTURE.md](ARCHITECTURE.md); for security invariants and known limits see
[SECURITY.md](SECURITY.md); for a guided production deployment (systemd,
Tailscale, backups, and the session-version rollout) see
[DEPLOY.md](DEPLOY.md).

## 1. Requirements

- Node.js 22+, pnpm
- Writable `DATA_DIR` (default `./data`) for SQLite, media, and invite files
- A `SESSION_SECRET` of at least 32 bytes, e.g. `openssl rand -hex 32`

## 2. Configuration (`.env`)

| Variable | Required | Default | Purpose |
|----------|----------|---------|---------|
| `SESSION_SECRET` | yes | — | Signs session JWTs; minimum 32 UTF-8 bytes |
| `DATA_DIR` | no | `./data` | Holds `app.db`, `media/`, and protected invite files |
| `PORT` | no | `3000` | Listen port |
| `COOKIE_SECURE` | no | `true` | Set `false` only for plain-http LAN testing; production uses `true` |
| `SETUP_INVITE_TOKEN` | no | — | Optional first-admin token, at least 32 random characters; remove after setup |
| `LEGACY_SESSION_GRACE_UNTIL` | no | — | Temporary ISO expiry for cookies without a session version during the rollout in DEPLOY.md; normally empty |
| `PUBLIC_URL` | no | `http://localhost:<port>` | Base URL written into setup/demo invite files |
| `RAWG_API_KEY` | no | — | Server-only RAWG key for search and image imports; manual game entry still works without it |
| `TRUST_PROXY` | no | `false` | `true` trusts forwarded-IP headers only from loopback; enable only behind a sanitizing loopback proxy such as the intended Tailscale setup |

Keep `.env` at mode `0600`. The app refuses to boot with a missing/short session
secret, an invalid `COOKIE_SECURE`, a short env setup token, or an invalid
legacy-grace timestamp. Setup initialization errors also fail the boot rather
than leaving an app without a recovery path.

## 3. Running

```bash
pnpm install
pnpm db:migrate        # or rely on auto-migration on first DB access
pnpm dev               # dev server with HMR on :3000
```

Production:

```bash
pnpm build             # → .output/server/index.mjs
pnpm start             # node --env-file-if-exists=.env .output/server/index.mjs
```

Recommended production rollout: `../midgar-docker/games-backlog/deploy.sh` from
the repo checkout. The production compose file publishes only `127.0.0.1:3000`;
Tailscale Funnel/Serve on the host proxies to that port. A manual/systemd Node
process listens on all interfaces by default, so use the host firewall or a
loopback reverse proxy rather than exposing it directly.

**Updating:** back up `DATA_DIR`, replace the source, install/build, and restart.
Migrations run automatically on first DB access. Normal updates keep users
signed in when `SESSION_SECRET` is unchanged and their session version still
matches. Logout and reserved re-invite use increment that version and revoke
older cookies for that member.

### First-boot and demo invite files

- With no users and no env setup token, boot writes a 48-character, 24-hour,
  single-use setup link to `$DATA_DIR/setup-invite.txt` (mode `0600`). The token
  is never logged. Setup-created rows are rejected once any user exists; boot
  removes stale unused setup rows and the first successful join removes the
  others atomically. Boot validates `COOKIE_SECURE` before creating setup state.
  The file is removed before cookie issuance, including when issuance fails.
  Restart before first setup to rewrite a lost file or replace an expired token.
- If admin cookie issuance fails after join, a **new** single-use reserved link
  is returned to that join client and copied best-effort to
  `$DATA_DIR/admin-recovery-invite.txt` (mode `0600`). The consumed link cannot
  be retried. Successful admin sign-in removes the recovery file; boot does not
  delete it as stale setup state.
- Setting `SETUP_INVITE_TOKEN` uses that token instead and removes any stale
  generated setup file. Remove the env variable after the first admin joins.
- `pnpm db:seed` is local-demo-only and refuses a database with users. It writes
  `$DATA_DIR/demo-invite.txt` (mode `0600`) instead of logging the token. Delete
  that file after use and never run the seed in production.
- Invite files and backups containing unclaimed links are bearer credentials.
  Protect them like `.env`; do not commit them or include them in public bug
  reports.

## 4. HTTP surface

### Pages (HTML, session required except join)

| Route | Purpose |
|-------|---------|
| `/` | Dashboard: current game, next-pick panel, round state |
| `/backlog` | Backlog list with casting and nope toggles |
| `/games/new` | Add a game (RAWG search + manual form) |
| `/games/$id` | Game detail: pitches, trailer, screenshots, voting, ratings |
| `/games/$id/edit` | Edit game fields (title, platform, pitch, trailer, players) |
| `/finished` | Played history and group stats |
| `/swipe` | Tinder-style deck over the backlog |
| `/settings` | Name, invites + re-invites (admin), logout |
| `/join`, `/join/$token` | Invite-link join flow (unauthenticated; reserved re-invites sign existing members back in) |

Anything not under `/join/*` redirects there when no valid session cookie
exists. Public invite lookups do not create or replace setup tokens; setup
bootstrap runs only in the server boot plugin.

### Media (authenticated, private)

`GET /media/$gameId/$file` requires a session and a matching screenshot row,
then streams WebP images from `DATA_DIR/media/` with a path-traversal guard and
`Cache-Control: private, max-age=86400`. Files are never in a public static
dir, so unauthenticated requests or orphaned files cannot leak them. The
importer or an admin can delete an image; deletion removes files before rows so
a filesystem failure remains retryable.

### Server functions (the internal API)

All data mutations/reads go through TanStack Start **server functions**
(`createServerFn`), not a public REST API. Every function validates input with
Zod and requires a session (or admin), except the explicit join/invite-lookup
endpoints. Defined in `src/server/<domain>/fns.ts`:

| Function | Domain | Method | Auth | Input → output |
|----------|--------|--------|------|----------------|
| `joinWithInvite` | auth | POST | — | `{ token, name }` → session cookie |
| `logout` | auth | POST | session | increments session version and clears cookie |
| `getMe` | auth | GET | session | `{ id, name, isAdmin, unspentPoints }` |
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
| `deleteGame` | games | POST | admin | `{ id }` (also deletes pitches and media; serialized with imports, files first) |
| `startPlaying` | games | POST | session | `{ gameId }` (chosen → playing; atomically rejects a second playing game) |
| `finishGame` | games | POST | session | `{ gameId, stars? }` (playing → finished; rating and round close are atomic) |
| `rateGame` | games | POST | session | `{ gameId, stars }` (finished games) |
| `addPitch` | games | POST | session | `{ gameId, text }` (one per member per game, not the creator) |
| `editPitch` | games | POST | session | `{ id, text }` (own pitch) |
| `deletePitch` | games | POST | session | `{ id }` (own pitch or admin) |
| `searchGamesExternal` | rawg | GET | session | `{ query }` → RAWG matches; needs `RAWG_API_KEY` |
| `deleteScreenshot` | media | POST | session | `{ id }` (importer or admin) |
| `listScreenshots` | media | GET | session | `{ gameId }` → screenshot rows |
| `getRound` | voting | GET | session | round state + ranked backlog |
| `castPoints` | voting | POST | session | `{ gameId, points }` → `{ unspentPoints }` |
| `uncastPoint` | voting | POST | session | `{ gameId }` (−1 stepper) |
| `revokePoints` | voting | POST | session | `{ castId }` |
| `flagGame` / `unflagGame` | voting | POST | session | `{ gameId }` (max 2 active flags) |
| `getSwipeDeck` | voting | GET | session | unswiped backlog cards |
| `recordSwipe` | voting | POST | session | `{ gameId, liked }` (idempotent) |
| `resetMySwipes` | voting | POST | session | `{}` |
| `pickNow` | voting | POST | admin | forced round close into picking |
| `confirmPick` | voting | POST | admin | `{ gameId }` → chosen, consume/halve casts, new round |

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
  images (cover first, then `short_screenshots`). Redirects are rejected, DNS
  results are checked against private/special-use addresses, each response has
  a 10-second timeout and 15 MiB streaming cap, and Sharp re-encodes valid
  images to WebP. Browser-supplied image URLs are never accepted.
- Failed image fetches/decodes are skipped. Import failure does not roll back a
  newly created game; the server logs only the game and RAWG ids, not URLs,
  keys, paths, or the original error.
- Trailer embeds and their posters are client-side requests to the allowlisted
  YouTube hosts. There are no other outbound API integrations.

## 6. Quotas, rate limits, and HTTP hardening

Domain constants live only in `src/lib/config.ts`:

- Request bodies: 1 MiB maximum.
- Games: 1000 total; cap check and insert use an immediate SQLite transaction.
- Media: 1 GiB app-level usage check, 30 screenshot rows per game absolute cap,
  and at most 6 images considered per RAWG import. Full images and thumbnails
  count toward usage.
- Token buckets (capacity / refill): join 10 / 1 per minute per IP; invite
  lookup 60 / 1 per second per IP; invite creation 20 / 1 per 3 seconds per
  admin; RAWG search 30 / 1 per 2 seconds per user; game creation 6 / 1 per 10
  seconds per user. Limited requests return HTTP 429 with `Retry-After`.

Rate limiters and the import queue are in-memory and per-process. Imports and
game/screenshot deletion share that queue; imports recheck game existence in
their insert transaction. The media quota is a filesystem-based, same-process
application check, not a hard cross-process or physical-disk ceiling. Run one
Node process and set an OS volume/filesystem quota or alerting as the
enforcement backstop. Immediate DB transactions protect row caps and lifecycle
transitions, but do not turn the filesystem check into a distributed lock.

Nitro route rules add CSP, HSTS, `X-Content-Type-Options: nosniff`,
`X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and a restrictive
Permissions-Policy. The CSP allowlists only the app, required RAWG/YouTube
images, and YouTube embeds; it still permits inline scripts/styles
(`unsafe-inline`) and is not a nonce-based strict CSP. Cross-origin RPC requests
are rejected by the framework. `TRUST_PROXY=true` enables forwarded-IP parsing
only for loopback peers; leave it false for direct exposure.

## 7. Data & storage layout

```
$DATA_DIR/
  app.db              # SQLite (WAL mode), drizzle migrations auto-applied
  app.db-wal/app.db-shm (while running)
  media/
    <gameId>/         # <ulid>.webp images + <ulid>_t.webp thumbnails
  setup-invite.txt    # only before first-admin setup; mode 0600
  demo-invite.txt     # only after local demo seed; mode 0600
```

Back up by stopping the app and copying the whole `DATA_DIR`. Restore is the
reverse. Full procedure: [DEPLOY.md §9](DEPLOY.md). Remove unclaimed invite
files before making a backup public or sending it to anyone else; treat backup
files as secrets while they contain valid links.

## 8. Health & troubleshooting

- **Is it up?** `GET /` returns success (a redirect to `/join` when
  unauthenticated is still healthy).
- **Boot fails with `SESSION_SECRET env required`** — set at least 32 bytes in
  `.env` or the service environment and keep the file mode `0600`.
- **Boot fails with `COOKIE_SECURE env must be 'true' or 'false'`** — correct the
  value and restart. Validation happens before setup initialization; use `true`
  for HTTPS production and `false` only for trusted LAN HTTP testing.
- **Lost the setup link** — read `$DATA_DIR/setup-invite.txt` as the service
  user. If it is absent/expired and no user has joined, restart the server. Do
  not search logs for the token; it is deliberately not logged.
- **Can't log in over LAN http** — set `COOKIE_SECURE=false` on trusted networks
  only; restore `true` for HTTPS production.
- **Everyone got logged out** — check whether `SESSION_SECRET` changed, the
  30-day JWT expired, the session version changed, or a legacy-grace window
  expired. An admin with a valid session creates reserved re-invites in
  `/settings`; each successful re-invite revokes that member's older cookies.
- **Join succeeded but the session cookie could not be set** — the account is
  committed and the consumed link cannot be retried. For an admin, use the new
  recovery link shown in the error or read
  `$DATA_DIR/admin-recovery-invite.txt` as the service user. For another member,
  ask an admin with a valid session for a new reserved re-invite. Check browser
  cookie/storage policy and HTTPS configuration before using the new link.
- **RAWG search shows "not configured"** — set `RAWG_API_KEY` and restart.
  Manual game creation remains available.
- **429 responses** — wait for `Retry-After`. If all users share one bucket
  behind a proxy, verify `TRUST_PROXY` and that the proxy sanitizes forwarded
  headers; do not enable it for direct untrusted clients.
- **E2E port conflict** — Playwright uses fixed port 4173; stop anything
  listening there before `pnpm test:e2e`.
- Logs: stdout/stderr (`journalctl -u games-backlog` under systemd). Setup,
  admin-recovery, and demo tokens must never appear there.
