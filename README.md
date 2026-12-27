# MONGamedAY

A small self-hosted web app for a gaming group that finishes a game every few
sessions and needs to pick the next one without losing its backlog to whatever
is hyped this week. Everybody can add games with a pitch, a YouTube trailer and
screenshots. There is exactly one vote — always running — for the next game:
each member gets a fresh budget of 10 points per round to spread over backlog
games and can change their mind anytime. When the current game is marked
finished the round freezes, and the admin confirms the next game on a pick screen
that shows the final standings with the most-voted eligible game pre-selected —
one click accepts the group's vote, or the admin can deliberately override.
Non-winning votes carry over halved, so games people keep voting on stay warm
while unloved ones quietly cool off. Members can nope-flag up to two games each
(name-visible, two flags block pre-selection), and a Tinder-style swipe mode
helps digest a long backlog — like games without committing points, then assign
points to what you liked at the end.

## Features

- **Persistent backlog** — any member can add, edit, and browse games with
  trailer embeds and resized WebP screenshots; nothing gets lost between rounds.
- **RAWG autofill** — search a title on the add-game page and pull cover art
  and screenshots from the RAWG database automatically (set `RAWG_API_KEY` to
  enable; manual entry always works).
- **Pitches** — the suggester pitches their game, and every other member can
  add their own pitch; all pitches show on the game page with names attached.
- **One always-open vote** — 10-point budget per round, 5-point cap per game,
  cast/revoke anytime while the round is open.
- **Lifecycle-tied picks** — finishing the playing game closes voting; the admin
  confirms the next game with the top eligible game pre-selected, or overrides
  with any backlog game.
- **Carry-over memory** — points on non-winning games halve into the next round.
- **Nope flags** — up to 2 per member; 2+ flags block a game from pre-selection
  (admins can still override deliberately). Flaggers' names are visible.
- **Swipe mode** — swipe through backlog games with screenshots and trailers,
  then assign points to your likes from the same budget.
- **Finished history** — finished games with dates played, per-game star
  ratings, and group stats.
- **Invite-only auth** — single-use invite links (7-day expiry) from the admin,
  signed session cookies, first user becomes admin.
- **Tailnet-ready deployment** — Node 22 + Nitro node server, SQLite + files on
  local disk, exposed through `tailscale funnel` (or `tailscale serve` for
  private access).

## Quickstart (development)

Requires Node.js 22 and pnpm.

```bash
pnpm install
cp .env.example .env
# set SESSION_SECRET in .env, e.g.:
#   openssl rand -hex 32
pnpm db:migrate
pnpm dev
```

Open `http://localhost:3000` and join with the first-time setup invite link
printed in the dev server log (fresh database, no users yet). The first user
becomes the admin and can create invite links for the rest of the group in
`/settings`. Alternatively set `SETUP_INVITE_TOKEN` in `.env` before first boot
and open `/join/<token>`.

Optional demo data (empty database only; `pnpm db:seed` refuses to run once any
user exists). The seed prints a one-time **demo invite link** — open it to join as
a new member alongside the seeded users (the seeded admin is "Alex"; your joined
user is a regular member, so use a fresh DB if you want to be the admin):

```bash
pnpm db:seed
```

Environment variables (see `.env.example`):

- `SESSION_SECRET` — required; cookie signing key (≥ 16 chars).
- `RAWG_API_KEY` — optional; free key from https://rawg.io/apidocs that enables
  title search with automatic cover art and screenshot import when adding
  games. Without it, games are added manually as before.
- `SETUP_INVITE_TOKEN` — optional bootstrapping invite token for the first admin.
- `DATA_DIR` — where `app.db` and `media/` live (default `./data`).
- `PORT` — dev/prod port (default `3000`).
- `COOKIE_SECURE` — `true`/`false` (default `true`). Set `false` only for
  trusted home-network `http://` LAN testing so browsers accept the login cookie.
- `PUBLIC_URL` — host used when printing setup/demo invite links (default
  `http://localhost:<port>`).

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

Build and run the production server:

```bash
pnpm build
pnpm start
```

## Documentation

- [docs/RUNBOOK.md](docs/RUNBOOK.md) — operational README: running the app
  (dev + prod), env vars, HTTP routes, the internal server-function API, and
  the RAWG integration.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — product spec, domain model,
  data model, server functions, UI design, and implementation notes.
- [docs/DEPLOY.md](docs/DEPLOY.md) — step-by-step deployment: Docker/compose
  (recommended), build, systemd alternative, Tailscale Funnel/Serve, first-boot
  setup, invites, and backups.
