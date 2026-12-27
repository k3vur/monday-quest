# games-backlog — Architecture & Design Document

A small self-hosted web app for a gaming group: maintain a persistent backlog of
games with trailers and screenshots, run one continuous vote for the *next*
game that is tied to the playthrough lifecycle, and never lose the backlog.

This document is the single source of truth for implementation. It is written
so that independent subagents can implement the work packages in §12 in
parallel with no further design decisions required.

---

## 1. Product summary

**Problem.** A gaming group finishes a game every few sessions and needs to
pick the next one. Telegram polls reset every round, so the backlog of older
games is silently lost while new releases dominate by hype.

**Solution.**

- Games live in a persistent backlog. **Any member** can add games, edit them,
  and attach a YouTube trailer and screenshots — no gatekeeping, no approval.
  The add form is backed by the **RAWG** database (https://rawg.io): search a
  title, pick the match, and cover art plus screenshots are imported through
  the same WebP pipeline as manual uploads (`RAWG_API_KEY` env, optional —
  manual entry always works without it).
- There is exactly **one vote, always running**: the vote for the *next* game.
  A voting round opens fresh as soon as a pick is made, and everyone gets a
  points budget to distribute over backlog games, changeable anytime.
- **Picking is tied to the lifecycle, not to a separate poll:** when the
  current game is marked finished, the round closes automatically and voting
  freezes. The admin then confirms the next game on a **pick screen** that
  shows the final standings with the **most-voted eligible game
  pre-selected** — one click accepts the group's vote, or the admin can
  override with any other backlog game.
- **Backlog memory:** when a round closes, points on non-winning games carry
  into the next round **halved**. Games people keep voting on stay warm;
  unloved games cool off and quietly leave the conversation. Nobody ever has
  to curate the backlog.
- **Member pitches:** the game's suggester writes the game's own pitch (the
  classic "pitch" field), and every *other* member can add their own pitch for
  the game — one each, editable and deletable by its author. The detail page
  shows the suggester's pitch first, then everyone else's with names attached.
- **Nope flags:** each member can flag up to 2 games as "I really don't want
  to play this". Two flags keep a game from being the pre-selected pick;
  an admin can still override deliberately. Flags are visible
  with names attached — transparency is the feature.
- **Swipe mode:** a Tinder-style deck of backlog games — trailer and
  screenshots, swipe right to like, left to pass. Liking doesn't vote; at
  the end you see your liked games and assign points to them from your
  budget. Great for digesting a backlog that has grown for months.
- Finished games optionally get 1–5 star ratings from each member; a stats
  page summarizes the group's history.

**Users.** ~5–10 friends. Everyone is an equal member; one admin exists for
invites and an emergency "pick now" action.

**Non-goals (do not build).** Multi-group support, realtime websockets,
comment threads, match/session scheduling, calendar features, cloud storage,
email flows, mobile app stores (PWA is enough), internationalization, dark-mode
toggle frameworks (ship dark-only, see §7).

---

## 2. Fixed decisions

| Topic        | Decision |
|--------------|----------|
| Voting model | One always-open round per playthrough; fresh points budget per round; non-winning votes halve into the next round; close on finish, admin confirms the pick with the top game pre-selected |
| Nope flags   | Max 2 active per member; ≥2 flags block a game from winning; visible with names |
| Stack        | TanStack Start (TypeScript, file-based routes, server functions, Nitro) |
| Database     | SQLite via better-sqlite3 + Drizzle ORM, single file `data/app.db` |
| Styling      | Tailwind CSS v4, dark theme, no component library |
| Validation   | Zod, shared schemas |
| Images       | Sharp → resized WebP on local disk under `data/media/` |
| Auth         | Invite-token join → signed session cookie (JWT, jose) |
| Hosting      | Any tailnet machine; exposed via `tailscale funnel 443` |
| Package mgr  | pnpm |
| Tests        | Vitest unit tests per module; Playwright smoke suite at the end |

---

## 3. Domain model

### 3.1 Game lifecycle

```
backlog ──(confirm pick)──▶ chosen ──(start playing)──▶ playing ──(finish)──▶ finished
```

- Exactly **one** game is `playing` at a time (soft invariant; UI enforces).
- At most **one** game is `chosen` at a time. A `chosen` and a `playing` game
  may coexist **only** as the result of an admin "pick now" (§3.2).
- `finished` games never re-enter the backlog (v1; replay is a non-goal).
- Point casting and flagging only apply to `backlog` games.

### 3.2 Voting rounds and the pick

A **round** is the vote for the next game. There is never a concept of
"scheduling a vote" — the vote for the next game is always running. The
round's **close** and the **pick** are two separate steps:

**Round lifecycle:**

- **Open:** members distribute points over backlog games (§3.4). Casting is
  allowed only while a round is open.
- **Close, automatic:** triggered by `finishGame` (§3.5). Closing only
  **freezes** the round: scores are snapshotted to `standingsJson` (per game:
  score and flag count, sorted by score desc, ties by earlier `createdAt`),
  and the round enters status `picking`. No points change yet, casting is
  disabled.
- **Close, forced:** an admin may press **"Pick now"** at any time — same
  freeze (`closedReason = "forced"`). Used when the current game drags or the
  group wants to switch mid-playthrough; this is the only way a `chosen` game
  can exist while another game is still `playing`.
- **Picking:** the pick screen shows the frozen standings to everyone; the
  admin sees them as a selectable list with the **top-scored eligible game
  pre-selected** (eligible = flag count < `NOPE_BLOCK_THRESHOLD`). One click
  confirms the pre-selection — accepting the default exactly implements
  "most votes wins" — or the admin selects **any other backlog game**
  (blocked ones included, shown with a warning) and confirms that instead.
  The vote is advisory input for the admin, not a lock-in. If the backlog is
  empty at picking time, the screen says so; the admin confirms as soon as
  a game has been added.
- **Confirm pick (`confirmPick`, admin):** the selected game becomes
  `chosen` (`decidedAt` set); all active casts **on it** become `consumed`;
  every other active cast is halved
  (`points = floor(points / CARRYOVER_DIVISOR)`), rows dropping to 0 are
  deleted, halved rows are marked `carried`; the round is `done`; a fresh
  round opens immediately and budgets reset.
- **Bootstrap:** the very first round is opened lazily — any attempt to read
  the round state or cast points opens a round if none is open. There is no
  scheduled round opening anywhere in the system.

### 3.3 Nope flags

- Any member can flag any backlog game ("I really don't want to play this")
  and retract their flag at any time.
- Limit: **2 active flags per member** (`NOPE_LIMIT`) — keeps flags meaningful.
- A game with **≥ 2 flags** (`NOPE_BLOCK_THRESHOLD`) is **excluded from
  pre-selection**: the pick screen pre-selects the top-scored game below the
  threshold, and a blocked game can only be confirmed by an admin as a
  deliberate override (visible warning). Flags never change scores.
- Flags are **visible to everyone with the flagger's name attached** —
  the point is to surface disagreement for the couch conversation, not to
  hide it. One flag is a warning badge; two is a block.

### 3.4 Casting points

- Each member gets a fresh budget of **10 points per round**
  (`BUDGET_PER_ROUND`); budgets reset when a round opens. Members who join
  mid-round get the full budget automatically (it is computed, not banked).
- **Unspent budget** = `BUDGET_PER_ROUND − Σ(points of my active, non-carried
  casts in the current round)`. Carried casts were paid from an old round's
  budget and do **not** count against the fresh one.
- A cast adds points (≥1) to a backlog game. Constraints:
  - total active points (carried + fresh) per member per game ≤
    `PER_GAME_CAP` (5),
  - unspent budget must cover it.
- Repeated casting on the same game creates additional cast rows; carried and
  fresh rows coexist (cap counts the sum across rows).
- **Revoke** any of my active casts: for **fresh** casts the points return
  to my unspent budget. Revoking a **carried** cast simply withdraws those
  points from the game — it grants no budget (carried points were paid in
  an old round and never counted against the current one).

### 3.5 Status transitions & roles

- `finishGame(gameId, stars?)` — playing → finished, records my optional
  1–5 rating (upsert). **Then and only then** the round closes and enters
  `picking` (§3.2) — but only if **no game is currently `chosen`** (a pending
  chosen game from a forced pick stays; the current round then keeps running
  for the pick *after* it).
- `startPlaying(gameId)` — chosen → playing, sets `startedAt`. Any member.
- `rateGame(gameId, stars)` — rate finished games anytime (upsert).
- **Member** (everyone): add/edit games (open to all), upload/remove own
  media, add/edit/delete their own pitch on games they did not suggest,
  cast/revoke points, flag/unflag, start/finish, rate.
- **Admin** (first user): additionally "pick now" (forced close) and
  **confirming the pick** — accepting the pre-selected top game or choosing
  any backlog game instead; plus create/clear invite tokens, delete any
  screenshot, delete games. Casting votes is open to everyone; the pick
  role exists so the group's vote is always actionable, never stuck.

---

## 4. Data model

Drizzle schema. **This is the exact content of `src/server/db/schema.ts`**
(work package T1 writes it verbatim; all other packages import from it).

```ts
import { sqliteTable, text, integer, boolean, primaryKey, index, uniqueIndex } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(), // nanoid
  name: text("name").notNull(),
  isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
  inviteTokenId: text("invite_token_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const inviteTokens = sqliteTable("invite_tokens", {
  id: text("id").primaryKey(), // nanoid; the token itself
  createdBy: text("created_by").notNull(),
  usedBy: text("used_by"),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const games = sqliteTable("games", {
  id: text("id").primaryKey(), // nanoid
  title: text("title").notNull(),
  platform: text("platform").notNull().default(""),
  minPlayers: integer("min_players"),
  maxPlayers: integer("max_players"),
  status: text("status", { enum: ["backlog", "chosen", "playing", "finished"] })
    .notNull()
    .default("backlog"),
  pitch: text("pitch").notNull().default(""),
  trailerYoutubeId: text("trailer_youtube_id"),
  coverUrl: text("cover_url"),
  rawgId: integer("rawg_id"), // external RAWG id, for metadata re-sync
  startedAt: integer("started_at", { mode: "timestamp_ms" }),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const screenshots = sqliteTable(
  "screenshots",
  {
    id: text("id").primaryKey(), // nanoid
    gameId: text("game_id").notNull(),
    filename: text("filename").notNull(), // "<ulid>.webp" under data/media/<gameId>/
    caption: text("caption").notNull().default(""),
    uploadedBy: text("uploaded_by").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [index("screenshots_game_idx").on(t.gameId)],
);

export const pitches = sqliteTable(
  "pitches",
  {
    id: text("id").primaryKey(), // nanoid
    gameId: text("game_id").notNull(),
    userId: text("user_id").notNull(),
    text: text("text").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    editedAt: integer("edited_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("pitches_game_idx").on(t.gameId),
    uniqueIndex("pitches_game_user_idx").on(t.gameId, t.userId), // one pitch per member per game
  ],
);

export const rounds = sqliteTable("rounds", {
  id: text("id").primaryKey(), // nanoid
  status: text("status", { enum: ["open", "picking", "done"] }).notNull()
    .default("open"),
  closedReason: text("closed_reason", { enum: ["finish", "forced"] }),
  // standings snapshot at close: JSON array of { gameId, score, flagCount }
  // sorted by score desc (ties by earlier createdAt)
  standingsJson: text("standings_json"),
  winnerGameId: text("winner_game_id"), // set by confirmPick; "done" with a
  // null winner only occurs when the backlog was empty at picking time
  triggeredBy: text("triggered_by"), // admin id, for forced closes only
  openedAt: integer("opened_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  closedAt: integer("closed_at", { mode: "timestamp_ms" }),
});

export const casts = sqliteTable(
  "casts",
  {
    id: text("id").primaryKey(), // nanoid
    userId: text("user_id").notNull(),
    gameId: text("game_id").notNull(),
    roundId: text("round_id").notNull(),
    points: integer("points").notNull(),
    carried: boolean("carried").notNull().default(false),
    status: text("status", { enum: ["active", "revoked", "consumed"] }).notNull()
      .default("active"),
    castAt: integer("cast_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
    consumedAt: integer("consumed_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("casts_game_status_idx").on(t.gameId, t.status),
    index("casts_user_round_idx").on(t.userId, t.roundId),
  ],
);

export const vetoes = sqliteTable(
  "vetoes",
  {
    gameId: text("game_id").notNull(),
    userId: text("user_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.userId] })],
);

export const swipes = sqliteTable(
  "swipes",
  {
    gameId: text("game_id").notNull(),
    userId: text("user_id").notNull(),
    liked: boolean("liked").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.userId] })],
);

export const gameRatings = sqliteTable(
  "game_ratings",
  {
    gameId: text("game_id").notNull(),
    userId: text("user_id").notNull(),
    stars: integer("stars").notNull(), // 1..5
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.userId] })],
);
```

Notes:

- All timestamps are `timestamp_ms` integers; all ids are nanoids generated in
  app code (`nanoid` package). Carried casts keep their original `castAt`.
- At pick confirmation, carried rows are **updated in place** (points halved,
  `carried` stays true) and re-pointed to the new round id; fresh casts in
  the new round are new rows. Between close and confirmation, points are
  frozen and casting is disabled.
- `swipes` feed the swipe deck (§7): the deck is backlog games the user has
  not swiped yet, newest first. Likes never vote by themselves.
- `pitches` are member pitches, distinct from the suggester's `games.pitch`:
  any member except the game's creator may add exactly one pitch per game
  (unique `(gameId, userId)`); authors edit/delete their own, admins delete
  any. `editedAt` is set on the first edit and kept afterwards.
- There is **no cached score column** and no time-decay anywhere — a game's
  score is a plain sum of active cast points.

---

## 5. Auth

### 5.1 Join flow

1. Admin creates an invite token in `/settings` (single-use, 7-day expiry);
   shares `https://<host>/join/<token>` in the Telegram group.
2. `GET /join/$token` — validates token (exists, unused, unexpired), shows a
   "pick your name" form.
3. On submit: create user (first user ever → `isAdmin = true`), mark token
   used, set session cookie, redirect to `/`.

Env `SETUP_INVITE_TOKEN` (optional): if set and no users exist, its value acts
as a bootstrap invite token so the very first admin can join. If unset and no
users exist, the app logs a generated one-time setup token to stdout on boot.

### 5.2 Sessions

- JWT (HS256) via `jose`, payload `{ sub: userId, name }`, expiry 90 days,
  signed with env `SESSION_SECRET` (required; app refuses to boot without it).
- Cookie: `gb_session`, `httpOnly`, `secure`, `sameSite=lax`, `/` path.
- `Secure` is on by default; env `COOKIE_SECURE=false` sets the session cookie
  without `Secure` as an escape hatch for trusted home-network `http://` LAN
  testing (browsers otherwise drop the login cookie over plain http).
- A `requireSession()` server helper returns the current user or throws an
  HTTP 401; `getSession()` returns nullable. All data-touching server
  functions call `requireSession()` first.
- Logout: clear cookie → redirect to `/join`.
- Unauthenticated visitors hitting any page → redirect to `/join` (which shows
  "ask the group for an invite link").

No password reset, no email, no OAuth. If `SESSION_SECRET` rotates, everyone
logs in again via new invite links — acceptable.

---

## 6. Media

### 6.1 Trailer

- Form field accepts any YouTube URL (watch, youtu.be, shorts, embed). Parse
  with a strict regex set and store only the 11-char video id in
  `games.trailerYoutubeId`. Invalid input → Zod error.
- Render as `iframe` pointing at `https://www.youtube-nocookie.com/embed/<id>`,
  `allowfullscreen`, 16:9, lazy-loaded with a click-to-play poster.

### 6.2 Screenshots

- Upload UI: drag-and-drop + file picker (client), accepts `image/*`, up to
  10 files at once, ≤15 MB each, per game ≤30 screenshots.
- Server function receives multipart form data → for each file:
  - decode with Sharp, `rotate()` (EXIF), resize `fit: "inside"`, max
    1600×1600, WebP quality 80 → `data/media/<gameId>/<ulid>.webp`;
  - thumbnail: resize max 480×480, WebP quality 70 → same dir, suffix
    `<ulid>_t.webp`;
  - insert `screenshots` row (filename = `<ulid>.webp`).
- Serving: authenticated route `GET /media/$gameId/$file` streams from
  `data/media/` with **path traversal guard** (resolve + prefix check),
  `Content-Type: image/webp`, `Cache-Control: private, max-age=86400`.
  Files are not in a public static dir — funnel URLs must not leak media.
- Deletion: uploader or admin; removes DB row and both files.
- **RAWG import:** `importGameScreenshotsFromUrls` pulls cover art and
  screenshots from RAWG URLs through the identical Sharp/WebP pipeline when a
  game is created from a RAWG search match. Import is best-effort: failed
  fetches, non-image or oversized responses are skipped silently; a failed
  import never blocks game creation. The RAWG record id is stored on
  `games.rawgId`. Trailers stay manual YouTube links (RAWG offers only mp4
  clips; the app embeds YouTube).

---

## 7. UI design

**Look & feel.** Dark-first, gamer-ish but tasteful: near-black background
(`zinc-950`), `zinc-100` text, one accent color (**violet-500**), rounded-xl
cards with `zinc-900` surfaces and subtle `zinc-800` borders. System font
stack. Tailwind classes only, no component library. Mobile-first: single
column ≤640px, sidebar/topbar nav with 6 items: **Dashboard, Backlog, Next
up, Swipe, Finished, Settings** (last one shows for all; invite section
admin-only).

**Score bars.** A game's score is visualized as a horizontal bar relative to
the top-scored backlog game (max width = 100%), rounded integer next to it.
Bars use a subtle gradient violet→fuchsia so more points = more saturated.
Blocked games (≥2 flags) show a red-tinted bar and a "blocked" badge.

**Nope badge.** A small red "nope" chip with the flaggers' names on hover;
my own flag state shows as a toggleable "Nope" button on game cards.

**Pages.** All pages require session (except `/join/$token`).

| Route | Purpose |
|-------|---------|
| `/` | **Dashboard**: current `playing` game card (with Finish + rating UI); `chosen` game card (Start playing); when a pick is pending, a banner "vote closed — waiting for the admin to confirm the next game" (admins get a link to `/next`); my unspent points with quick-cast into the top-5 scored backlog games; link to `/next`. |
| `/backlog` | Full ranked list of `backlog` games: rank, cover/thumb, title, platform, score bar, my points on it, cast/revoke stepper (±1, with a "cast 3" shortcut), nope toggle, add-game button. Sortable by score (default) and recently added. |
| `/games/new`, `/games/$id/edit` | Create/edit form: title*, platform, min/max players, pitch (textarea), trailer URL, screenshot upload zone. |
| `/games/$id` | **Pitch page**: title, status badge, platform/players, trailer embed, screenshot gallery (lightbox optional, thumbs → full file), pitch text, cast/revoke stepper, nope toggle, score, "who cast points here" list (name + points), ratings if finished. |
| `/next` | **The vote for the next game** (the always-open round): ranked voted backlog games with score bars and cast steppers; blocked games with badge; header "closes when we finish `<playing game>`" or, when idle, "we're between games — points count toward the next pick"; admin-only "Pick now" button (with confirm). **Picking state** (after close): everyone sees the frozen standings with scores and flags; admins see a selectable list with the top eligible game pre-selected (blocked games selectable but warned) and a "Confirm next game" button. |
| `/swipe` | **Tinder mode**: full-screen card per unswiped backlog game — cover/screenshots (tap-through gallery), trailer embed (click-to-play), title, platform, pitch, current score. Right swipe (or → / like button) = like, left = pass; mobile touch-drag and arrow keys. Progress counter ("7 / 23"). **End of deck — or "Done" anytime — shows a review screen of liked games** with a cast stepper each and my remaining budget; assigning points uses the normal cast rules. Liking alone never votes. Empty deck → "you've seen every backlog game" + "Start over" (clears my swipes). |
| `/finished` | List of finished games with dates played, per-game average stars, my rating control. Header stats: games finished, avg rating, total playing days (Σ finished−started). |
| `/settings` | My name (editable), logout. Admin: invite-token management (create → shows copyable link, list with used/expired state, clear expired). |
| `/join/$token` | Name picker (see §5.1). |
| `/media/$gameId/$file` | Authenticated image stream (see §6.2). |

**Empty states are first-class:** empty backlog → "Add the first game";
first boot with no users → `/join` explains the invite setup token; round with
no votes → "nobody has voted yet".

**Interactivity.** All mutations via TanStack Start server functions +
`useMutation`-style wrappers; optimistic UI is **not** required — a brief
pending state on buttons is fine. Router invalidation after mutations
(`router.invalidate()` or route loader re-fetch).

---

## 8. Server functions (the internal API)

Every function: Zod-validate input, `requireSession()`, return typed data.
Naming: `src/server/<domain>/fns.ts`, exported as `createServerFn` results.
One shared helper `withSession` wraps validation+auth.

| Function | Domain | Input → Output |
|----------|--------|----------------|
| `joinWithInvite` | auth | `{ token, name }` → `{ ok, redirect }` (sets cookie) |
| `logout` | auth | `{}` → clears cookie |
| `getMe` | auth | `{}` → `{ id, name, isAdmin, unspentPoints }` |
| `updateMyName` | auth | `{ name }` → `{}` |
| `createInviteToken` | auth | `{}` (admin) → `{ token }` |
| `listInviteTokens` | auth | `{}` (admin) → token rows |
| `clearExpiredTokens` | auth | `{}` (admin) → `{}` |
| `listGames` | games | `{ status }` → `GameSummary[]` (with score + my points + flag state) |
| `getGame` | games | `{ id }` → full detail incl. screenshots, casters, my casts, flags, ratings |
| `createGame` | games | game form (+ optional `rawgId`, `screenshotUrls` from a RAWG match) → `{ id }` (import is best-effort) |
| `updateGame` | games | `{ id, ...form }` → `{}` |
| `searchGamesExternal` | rawg | `{ query }` → RAWG match list (title, cover, screenshots, platforms); requires `RAWG_API_KEY` |
| `addPitch` | games | `{ gameId, text }` → `{ id }` (non-creators, one per member per game) |
| `editPitch` | games | `{ id, text }` → `{}` (own pitch only) |
| `deletePitch` | games | `{ id }` → `{}` (own pitch or admin) |
| `deleteGame` | games | `{ id }` (admin) → `{}` (also deletes media files) |
| `uploadScreenshots` | media | multipart `{ gameId, files[] }` → `{ added }` |
| `deleteScreenshot` | media | `{ id }` → `{}` |
| `getRound` | voting | `{}` → `{ round: { id, status: open \| picking, unspentPoints, standings? }, ranked: GameSummary[] }` (`standings` = parsed snapshot while picking) |
| `castPoints` | voting | `{ gameId, points }` → `{ unspentPoints }` (opens a round lazily if needed) |
| `revokePoints` | voting | `{ castId }` → `{ unspentPoints }` |
| `flagGame` | voting | `{ gameId }` → `{}` (enforces `NOPE_LIMIT`) |
| `unflagGame` | voting | `{ gameId }` → `{}` |
| `getSwipeDeck` | voting | `{}` → `{ deck: SwipeCard[] }` (backlog, not yet swiped by me, newest first) |
| `recordSwipe` | voting | `{ gameId, liked }` → `{}` (idempotent per user+game) |
| `resetMySwipes` | voting | `{}` → `{}` (clears my swipes) |
| `pickNow` | voting | `{}` (**admin**) → `{}` (forced close into picking, §3.2) |
| `confirmPick` | voting | `{ gameId }` (**admin**) → `{ winnerGameId }` (any backlog game; performs the §3.2 confirm: chosen, consume, halve, new round) |
| `startPlaying` | games | `{ gameId }` → `{}` (chosen → playing) |
| `finishGame` | games | `{ gameId, stars? }` → `{ pickPending: boolean }` (playing → finished; closes the round into picking if no game is `chosen`, §3.5) |
| `rateGame` | games | `{ gameId, stars }` → `{}` (finished games only) |

Voting logic lives in `src/server/voting/engine.ts` (pure functions, fully
unit-tested — see §11); round-close and status-transition logic lives in
`src/server/voting/rounds.ts`; game functions call into them.

---

## 9. Project structure & conventions

```
games-backlog/
├── docs/ARCHITECTURE.md        # this file
├── package.json                # pnpm; scripts: dev, build, start, test, db:*
├── drizzle.config.ts
├── .env.example                # SESSION_SECRET, SETUP_INVITE_TOKEN?, DATA_DIR?, PORT?
├── src/
│   ├── routes/                # TanStack Start file routes (one dir per page)
│   ├── components/            # shared UI (GameCard, ScoreBar, CastStepper,
│   │                          #  NopeToggle, Nav, ScreenshotGallery,
│   │                          #  TrailerEmbed, StatusBadge, ...)
│   ├── lib/                   # shared, dependency-light
│   │   ├── config.ts          # tunables + env parsing (T0, contents fixed in §10)
│   │   ├── ids.ts             # newId() = nanoid
│   │   └── types.ts           # DTO types used by routes (T0, fixed in §10)
│   └── server/
│       ├── db/                # schema.ts (§4 verbatim), client.ts, migrate.ts, seed.ts
│       ├── auth/              # session.ts, invites.ts, fns.ts
│       ├── voting/            # engine.ts (pure), rounds.ts, fns.ts
│       ├── games/             # service.ts, fns.ts
│       └── media/             # images.ts (Sharp + YouTube id parse), fns.ts
├── data/                      # runtime (gitignored): app.db, media/
└── tests/                     # vitest, mirrors src/server/**
```

Conventions (all agents must follow):

- TypeScript `strict: true`, no `any` unless unavoidable at a Drizzle/Nitro
  boundary (then `unknown` + cast with a comment-free narrow).
- Zod schemas live next to their domain (`src/server/<domain>/schemas.ts`);
  shared DTO types in `src/lib/types.ts`.
- Errors: server functions throw `new Error("...")` with human-readable
  messages; the UI surfaces them via toast/banner. No error codes in v1.
- Dates cross the wire as ISO strings; converted at the edges.
- **Do not add comments** to source files; names and this doc carry the why.
- `DATA_DIR` env (default `./data`) — nothing else may write outside it.
- Migrations: Drizzle Kit; `pnpm db:generate` / `db:migrate` / `db:studio`.
- Each work package must leave `pnpm typecheck && pnpm test` green.

---

## 10. Fixed shared files (written by T0, imported by everyone)

`src/lib/config.ts`:

```ts
export const BUDGET_PER_ROUND = 10;
export const PER_GAME_CAP = 5;
export const CARRYOVER_DIVISOR = 2; // floor(points / divisor) on round close
export const NOPE_LIMIT = 2;       // max active flags per member
export const NOPE_BLOCK_THRESHOLD = 2; // flags at/beyond this block a win
export const INVITE_TTL_DAYS = 7;
export const SESSION_TTL_DAYS = 90;
export const MAX_SCREENSHOTS_PER_GAME = 30;
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

export function dataDir(): string {
  return process.env.DATA_DIR ?? "./data";
}
export function sessionSecret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new Error("SESSION_SECRET env required (>= 16 chars)");
  return s;
}
```

`src/lib/types.ts` — DTOs (route-facing):

```ts
export type GameStatus = "backlog" | "chosen" | "playing" | "finished";

export interface GameSummary {
  id: string; title: string; platform: string;
  minPlayers: number | null; maxPlayers: number | null;
  status: GameStatus; pitch: string; trailerYoutubeId: string | null;
  score: number;            // active cast points summed
  myPoints: number;         // my active cast points on it
  myFlag: boolean;          // I flagged this game
  flagCount: number;        // active flags on this game
  blocked: boolean;         // flagCount >= NOPE_BLOCK_THRESHOLD
  screenshotCount: number;
  coverThumb: string | null; // "/media/<gameId>/<file>_t.webp" of first screenshot
}

export interface GameDetail extends GameSummary {
  createdAt: string; startedAt: string | null; finishedAt: string | null;
  createdBy: string;
  screenshots: { id: string; url: string; thumbUrl: string; caption: string }[];
  casters: { userId: string; name: string; points: number }[];
  myCasts: { id: string; points: number; castAt: string }[];
  flaggers: string[]; // user names, in flag order
  ratings: { average: number; mine: number | null; count: number };
}

export interface SwipeCard extends GameSummary {
  screenshots: { id: string; url: string; thumbUrl: string; caption: string }[];
}
```

---

## 11. Testing requirements

Per work package, **unit tests are part of the deliverable** (Vitest, co-located
in `tests/`). Key cases:

- **Voting engine:** unspent budget excludes carried casts; per-game cap counts
  carried + fresh; cast blocked on non-backlog games; revoke refunds budget
  for fresh casts and withdraws without refund for carried ones; flag limit
  (3rd flag rejected); block threshold.
- **Round close & pick (`rounds.ts`):** close freezes casts and snapshots
  standings (score + flag count, sorted, ties by earlier `createdAt`);
  casting rejected while `picking`; `finishGame` skips the close when a
  `chosen` game already exists (forced-pick case); **confirmPick:**
  pre-selection = top eligible game; any backlog game pickable (blocked
  allowed); picked game's casts `consumed`; others halved with `floor`
  (odd values, 1→0 deletion); carried rows re-pointed to the new round and
  marked `carried`; new round opened immediately; budgets implicitly reset.
- **Swipe deck:** excludes already-swiped and non-backlog games;
  `recordSwipe` idempotent; `resetMySwipes` clears; review-screen casting
  goes through the normal budget/cap rules.
- **Flags:** flag/unflag idempotence; only backlog games flaggable; limit
  enforcement; unflag frees a slot.
- **Auth:** valid/used/expired token; first user becomes admin;
  `SETUP_INVITE_TOKEN` bootstrap; session cookie round-trip; 401s.
- **Media:** YouTube id extraction (watch/short/youtu.be/embed/invalid);
  Sharp pipeline on a fixture image (size, format, thumb, EXIF rotation);
  path traversal rejection (`../`, absolute, encoded).
- **Games service:** status transitions; `startPlaying` only from `chosen`;
  `finishGame` only from `playing`; rating upsert; delete cascades files.
- **Integration smoke (final package):** boot with fresh DB → join → add
  games → cast → flag/unflag → swipe a few → finish the seeded playing game
  → pick screen with pre-selection → confirm → carry-over halved → start
  playing winner → finish → next pick screen.
  Playwright, run against a built server.

Use an in-memory or temp-file SQLite per test (`new Database(":memory:")` via
Drizzle). Round-close logic is transactional: a failed close must leave no
partial state.

---

## 12. Work packages (for parallel subagents)

Phases: **T0 alone → then T1–T7 in parallel (disjoint file scopes) →
then T8, then T9.** Every package: implement, self-review against this doc,
`pnpm typecheck && pnpm test` green, and leave a short report of what's done
and any deviations.

**Handoff protocol:**

- Each package is dispatched to one agent with a self-contained prompt:
  this document plus the package's §12 entry as its scope. The agent reads
  the whole document before writing any code — cross-references matter
  (§3 rules → §8 API → §11 tests).
- Agents may run any command (pnpm, tests, dev server) but must not create or
  edit files owned by another package (map below); `src/lib/**` and
  `src/server/db/schema.ts` belong to T0 and are frozen for everyone else.
- If the doc proves ambiguous or wrong, the agent implements the most
  faithful reading, records the decision as a deviation in its report, and
  never silently changes a shared contract (schema, `src/lib/**`, §8
  signatures, §10 files).
- Report format: files created/modified, tests added, acceptance-criteria
  status, deviations + open questions. The lead integrates packages in
  phase order and runs the full gate between phases.
- File-ownership map (parallel phase):

| Package | Owns |
|---------|------|
| T0 (done before the parallel phase) | scaffold, `src/lib/**`, `src/server/db/schema.ts`, root layout/nav, configs |
| T1 | `src/server/db/**` (except `schema.ts`), `drizzle.config.ts`, migrations |
| T2 | `src/server/voting/**`, `src/components/Voting*` |
| T3 | `src/server/auth/**`, `src/routes/join*`, `src/components/Auth*` |
| T4 | `src/server/games/**`, `src/routes/games*`, `src/components/Games*` |
| T5 | `src/server/media/**`, `src/routes/media*`, `src/components/Media*` |
| T6 | `src/routes/index*`, `src/routes/next*`, `src/routes/swipe*` |
| T7 | `src/routes/backlog*`, `src/routes/finished*`, `src/routes/settings*` |

### T0 — Scaffold (blocking, single agent)
- `pnpm create` a TanStack Start app (TS strict, Tailwind v4, file routes).
- Install deps: `better-sqlite3`, `drizzle-orm`, `drizzle-kit`, `zod`, `jose`,
  `nanoid`, `ulid`, `sharp`, `vitest`.
- Create the exact files of §9 skeleton, §10, and §4 (`src/server/db/schema.ts`)
  verbatim; `drizzle.config.ts`;
  `.env.example`; `data/` + `.gitignore`; root layout + nav shell + dark theme
  base styles; vitest config; scripts `dev/build/start/test/typecheck/db:*`.
- Acceptance: app boots with a placeholder `/` route, tests run (0 tests, exit 0).

### T1 — Database (`src/server/db/**`)
- `schema.ts` is already written by T0 (§4 verbatim; do not modify it);
  build `client.ts` (better-sqlite3 + Drizzle, `DATA_DIR`-relative path,
  ensures dir exists); `migrate.ts` + initial migration; `seed.ts` (dev:
  2 users, 5 backlog games with votes and flags, one `playing`, one
  `finished` with ratings, an open round).
- Acceptance: `pnpm db:migrate` + `pnpm db:seed` work; schema exports match §4.

### T2 — Voting engine (`src/server/voting/**`) — depends only on the schema
(written by T0 from §4; import from `src/server/db/schema`)
- Pure `engine.ts`: `unspentBudget(user, casts, roundId)`,
  `score(gameId, casts)`, `rankBacklog(db, n)`, flag-limit checks.
- `rounds.ts`: `closeRound(db, reason, triggeredBy?)` (freeze + snapshot) and
  `confirmPick(db, gameId)` (chosen → consume → halve → open new round), each
  in one transaction; `ensureOpenRound(db)`.
- `fns.ts`: `getRound`, `castPoints`, `revokePoints`, `flagGame`, `unflagGame`,
  `getSwipeDeck`, `recordSwipe`, `resetMySwipes`, `pickNow` (admin),
  `confirmPick` (admin).
- Full §11 voting/round/flag/swipe test set.
- Acceptance: all engine + round tests green; casts blocked on non-backlog
  games.

### T3 — Auth (`src/server/auth/**`, routes `/join/$token`, session helpers)
- §5 in full: invites, sessions, `requireSession`/`getSession`, join route UI,
  logout, name-edit support (`/settings` page itself is T7's; T3 only exports
  `updateMyName` and the invite-token server functions).
- Acceptance: §11 auth tests green; unauth page hit redirects to `/join`.

### T4 — Games service (`src/server/games/**`) + routes
`/games/new`, `/games/$id`, `/games/$id/edit`
- Game CRUD (title required, trim; trailer validation per §6.1 — the parse
  util lives in `src/server/media/images.ts`, owned by T5; T4 may call it if
  present, otherwise validates the id pattern from `games/schemas.ts` and
  expects the edit form to send an already-parsed id, matching the component
  contract below).
- Pitch-page UI: trailer embed, gallery consumer, cast stepper and nope
  toggle (calling T2's `castPoints`/`flagGame`), finish/start flows per §3.5,
  ratings UI.
- Acceptance: §11 games-service tests green; pages render from seeded DB.

### T5 — Media (`src/server/media/**`, route `/media/$gameId/$file`,
screenshot upload UI in the edit pages' shared component)
- §6 in full: Sharp pipeline, YouTube-id parse util (`parseYouTubeId` in
  `images.ts`, exported for T4), storage, authenticated streaming route with
  traversal guard, `ScreenshotGallery` + `TrailerEmbed` + upload-dropzone
  components (in `src/components/`, used by T4's pages).
- Acceptance: §11 media tests green; upload → gallery round-trip works.

### T6 — Dashboard, vote & swipe pages (routes `/`, `/next`, `/swipe`)
- All three pages consume T2 fns + T4's `GameCard` component; dashboard
  shows playing/chosen cards, quick-cast, and the pick-pending banner per
  §7; `/next` shows the ranked vote with score bars, blocked badges, admin
  "Pick now" (confirm dialog), and the picking state (standings for all;
  pre-selected selectable list + confirm for admins).
- `/swipe` implements Tinder mode per §7: card stack with trailer embed and
  screenshot gallery, touch-drag + arrow keys + buttons, session likes kept
  client-side, review screen with cast steppers calling `castPoints`.
- Acceptance: §11 round scenarios reflected in UI; the §11 integration
  scenario works manually via seeded users.

### T7 — Finished, backlog & settings (routes `/finished`, `/backlog`,
`/settings`)
- Finished list + stats header (§7), rating controls; backlog ranked list
  with score bars + sort toggle + cast steppers/nope toggles (T2 fns) +
  add-game link; settings page (name, logout, admin invite management
  consuming T3's functions).
- Acceptance: pages render; rating upsert tested; invite link lifecycle tested.

### T8 — Polish & deployment (after T1–T7 merged)
- Empty states, error toasts, pending states, mobile nav check, favicon,
  `systemd` unit file + `docs/DEPLOY.md` (build, `tailscale funnel 443 on`,
  backups = copy `data/`, `SETUP_INVITE_TOKEN` bootstrap), README with a
  one-paragraph product pitch and screenshot placeholder.
- Acceptance: fresh clone → `.env` → `pnpm i && db:migrate && build && start`
  works following DEPLOY.md alone.

### T9 — Integration & e2e (final, single agent)
- Playwright smoke suite (§11 integration scenario) against built app with
  seeded/fixture data; fix or file every failure found; final `typecheck &&
  test && build` gate; update this document's §14 noting deviations
  discovered during implementation.

**T4/T5 shared-surface contract:** the game edit pages are owned by T4,
which builds them with a `<ScreenshotSection />` placeholder; T5's dropzone
component (contract: props `{ gameId: string; editable: boolean }`) drops
into that slot, and T5 owns the `/media/*` route and upload pipeline.

---

## 13. Deployment summary

- Runtime: Node 22, `pnpm build` → Nitro node-server preset, systemd unit
  (template in T8), app listens on `127.0.0.1:3000`.
- Exposure: machine joins tailnet → `tailscale funnel 443 on` proxies public
  HTTPS to localhost:3000. If public reachability is ever unwanted:
  `tailscale serve` instead — no app change.
- State: everything under `DATA_DIR` (default `./data`): `app.db` +
  `media/`. Backup = copy the dir. Restore = copy it back.
- Secrets: `SESSION_SECRET` (required), `SETUP_INVITE_TOKEN` (optional
  bootstrap, §5.1). No other env.
- First boot: join via setup token → you are admin → create invite links for
  the group.

## 14. Implementation status

All packages T0–T8 are implemented and merged: 175 unit tests, `pnpm typecheck`,
`pnpm build` green; the §11 integration scenario is automated as a Playwright
smoke suite (`tests/e2e/`, `pnpm test:e2e`, 7 tests) that boots the **built**
server on a throwaway `DATA_DIR` and drives it as a real browser (two contexts:
admin + member). Deviations from this document discovered during the build:

**Server / data layer**

- A `service.ts` layer exists in `src/server/voting/` (pure logic between
  `fns.ts` and `rounds.ts`/`engine.ts`); the §9 tree does not show it.
- `uncastPoint` server function added (§8 table lists only `revokePoints`):
  the cast stepper's −1 button works per game without needing a `castId`.
- `uploadScreenshots` (§8) receives the multipart `FormData` directly; its
  "validator" is a FormData type-guard rather than a Zod schema.
- Empty-input server functions are called both with `{ data: {} }` and with no
  argument across routes; both call styles work on @tanstack/react-start 1.170.3.
- `drizzle-orm` is pinned to 0.45.4 with `patches/drizzle-orm@0.45.4.patch`
  adding a `boolean()` helper used by migrations; the patch must be ported when
  upgrading drizzle-orm.
- The Nitro plugin path in `vite.config.ts` is relative (`./src/server/auth/bootstrap.ts`).
- `pnpm start` loads `.env` via node's `--env-file-if-exists=.env` (§13 says
  "no other env" — `COOKIE_SECURE`, `PUBLIC_URL`, `DATA_DIR`, `PORT`,
  `SETUP_INVITE_TOKEN`, `SESSION_SECRET` are read).
- The setup invite link is logged at boot **and** lazily re-logged by
  `getJoinStatus`/`validateInviteToken` (with a `globalThis` dedupe) in case the
  boot log scrolled away; setup tokens show in the admin invite list with a
  `setup` tag.
- `src/server/db/seed.ts` additionally creates one active demo invite token and
  prints a **demo invite link** after seeding. Without it a seeded database had
  no login path at all (users exist, so the §5.1 setup bootstrap refuses to
  run); joining via the demo link creates a regular member — the seeded admin
  remains "Alex".
- `src/server/auth/session.ts` honors env `COOKIE_SECURE` (default `true`,
  §5.2): `COOKIE_SECURE=false` sets/clears the session cookie without `Secure`
  so login works over plain `http://<lan-ip>:3000` on a trusted home network.
  Invalid values refuse to boot with a clear error.

**UI**

- `NextStandingsList` normalizes score bars against the standings maximum;
  the swipe card and game detail pages scale each bar to that game's own score
  instead (§7 "relative to the top-scored backlog game" holds on `/`, `/backlog`
  and `/next`).
- `SwipeCardStage` suppresses native `dragstart` on the card. Desktop drags
  starting on the title link (or selected text) used to trigger HTML5
  drag-and-drop, which swallowed the subsequent pointer events so the swipe
  never registered — found by the Playwright drag test.
- `GamesLifecycleActions` no longer renders post-mutation success messages
  ("Game started. Have fun!" / "Game finished…"): `router.invalidate()` swaps
  the card (chosen→playing→finished) and unmounts the component before the
  message could ever paint; the dashboard/pick-screen state changes are the
  feedback.

**Testing**

- Playwright lives in `tests/e2e/` (`smoke.spec.ts` + `global-setup.ts` /
  `global-teardown.ts`), not `e2e/`; the global setup spawns
  `.output/server/index.mjs` itself (fresh temp `DATA_DIR`, generated
  `SESSION_SECRET`, `COOKIE_SECURE=false`, port 4173, setup link parsed from
  the boot log) instead of Playwright's `webServer`, and the teardown kills the
  server and deletes the temp dir. `vitest.config.ts` excludes `tests/e2e/**`.
- The e2e suite covers: setup-link admin join (and asserts the session cookie
  is httpOnly + non-Secure when `COOKIE_SECURE=false`), admin invite → member
  join, game creation with trailer URL + screenshot upload via the edit page
  (incl. form validation UX), casting on `/backlog` + `/next` with score-bar
  updates, two-user nope blocking with badges, swipe mode via buttons **and**
  desktop pointer-drag, review-screen casting with budget update, forced
  "Pick now" → frozen standings → pre-selected top-eligible radio → member
  waiting state → confirm → dashboard chosen card, start playing → finish with
  stars → `/finished` stats → new picking round.

**RAWG autofill & member pitches (post-T9 additions)**

- Migration `0001_modern_harrier`: `pitches` table + `games.rawgId` (§4).
- `src/server/rawg/` domain: RAWG search client + `searchGamesExternal`
  server function; key from env `RAWG_API_KEY` (optional — when unset the
  add-game page shows a "search disabled, add manually" hint and manual entry
  works as before). The key is never exposed to the client.
- Add-game flow (`/games/new`): RAWG search section prefills title/platform;
  the selected match's `rawgId` + up to 6 screenshot URLs are submitted with
  the create form and imported server-side via `importGameScreenshotsFromUrls`
  (§6.2). The pitch field stays central and manual.
- `GameDetail` gained `pitches` and `createdById` (the id behind the existing
  `createdBy` display name); unit tests grew to 205 across 23 files.

