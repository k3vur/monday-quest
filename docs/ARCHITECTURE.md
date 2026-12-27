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
  The add form can use the **RAWG** database (https://rawg.io): search a title,
  pick the match, and the server imports cover art plus screenshots through its
  WebP pipeline using only the numeric `rawgId` (`RAWG_API_KEY` env, optional —
  manual game entry always works without it). Manual image uploads, multipart
  screenshot RPCs, and browser-supplied screenshot URLs are not supported.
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
| Images       | Server-side RAWG import → Sharp → resized WebP under `data/media/`; no manual uploads or client image URLs |
| Auth         | Invite-token join → 30-day signed session cookie (JWT, jose) with per-user session-version revocation |
| Hosting      | Single Node process; production Docker publishes loopback only and uses Tailscale Serve/Funnel |
| HTTP hardening | 1 MiB body cap, security headers, bounded in-memory rate limits, app-level game/media quotas |
| Package mgr  | pnpm |
| Tests        | Vitest unit tests per module; Playwright smoke suite at the end |

---

## 3. Domain model

### 3.1 Game lifecycle

```
backlog ──(confirm pick)──▶ chosen ──(start playing)──▶ playing ──(finish)──▶ finished
```

- Exactly **one** game is `playing` at a time, enforced by `startPlaying` in an
  immediate SQLite transaction (not merely by the UI).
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
  1–5 rating (upsert). The game update, rating, and automatic round close are
  one immediate transaction. **Then and only then** the round closes and enters
  `picking` (§3.2) — but only if **no game is currently `chosen`** (a pending
  chosen game from a forced pick stays; the current round then keeps running
  for the pick *after* it).
- `startPlaying(gameId)` — chosen → playing, sets `startedAt`. Any member. An
  immediate transaction rejects the transition if another game is playing.
- `rateGame(gameId, stars)` — rate finished games anytime (upsert).
- **Member** (everyone): add/edit games (open to all), import RAWG images when
  adding a game, delete their own imported media, add/edit/delete their own
  pitch on games they did not suggest, cast/revoke points, flag/unflag,
  start/finish, rate.
- **Admin** (first user): additionally "pick now" (forced close) and
  **confirming the pick** — accepting the pre-selected top game or choosing
  any backlog game instead; plus create/clear invite tokens, delete any
  screenshot, delete games. Casting votes is open to everyone; the pick
  role exists so the group's vote is always actionable, never stuck.

---

## 4. Data model

Drizzle schema. **`src/server/db/schema.ts` is authoritative**; the principal
tables and fields are summarized here. Migrations are generated from that file,
never hand-written.

```ts
import { sqliteTable, text, integer, boolean, primaryKey, index, uniqueIndex } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(), // nanoid
  name: text("name").notNull(),
  isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
  sessionVersion: integer("session_version").notNull().default(0),
  inviteTokenId: text("invite_token_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const inviteTokens = sqliteTable("invite_tokens", {
  id: text("id").primaryKey(), // nanoid; the token itself
  createdBy: text("created_by").notNull(),
  usedBy: text("used_by"),
  // when set, the link re-logs-in this existing user instead of creating a new one
  reservedFor: text("reserved_for"),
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
  rawgId: integer("rawg_id"), // external id used for server-side image import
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

- All timestamps are `timestamp_ms` integers; database ids are nanoids generated
  in app code (`nanoid` package), while media filenames use ULIDs. Carried casts
  keep their original `castAt`.
- `users.sessionVersion` starts at 0. Logout and successful reserved re-invites
  increment it; JWTs carry the same value as `sv`, and resolution requires an
  exact match.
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
   used, set session cookie, redirect to `/`. Names are unique
   case-insensitively — joining with a name that already exists is rejected
   ("ask an admin for a re-invite link") so a plain invite can never take
   over an existing account.

**Re-invite links**: an admin can mint an invite with `reserved_for = userId`
("Re-invite a member" in `/settings`). Opening it shows a read-only
"welcome back, <name>" form; submitting signs that existing user back in
(fresh session cookie, no new user row), increments that user's
`sessionVersion`, and marks the link used. Older cookies for the member stop
resolving immediately. Re-invites are single-use and expire like plain invites.

Env `SETUP_INVITE_TOKEN` (optional, at least 32 random characters): if set and
no users exist, its value acts as the bootstrap invite for the first admin and
any stale generated setup file is removed. If unset and no users exist, boot
generates a 48-character, 24-hour token and writes its link to
`DATA_DIR/setup-invite.txt` using an atomic no-follow replacement with mode
`0600`. The token is never logged. Successful join removes the file; restarting
before setup rewrites a lost file or replaces an expired generated token.
Public invite GET endpoints never run setup bootstrap. Setup initialization
errors fail the boot. Once any user exists, setup-created rows are rejected;
boot deletes stale unused setup rows and the first successful join deletes the
others in the same immediate transaction. Boot validates `COOKIE_SECURE` before
setup initialization. Setup-file cleanup precedes cookie issuance. If cookie
issuance fails after the join commits, the consumed link is not retried and the
account is not rolled back. Other members request a new reserved admin
re-invite; an admin join automatically creates a fresh single-use reserved link
for the same admin, returns it to that join client, and writes a best-effort
mode-`0600` copy to `DATA_DIR/admin-recovery-invite.txt`. Successful admin
sign-in removes that recovery file.

### 5.2 Sessions

- JWT (HS256) via `jose`, payload `{ sub: userId, name, sv: sessionVersion }`,
  expiry 30 days, signed with env `SESSION_SECRET` (required, minimum 32 UTF-8
  bytes; app refuses to boot without it).
- Cookie: `gb_session`, `httpOnly`, `secure`, `sameSite=lax`, `/` path.
- `Secure` is on by default; env `COOKIE_SECURE=false` sets the session cookie
  without `Secure` only as an escape hatch for trusted home-network `http://`
  LAN testing. Production uses `true`. Any other nonempty value refuses boot
  during auth configuration validation, before setup initialization.
- Session resolution loads the current DB user and requires the JWT `sv` to
  equal `users.sessionVersion`. Logout and successful reserved re-invites
  increment the row version, revoking older cookies. Name changes issue a fresh
  cookie at the same version.
- Legacy JWTs without `sv` are rejected unless `LEGACY_SESSION_GRACE_UNTIL` is
  set to a valid ISO timestamp, the user is still at version 0, and the current
  time is before that expiry. This is a time-bounded rollout mechanism, not a
  permanent compatibility path; remove it after every member re-authenticates.
- A `requireSession()` server helper returns the current user or throws an
  HTTP 401; `getSession()` returns nullable. All data-touching server
  functions call `requireSession()` first.
- Logout: increment session version, clear cookie → redirect to `/join`.
- Unauthenticated visitors hitting any page → redirect to `/join` (which shows
  "ask the group for an invite link").

No password reset, no email, no OAuth. Signed-out members get back in via an
admin-issued reserved re-invite; if `SESSION_SECRET` rotates, everyone needs a
new re-invite. Keep an offline reserved admin link: if no admin session or
reserved link remains, the web UI has no recovery path.

---

## 6. Media

### 6.1 Trailer

- Form field accepts any YouTube URL (watch, youtu.be, shorts, embed). Parse
  with a strict regex set and store only the 11-char video id in
  `games.trailerYoutubeId`. Invalid input → Zod error.
- Render as `iframe` pointing at `https://www.youtube-nocookie.com/embed/<id>`,
  `allowfullscreen`, 16:9, lazy-loaded with a click-to-play poster.

### 6.2 Screenshots

- There is **no upload UI, multipart screenshot RPC, or `screenshotUrls`
  input**. The create-game schema accepts only an optional numeric `rawgId`;
  unknown legacy URL fields are stripped and cannot trigger fetching. Manual
  game entry remains available and simply has no imported images.
- When `rawgId` is present, the server fetches the fixed RAWG detail endpoint
  itself. It considers `background_image` plus `short_screenshots`, deduplicated
  and capped at 6, cover first. Only HTTPS `media.rawg.io` URLs without
  credentials/custom ports are accepted; redirects are rejected, DNS results
  are checked against private/special-use addresses, JSON responses have an
  8-second timeout/1 MiB cap, and image responses have a 10-second
  timeout/15 MiB streaming cap. The RAWG key never reaches the browser.
- Each valid image goes through Sharp: `rotate()` (EXIF), resize `fit: "inside"`,
  max 1600×1600, WebP quality 80 → `data/media/<gameId>/<ulid>.webp`; thumbnail:
  max 480×480, WebP quality 70 → same dir, suffix `<ulid>_t.webp`. A
  `screenshots` row stores the filename. `games.coverUrl` stays null; the first
  imported image supplies the cover thumbnail.
- Imports are serialized in the current process. The absolute per-game row cap
  is 30 and is rechecked in an immediate SQLite insert transaction. A 1 GiB
  total-media check counts full images and thumbnails on disk. This quota is
  app-level and same-process, not a cross-process lock or physical disk quota;
  production runs one Node process and should also set an OS volume quota or
  alerting. The total game cap is 1000, checked in an immediate transaction.
- Import is best-effort: failed fetches/decodes are skipped and import failure
  does not roll back a newly created game. The server logs only game/RAWG ids,
  never URLs, keys, sensitive paths, or the original error. Trailers stay manual
  YouTube links.
- Serving: authenticated route `GET /media/$gameId/$file` requires a matching
  screenshot row and streams from `data/media/` with **path traversal guard**
  (resolve + prefix check), `Content-Type: image/webp`,
  `Cache-Control: private, max-age=86400`. Files are not in a public static
  dir — funnel URLs must not leak media, including orphaned files.
- Deletion: importer or admin; game deletion also removes pitches. Imports and
  game/screenshot deletion share `runMediaExclusive`, and imports recheck game
  existence inside their insert transaction. Files are removed before DB rows
  so failures leave a retryable operation rather than untracked files.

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
| `/games/new`, `/games/$id/edit` | Create/edit form: title*, platform, min/max players, pitch (textarea), trailer URL. Create also offers RAWG search; edit has no manual upload zone. |
| `/games/$id` | **Pitch page**: title, status badge, platform/players, trailer embed, screenshot gallery (lightbox optional, thumbs → full file), pitch text, cast/revoke stepper, nope toggle, score, "who cast points here" list (name + points), ratings if finished. |
| `/next` | **The vote for the next game** (the always-open round): ranked voted backlog games with score bars and cast steppers; blocked games with badge; header "closes when we finish `<playing game>`" or, when idle, "we're between games — points count toward the next pick"; admin-only "Pick now" button (with confirm). **Picking state** (after close): everyone sees the frozen standings with scores and flags; admins see a selectable list with the top eligible game pre-selected (blocked games selectable but warned) and a "Confirm next game" button. |
| `/swipe` | **Tinder mode**: full-screen card per unswiped backlog game — cover/screenshots (tap-through gallery), trailer embed (click-to-play), title, platform, pitch, current score. Right swipe (or → / like button) = like, left = pass; mobile touch-drag and arrow keys. Progress counter ("7 / 23"). **End of deck — or "Done" anytime — shows a review screen of liked games** with a cast stepper each and my remaining budget; assigning points uses the normal cast rules. Liking alone never votes. Empty deck → "you've seen every backlog game" + "Start over" (clears my swipes). |
| `/finished` | List of finished games with dates played, per-game average stars, my rating control. Header stats: games finished, avg rating, total playing days (Σ finished−started). |
| `/settings` | My name (editable), logout. Admin: member list, invite + reserved re-invite management (create → copyable link, used/expired state, clear expired). |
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

Data functions Zod-validate input, require a session/admin through
`withSession`/`withAdmin`, and return typed data. Only the explicit
join/invite-lookup functions are public; they have bounded per-IP rate limits
and generic invite errors. Naming: `src/server/<domain>/fns.ts`, exported as
`createServerFn` results. Invite creation, RAWG search, and game creation also
have bounded per-user token buckets. Limiters are per-process and return 429
with `Retry-After`.

| Function | Domain | Input → Output |
|----------|--------|----------------|
| `joinWithInvite` | auth | `{ token, name }` → `{ ok, redirect }` (sets cookie) |
| `logout` | auth | `{}` → clears cookie |
| `getMe` | auth | `{}` → `{ id, name, isAdmin, unspentPoints }` |
| `updateMyName` | auth | `{ name }` → `{}` |
| `createInviteToken` | auth | `{}` (admin) → `{ token }` |
| `createReInviteToken` | auth | `{ userId }` (admin) → `{ token }` (reserved link that re-logs-in that member) |
| `listMembers` | auth | `{}` (admin) → `{ id, name, isAdmin }[]` |
| `listInviteTokens` | auth | `{}` (admin) → token rows |
| `clearExpiredTokens` | auth | `{}` (admin) → `{}` |
| `listGames` | games | `{ status }` → `GameSummary[]` (with score + my points + flag state) |
| `getGame` | games | `{ id }` → full detail incl. screenshots, casters, my casts, flags, ratings |
| `createGame` | games | game form + optional numeric `rawgId` → `{ id }` (server-side RAWG import is best-effort; no client image URLs) |
| `updateGame` | games | `{ id, ...form }` → `{}` |
| `searchGamesExternal` | rawg | `{ query }` → RAWG match list (id, title, cover, platforms); requires `RAWG_API_KEY` |
| `addPitch` | games | `{ gameId, text }` → `{ id }` (non-creators, one per member per game) |
| `editPitch` | games | `{ id, text }` → `{}` (own pitch only) |
| `deletePitch` | games | `{ id }` → `{}` (own pitch or admin) |
| `deleteGame` | games | `{ id }` (admin) → `{}` (also deletes media files) |
| `listScreenshots` | media | `{ gameId }` → screenshot rows |
| `deleteScreenshot` | media | `{ id }` → `{}` (importer or admin) |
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
├── .env.example                # secret/setup/data/port/cookie/RAWG/proxy/legacy-grace env
├── src/
│   ├── routes/                # TanStack Start file routes (one dir per page)
│   ├── components/            # shared UI (GameCard, ScoreBar, CastStepper,
│   │                          #  NopeToggle, Nav, ScreenshotGallery,
│   │                          #  TrailerEmbed, StatusBadge, ...)
│   ├── lib/                   # shared, dependency-light
│   │   ├── config.ts          # authoritative tunables, quotas, rate limits + env parsing
│   │   ├── ids.ts             # newId() = nanoid; newSetupToken() = 48 chars
│   │   ├── rateLimit.ts       # pure bounded token bucket
│   │   └── types.ts           # DTO types used by routes
│   └── server/
│       ├── db/                # schema.ts (§4), client.ts, migrate.ts, seed.ts
│       ├── auth/              # session.ts, invites.ts, setup/invite files, fns.ts
│       ├── voting/            # engine.ts (pure), rounds.ts, service.ts, fns.ts
│       ├── games/             # service.ts, schemas.ts, fns.ts
│       ├── media/             # images.ts (Sharp + YouTube), RAWG import service, fns.ts
│       ├── rawg/              # fixed-endpoint search/detail/image client, fns.ts
│       ├── entry.ts           # request-body cap + loopback-only proxy trust
│       └── rateLimit.ts       # request/user rate-limit wiring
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

## 10. Shared files (imported by everyone)

**`src/lib/config.ts` is the only authoritative source for domain constants**;
do not duplicate or hardcode their values elsewhere. It currently defines:

- Voting: budget 10, per-game cap 5, halved carryover, 2-flag member limit and
  2-flag block threshold; invite TTL 7 days and session TTL 30 days.
- Media/import: 30 screenshot rows per game, 15 MiB per imported source image,
  6 RAWG images considered per import, 1 MiB RAWG JSON responses, 1 MiB HTTP
  request bodies, 1 GiB app-level total media, and 1000 total games.
- Auth/setup: minimum 32-byte session secret, minimum 32-character env setup
  token, and 48-character generated setup tokens.
- Bounded token-bucket capacities/refill rates for join, invite lookup/create,
  RAWG search, and game creation.
- `dataDir()`, `sessionSecret()` (UTF-8 byte length), and
  `legacySessionGraceUntil()` (explicit ISO expiry or null).

`src/lib/rateLimit.ts` contains the pure bounded token-bucket implementation;
`src/server/rateLimit.ts` wires request IP/user keys and HTTP 429 errors.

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
  createdBy: string; createdById: string;
  screenshots: { id: string; url: string; thumbUrl: string; caption: string }[];
  casters: { userId: string; name: string; points: number }[];
  myCasts: { id: string; points: number; castAt: string }[];
  flaggers: string[]; // user names, in flag order
  ratings: { average: number; mine: number | null; count: number };
  pitches: { id: string; text: string; authorName: string; mine: boolean; createdAt: string }[];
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
- **Auth:** valid/used/expired token; first user becomes admin; generated/env
  setup bootstrap and protected invite files; session cookie round-trip;
  session-version revocation, re-invite invalidation, and explicit legacy-grace
  acceptance/expiry; 401s and rate-limit metadata.
- **Media:** YouTube id extraction (watch/short/youtu.be/embed/invalid);
  Sharp pipeline on a fixture image (size, format, thumb, EXIF rotation);
  path traversal rejection (`../`, absolute, encoded); fixed-host RAWG URL/DNS
  validation, streaming byte limits, server-side `rawgId` import, per-game cap,
  and media quota cleanup. No manual-upload or client-URL import path exists.
- **Games service:** status transitions; `startPlaying` only from `chosen`;
  `finishGame` only from `playing`; rating upsert; delete cascades files.
- **Integration smoke:** Playwright runs against the built server with a fresh
  temp `DATA_DIR`, reads the setup file (and asserts the token is absent from
  logs), joins admin/member, checks reserved re-invite and logout revocation,
  creates games without file inputs, and probes security headers, cross-origin
  RPC rejection, body limits, and rate limiting. Detailed domain behavior stays
  in unit tests rather than making the smoke suite brittle.

Use an in-memory or temp-file SQLite per test (`new Database(":memory:")` via
Drizzle). Round-close logic is transactional: a failed close must leave no
partial state.

---

## 12. Work packages (for parallel subagents)

**Historical original implementation plan.** The phases below are retained for
context only. Where they mention manual uploads, log-based setup, 90-day
sessions, client screenshot URLs, or older fixed files, the current contracts in
§§1–11 and 13–14 and the actual source take precedence; do not implement those
superseded instructions.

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

- Runtime: Node 22, `pnpm build` → Nitro node server. Production Docker runs one
  non-root Node process and publishes only `127.0.0.1:3000:3000`. A manual Node
  process listens on all interfaces by default and needs firewall/proxy limits.
- Exposure: configure Tailscale Serve/Funnel to forward HTTPS 443 to
  `http://127.0.0.1:3000` and verify `tailscale serve status` shows that exact
  target. Production sets `TRUST_PROXY=true`; forwarded IPs are trusted only
  from loopback. Leave it false for direct clients.
- State: everything under `DATA_DIR` (default `./data`, production `/data`):
  `app.db` + WAL files, `media/`, and protected `setup-invite.txt` /
  `demo-invite.txt` when applicable. Back up while stopped; backups and unclaimed
  invite files are secrets.
- Env: `SESSION_SECRET` (required, ≥32 bytes), optional `SETUP_INVITE_TOKEN`
  (≥32 random characters), `RAWG_API_KEY`, `DATA_DIR`, `PORT`, `COOKIE_SECURE`,
  `PUBLIC_URL`, `TRUST_PROXY`, and temporary `LEGACY_SESSION_GRACE_UNTIL`.
- First boot: read the mode-`0600` setup file (never the logs) → first user
  becomes admin → create invite/reserved re-invite links for the group.
- HTTP hardening: 1 MiB request-body cap, security headers, same-origin RPC
  protection, and bounded per-process rate limits. CSP allowlists required
  RAWG/YouTube content but still permits inline scripts/styles; it is not a
  nonce-based strict CSP.
- Outbound integrations: fixed RAWG API/media endpoints server-side and
  allowlisted YouTube embeds/posters client-side. No client-selected import URL.

## 14. Implementation status

The current tree includes the reserved re-invite and case-insensitive duplicate
name work (`invite_tokens.reserved_for`, migration `0002`) and the public
deployment hardening change (migration `0003` adds `users.session_version`).
The following decisions are current and supersede the historical plan in §12:

**RAWG-only media**

- Manual screenshot upload, multipart parsing, upload RPCs, and all client
  `screenshotUrls` inputs are removed. Create-game input carries only
  `rawgId`; legacy unknown fields are stripped by Zod.
- RAWG detail metadata and images are fetched server-side from fixed endpoints.
  Image URLs are restricted to HTTPS `media.rawg.io`, with DNS safety checks,
  redirect rejection, timeouts, and streaming byte limits. Sharp still produces
  authenticated local WebP images/thumbnails; importer/admin deletion remains.
- Game/media caps, a same-process import queue, immediate cap-check transactions,
  and sanitized best-effort import error logging are implemented. One-playing
  enforcement and finish/rating/round-close are atomic; imports and deletion
  are serialized, with files-first retryable deletion and matching-row media
  serving. The 1 GiB media check is not a physical or cross-process quota; use
  one process and an OS volume quota/alerting backstop.

**Auth and setup**

- Sessions last 30 days and carry `sv`; resolution compares it with
  `users.session_version`. Logout and successful reserved re-invites increment
  the version and revoke older cookies. Legacy tokens without `sv` require the
  explicit, expiring `LEGACY_SESSION_GRACE_UNTIL` window at user version 0.
- Generated setup tokens are 48 characters and valid for 24 hours. Setup,
  admin-recovery, and demo links are written atomically with no-follow/mode
  `0600` to files under `DATA_DIR`, never logs. Public invite GETs do not
  bootstrap setup; boot errors fail fast, including invalid `COOKIE_SECURE`
  before setup initialization. Env setup configuration removes stale generated
  setup files. Admin cookie failure creates a new reserved recovery link rather
  than retrying the consumed link or stranding the first admin.
- Keep an offline reserved admin re-invite. If no admin session or reserved link
  remains, the web UI has no recovery path. Rolling back to a pre-session-version
  image also rolls back revocation enforcement; rotate the secret after a
  security incident instead of relying on old-image rollback.

**HTTP and abuse controls**

- `src/server/entry.ts` configures the request-body cap and loopback-only proxy
  trust. `vite.config.ts` adds security headers and the custom server entry.
- Join/invite lookup, invite creation, RAWG search, and game creation use
  bounded in-memory token buckets. These limits and the import queue reset on
  restart and are not distributed across processes.
- `drizzle-orm` remains pinned at 0.45.4 with its pnpm patch; `nitro` remains a
  3.0 release candidate. Recheck both during upgrades.

**Verification gate**

Do not deploy this change until typecheck, unit tests, production build, the
Playwright suite, built-server security probes (413, 429 + `Retry-After`, 403,
headers/CSP hydration, proxy IP handling, setup-token log absence, and legacy
JWT behavior), and the production dependency audit all pass. The smoke suite
uses a throwaway `DATA_DIR` and fixed port 4173; behavior coverage belongs in
unit tests. Record the actual results with the change rather than relying on
counts from older revisions.
