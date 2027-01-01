# MondayQuest

A small invite-only web app for a gaming group, hosted on Cloudflare Workers,
that finishes a game every few
sessions and needs to pick the next one without losing its backlog to whatever
is hyped this week. Everybody can add games with a pitch, a YouTube trailer and
RAWG-imported screenshots. There is exactly one vote — always running — for the
next game: each member marks backlog games **Like** (unlimited, worth 1) or
**Love** (two per round, worth 2 each) and can change their mind anytime.
When the group is ready the admin closes the round and confirms the next
game on a pick screen that shows the final standings with the top-scored
eligible game pre-selected — one click accepts the group's vote, or the
admin can deliberately override. Non-winning games keep half their score as
warmth ("heat") into the next round, so games people keep voting on stay
warm while unloved ones quietly cool off. Members can nope-flag up to two
games each (name-visible, two flags block pre-selection), and a Tinder-style
swipe mode helps digest a long backlog — like games without voting, then like
or love the ones you liked at the end.

## Features

- **Persistent backlog** — any member can add, edit, and browse games with
  trailer embeds and resized WebP screenshots; nothing gets lost between rounds.
- **RAWG-only game entry** — games are added by searching RAWG on the add-game
  page and picking a match; cover art and screenshots import server-side
  (requires `RAWG_API_KEY`). The only other input at add time is an optional
  pitch. Manual image uploads and browser-supplied screenshot URLs are not
  supported.
- **Pitches** — the suggester pitches their game, and every other member can
  add their own pitch; all pitches show on the game page with names attached.
- **One always-open vote** — mark each backlog game like (unlimited, +1) or
  love (2 per round, +2); change votes anytime while the round is open.
- **Lifecycle-tied picks** — the admin's "Pick now" closes voting; the pick
  screen pre-selects the top eligible game, or overrides with any backlog
  game. Finishing a game keeps the vote open.
- **Heat** — non-winning games keep half their frozen score as warmth into
  the next round and fade over rounds (`+N past` on every score).
- **Nope flags** — up to 2 per member; 2+ flags block a game from pre-selection
  (admins can still override deliberately). Flaggers' names are visible.
- **Swipe mode** — swipe through backlog games with screenshots and trailers,
  then like or love your picks from the review screen.
- **Finished history** — finished games with dates played and group stats.
- **Invite-only auth** — single-use invite links (7-day expiry), reserved
  re-invites for existing members, and revocable 30-day signed session cookies.
  The first user becomes admin.
- **Hosted on Cloudflare Workers** — D1 database + R2 media (`DB_DRIVER=d1`),
  deployed by GitHub Actions on push to `main` (see `docs/CF-DEPLOY.md`).
  Local development, tests, and e2e run the same code on the sqlite driver
  directly on the host.

## Quickstart (development)

Requires Node.js (version pinned by `.nvmrc`) and pnpm 12.31.0.

```bash
pnpm install
cp .env.example .env
# set SESSION_SECRET in .env, e.g.:
#   openssl rand -hex 32
pnpm db:migrate
pnpm dev
```

On a fresh database, the server writes the first-time setup link to
`data/setup-invite.txt` (or `$DATA_DIR/setup-invite.txt`) with mode `0600`; it
does not print the token to the log. Open that link and pick the first user's
name. The first user becomes the admin and can create invite links for the rest
of the group in `/settings`. The link is valid for 24 hours and works once; the
file is removed after the first join. If it is lost or expires before setup,
restart the server to write/replace it. Alternatively set a random
`SETUP_INVITE_TOKEN` of at least 32 characters in `.env` before first boot and
open `/join/<token>`, then remove that variable.

Optional demo data (empty database only; `pnpm db:seed` refuses to run once any
user exists):

```bash
pnpm db:seed
```

The seed writes a one-time **demo invite link** to `data/demo-invite.txt` with
mode `0600`, rather than printing it. Open it to join as a new member alongside
the seeded users (the seeded admin is "Alex"; your joined user is a regular
member, so use a fresh DB if you want to be the admin). Delete the file after
use. Never run the seed in production.

Environment variables (see `.env.example`):

- `SESSION_SECRET` — required; cookie signing key, at least 32 bytes. Generate
  32 random bytes with `openssl rand -hex 32`.
- `RAWG_API_KEY` — required for adding games; free key from
  https://rawg.io/apidocs that enables title search and server-side
  cover/screenshot imports. The key never goes to the browser. Without it the
  add screen explains that games can only be added through RAWG.
- `SETUP_INVITE_TOKEN` — optional first-admin bootstrap token, at least 32
  random characters; remove it after setup.
- `LEGACY_SESSION_GRACE_UNTIL` — temporary ISO timestamp used only while
  rolling out session-version enforcement. Leave empty during normal operation.
- `DATA_DIR` — where `app.db`, `media/`, and protected setup/demo invite files
  live (default `./data`).
- `PORT` — dev/prod port (default `3000`).
- `COOKIE_SECURE` — `true`/`false` (default `true`). Set `false` only for
  trusted home-network `http://` LAN testing so browsers accept the login cookie.
- `PUBLIC_URL` — public base URL used when writing setup/demo invite links
  (default `http://localhost:<port>`).
- `TRUST_PROXY` — default `false`. Sqlite driver only: enable only when a
  trusted loopback reverse proxy sanitizes forwarded-IP headers (local dev).
  On Workers, public rate limits key off `CF-Connecting-IP` instead.

`pnpm db:seed` is for local demo data only; never run it in production.

## Tests

```bash
pnpm typecheck && pnpm test
```

End-to-end smoke suite (Playwright, against the built server on a throwaway
database; needs `pnpm build` first):

```bash
pnpm build && pnpm test:e2e
```

Build and run the local node server (sqlite driver):

```bash
pnpm build
pnpm start
```

## Documentation

- [docs/SECURITY.md](docs/SECURITY.md) — security invariants, known limits, and
  the verification/rollout checklist for contributors and agents.
- [docs/RUNBOOK.md](docs/RUNBOOK.md) — operational README: running the app
  (local dev + Workers production), env vars, HTTP routes, the internal
  server-function API, and the RAWG integration.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — product spec, domain model,
  data model, server functions, UI design, and implementation notes.
- [docs/CF-DEPLOY.md](docs/CF-DEPLOY.md) — deploying to Cloudflare Workers
  via GitHub Actions (D1 database, R2 media bucket, CI secrets, first admin,
  operations, and troubleshooting).
- [docs/TELEGRAM-RELOGIN.md](docs/TELEGRAM-RELOGIN.md) — proposed (not
  implemented) Telegram-based self-service re-login design, plus the operator
  D1 break-glass for regaining admin access.
