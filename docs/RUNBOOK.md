# Runbook — running games-backlog

Operational README: how to run the app, configure it, and what its API
surface is. For the product/domain spec see
[ARCHITECTURE.md](ARCHITECTURE.md); for a guided production deployment
(systemd, Tailscale, backups) see [DEPLOY.md](DEPLOY.md).

## 1. Requirements

- Node.js 22+, pnpm
- Writable `DATA_DIR` (default `./data`) for the SQLite file and media
- A `SESSION_SECRET` (any random string ≥ 16 chars, e.g. `openssl rand -hex 32`)

## 2. Configuration (`.env`)

| Variable           | Required | Default      | Purpose |
|--------------------|----------|--------------|---------|
| `SESSION_SECRET`   | yes      | —            | Signs the session JWT cookie (≥ 16 chars) |
| `DATA_DIR`         | no       | `./data`     | Holds `app.db` and `media/` |
| `PORT`             | no       | `3000`       | Listen port |
| `COOKIE_SECURE`    | no       | `true`       | Set `false` only for plain-http LAN testing (cookie then sent without `Secure`) |
| `SETUP_INVITE_TOKEN` | no    | —            | Pre-set the first-boot invite token for the first admin |
| `PUBLIC_URL`       | no       | `http://localhost:<port>` | Base URL used when printing invite links |
| `RAWG_API_KEY`     | no       | —            | Free key from <https://rawg.io/apidocs>. Enables title search + automatic cover art/screenshot import on the add-game page. Without it, games are added manually. |

Everything except `RAWG_API_KEY` is described in more detail in
[DEPLOY.md §3](DEPLOY.md). The RAWG key is server-side only and never sent
to the browser.

## 3. Running

```bash
pnpm install
pnpm db:migrate        # or rely on the auto-migration on first DB access
pnpm dev               # dev server with HMR on :3000
```

Production:

```bash
pnpm build             # → .output/server/index.mjs
pnpm start             # node --env-file-if-exists=.env .output/server/index.mjs
```

Recommended: the systemd unit in `deploy/games-backlog.service`
([DEPLOY.md §6](DEPLOY.md)). The app binds `0.0.0.0:$PORT`; expose it via
Tailscale Funnel/Serve or a reverse proxy. There is no built-in TLS.

**Updating to a new version:** replace the source, `pnpm install`, then
`pnpm build && systemctl restart games-backlog` (or kill/restart the manual
process). Migrations run automatically on the first DB access after boot —
no manual `db:migrate` needed. Back up `DATA_DIR` first (§5).

## 4. HTTP surface

### Pages (HTML, session required except join)

| Route            | Purpose |
|------------------|---------|
| `/`              | Dashboard: current game, next-pick panel, round state |
| `/backlog`       | Backlog list with casting and nope toggles |
| `/games/new`     | Add a game (RAWG search + manual form) |
| `/games/$id`     | Game detail: pitches, trailer, screenshots, voting, ratings |
| `/games/$id/edit`| Edit game fields (title, platform, pitch, trailer, players) |
| `/finished`      | Played history and group stats |
| `/swipe`         | Tinder-style deck over the backlog |
| `/settings`      | Name, invites (admin), logout |
| `/join`, `/join/$token` | Invite-link join flow (unauthenticated) |

Anything not under `/join/*` redirects there when no valid session cookie
exists.

### Media (authenticated, private)

`GET /media/$gameId/$file` — streams WebP images from `DATA_DIR/media/`
with a path-traversal guard, `Cache-Control: private, max-age=86400`.
Files are never in a public static dir, so unauthenticated funnel requests
cannot leak them.

### Server functions (the internal API)

All data mutations/reads go through TanStack Start **server functions**
(`createServerFn`), not a public REST API. The browser calls them with
typed RPC payloads; they are not meant to be curl-ed from outside. For
custom tooling, import and call them from Node, or script the DB directly.

Every function validates its input with Zod and requires a session (or
admin) via middleware. Defined in `src/server/<domain>/fns.ts`:

| Function | Domain | Method | Auth | Input → output |
|----------|--------|--------|------|----------------|
| `joinWithInvite` | auth | POST | — | `{ token, name }` → session cookie |
| `logout` | auth | POST | session | clears cookie |
| `getMe` | auth | GET | session | `{ id, name, isAdmin, unspentPoints }` |
| `updateMyName` | auth | POST | session | `{ name }` |
| `createInviteToken` | auth | POST | admin | `{}` → `{ token }` |
| `listInviteTokens` | auth | GET | admin | token rows |
| `clearExpiredTokens` | auth | POST | admin | `{}` |
| `validateInviteToken` | auth | GET | — | token validity check |
| `getJoinStatus` | auth | GET | — | setup/bootstrap state |
| `listGames` | games | GET | session | `{ status? }` → `GameSummary[]` |
| `getGame` | games | GET | session | `{ id }` → full detail (pitches, screenshots, casters, ratings) |
| `createGame` | games | POST | session | game form (+ optional `rawgId`, `screenshotUrls`) → `{ id }`; RAWG import is best-effort |
| `updateGame` | games | POST | session | `{ id, ...form }` |
| `deleteGame` | games | POST | admin | `{ id }` (also deletes media files) |
| `startPlaying` | games | POST | session | `{ gameId }` (chosen → playing) |
| `finishGame` | games | POST | session | `{ gameId, stars? }` (playing → finished; closes the round) |
| `rateGame` | games | POST | session | `{ gameId, stars }` (finished games) |
| `addPitch` | games | POST | session | `{ gameId, text }` (one per member per game, not the creator) |
| `editPitch` | games | POST | session | `{ id, text }` (own pitch) |
| `deletePitch` | games | POST | session | `{ id }` (own pitch or admin) |
| `searchGamesExternal` | rawg | GET | session | `{ query }` → RAWG matches; needs `RAWG_API_KEY` |
| `uploadScreenshots` | media | POST | session | multipart `{ gameId, files[] }` → `{ added }` |
| `deleteScreenshot` | media | POST | session | `{ id }` (uploader or admin) |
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

## 5. External API

- **RAWG** (`https://api.rawg.io/api/games`) — used server-side only for
  title search on `/games/new`. 8-second timeout; non-2xx/network failures
  surface as a friendly "search unavailable" message; a missing key
  disables search but never breaks manual game entry. Rate limits and
  terms: <https://rawg.io/apidocs>.
- No other outbound calls. Trailers are embedded from
  `youtube-nocookie.com` client-side.

## 6. Data & storage layout

```
$DATA_DIR/
  app.db          # SQLite (WAL mode), drizzle migrations auto-applied
  media/
    <gameId>/     # <ulid>.webp screenshots + <ulid>_t.webp thumbnails
```

- Back up by stopping the app (or relying on WAL) and copying the whole
  `DATA_DIR`. Restore is the reverse. Full procedure:
  [DEPLOY.md §9](DEPLOY.md).
- `pnpm db:seed` inserts demo data **only** into an empty database; it
  refuses to run once any user exists. Never use it in production.

## 7. Health & troubleshooting

- **Is it up?** `GET /` returns 200 (redirect to `/join` when
  unauthenticated is still "healthy").
- **Boot fails with `SESSION_SECRET env required`** — set it in `.env` or
  the unit's environment.
- **Can't log in over LAN http** — set `COOKIE_SECURE=false` (trusted
  networks only).
- **RAWG search shows "not configured"** — set `RAWG_API_KEY` and restart.
- **E2E port conflict** — the Playwright suite uses fixed port 4173; stop
  anything listening there (`pnpm test:e2e`).
- Logs: the app logs to stdout/stderr — `journalctl -u games-backlog` under
  systemd, otherwise wherever you redirect the manual process.
