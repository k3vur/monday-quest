# games-backlog — Architecture & Design Document

A small invite-only web app for a gaming group, hosted on Cloudflare Workers:
maintain a persistent backlog of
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
  Games are added **only through the RAWG database** (https://rawg.io): search a
  title, pick the match, and the server imports cover art plus screenshots
  through its WebP pipeline using only the numeric `rawgId` (`RAWG_API_KEY` env
  required — without it no games can be added). The only other user input at
  add time is an optional pitch. Manual image uploads, multipart screenshot
  RPCs, and browser-supplied screenshot URLs are not supported.
- There is exactly **one vote, always running**: the vote for the *next* game.
  A voting round opens fresh as soon as a pick is made, and every member
  marks backlog games **Like** (unlimited, +1) or **Love** (2 per round, +2
  each), changeable anytime until the round closes.
- **Picking is admin-triggered, not tied to a lifecycle event:** the round's
  only close is the admin's **"Pick now"**, which freezes voting into a pick
  screen that shows the final standings with the **top-scored eligible game
  pre-selected** — one click accepts the group's vote, or the admin can
  override with any other backlog game. Finishing a game does not close
  anything; the vote keeps running.
- **Backlog memory (heat):** when a pick is confirmed, every non-winning
  backlog game keeps **half its frozen score as heat** (`games.heat`, shown
  as "+N past") and fades each round. Games people keep voting on stay
  warm; unloved games cool off and quietly leave the conversation. Nobody
  ever has to curate the backlog.
- **Member pitches:** the game's suggester writes the game's own pitch (the
  classic "pitch" field), and every member — including the suggester — can add
  their own pitch for the game, one each, editable and deletable by its
  author. The detail page shows the suggester's pitch first, then everyone
  else's with names attached.
- **Nope flags:** each member can flag up to 2 games as "I really don't want
  to play this". Two flags keep a game from being the pre-selected pick;
  an admin can still override deliberately. Flags are visible
  with names attached — transparency is the feature.
- **Swipe mode:** a Tinder-style deck of backlog games — trailer and
  screenshots, four decisions per card: like (a like vote), pass (withdraws my
  vote), love (a love vote), nope (flag + withdraws my vote). Decisions apply
  immediately and leave exactly one state per game (like / love / noped /
  none); votes stay changeable on the vote page until the pick. Great for
  digesting a backlog that has grown for months.
- Finished games land on a stats page that summarizes the group's history
  (games finished, total playing days).

**Users.** ~5–10 friends. Everyone is an equal member; one admin exists for
invites, finishing the playing game, and an emergency "pick now" action.

**Non-goals (do not build).** Multi-group support, realtime websockets,
comment threads, match/session scheduling, calendar features, cloud storage,
email flows, mobile app stores (PWA is enough), internationalization, dark-mode
toggle frameworks (ship dark-only, see §7).

---

## 2. Fixed decisions

| Topic        | Decision |
|--------------|----------|
| Voting model | One always-open round per playthrough; members mark games like (unlimited, +1) or love (2 per round, +2); non-winning games keep half their frozen score as heat into the next round; the only close is the admin's forced "Pick now", then the admin confirms the pick with the top game pre-selected |
| Nope flags   | Max 2 active per member; ≥2 flags block a game from winning; visible with names |
| Stack        | TanStack Start (TypeScript, file-based routes, server functions, Nitro) |
| Database     | Dual driver via env `DB_DRIVER`: better-sqlite3 + Drizzle for local dev, tests, and e2e (single file `data/app.db`), Cloudflare D1 (binding `DB`) for Workers; both expose the same async Drizzle surface, `runBatch` for atomic multi-statement writes |
| Styling      | Tailwind CSS v4, dark theme, no component library |
| Validation   | Zod, shared schemas |
| Images       | Server-side RAWG import → original bytes stored as-is (no Sharp, no re-encode, no thumbnails): `DATA_DIR/media/<gameId>/` on sqlite, R2 binding `MEDIA` on Workers; no manual uploads or client image URLs |
| Auth         | Invite-token join → 30-day signed session cookie (JWT, jose) with per-user session-version revocation |
| Hosting      | Cloudflare Workers with D1 + R2 in production (`DB_DRIVER=d1`, root `wrangler.jsonc`, deployed by GitHub Actions on push to `main`); the same code runs locally on the sqlite driver for dev, tests, and e2e |
| HTTP hardening | 1 MiB body cap, security headers, bounded rate limits (in-memory per-process; durable fixed windows for public endpoints on the d1 driver), app-level game/media quotas |
| Package mgr  | pnpm |
| Tests        | Vitest unit tests per module; Playwright smoke suite at the end |

---

## 3. Domain model

### 3.1 Game lifecycle

```
backlog ──(confirm pick: starts the game)──▶ playing ──(finish)──▶ finished
```

- There is no separate "chosen" step: confirming the pick moves the game
  straight `backlog → playing` in its runBatch (`status: "playing"`,
  `startedAt` + `decidedAt` set to now). `startedAt` is the pick
  confirmation, so "total playing days" measures from the confirm, not from
  a separate start action.
- Exactly **one** game is `playing` at a time, enforced by `confirmPick`'s
  guarded round claim (it additionally requires `NOT EXISTS (a playing
  game)` and rejects with "Another game is already playing. Finish it before
  picking the next game."), backed by the `games_single_playing_idx` partial
  unique index (migration 0006) on the game write — and not merely by the
  UI.
- After `finishGame` no game is playing until the admin confirms the pick —
  but the round stays **open**: "between games" means the vote keeps
  running, not that casting is paused.
- `finished` games never re-enter the backlog (v1; replay is a non-goal).
- Point casting and flagging only apply to `backlog` games.

### 3.2 Voting rounds and the pick

A **round** is the vote for the next game. There is never a concept of
"scheduling a vote" — the vote for the next game is always running. The
round's **close** and the **pick** are two separate steps:

**Round lifecycle:**

- **Open:** members mark backlog games like or love (§3.4). Voting is
  allowed only while a round is open.
- **Close, forced (the only close):** an admin presses **"Pick now"** only
  while no game is playing (between games) — used when the group is ready to
  pick the next game. If a game is playing the server rejects the forced
  close with "Another game is already playing. Finish it before picking the
  next game." (`forceCloseRoundFor`). Closing only **freezes** the round:
  scores are snapshotted to `standingsJson` (per game: score, flag count and
  the vote components — loves, oks, heat — sorted by score desc, ties by
  earlier `createdAt`), and the round enters
  status `picking` with `closedReason = "forced"`. No votes change yet,
  voting is disabled. The close is `closeOpenRound(db, { reason,
  triggeredBy? })` — an idempotent freeze-then-snapshot close: the guarded
  status flip (one UPDATE ... WHERE status='open') blocks concurrent voting,
  so the snapshot reads that follow are stable. The pick confirm is still
  rejected until the current game finishes (see the confirm guard below);
  that guard also covers legacy rounds frozen while a game was still playing,
  but the forced close can no longer create that state.
- **A finish does not close the round:** `finishGame` never touches the
  round. After a finish the round stays open, voting continues, and the
  dashboard emphasizes voting — strongest for members who haven't used
  their loves yet this round (§7).
- **Picking:** the pick screen shows the frozen standings to everyone; the
  admin sees them as a selectable list with the **top-scored eligible game
  pre-selected** (eligible = flag count < `NOPE_BLOCK_THRESHOLD`). One click
  confirms the pre-selection — accepting the default exactly implements
  "most votes wins" — or the admin selects **any other backlog game**
  (blocked ones included, shown with a warning) and confirms that instead.
  The vote is advisory input for the admin, not a lock-in. If the backlog is
  empty at picking time, the screen says so; the admin confirms as soon as
  a game has been added.
- **Confirm pick (`confirmPick`, admin):** the selected game moves straight
  to `playing` (`startedAt` and `decidedAt` set to now — the confirm starts
  the game) and its heat resets to 0; every other standing backlog game
  gets `heat = floor(frozenScore / HEAT_DIVISOR)` (its standings score —
  loves, oks and previous heat summed — so a strong runner-up fades
  4 → 2 → 1 → 0 over rounds while a lone like leaves no warmth); all of the
  closed round's **votes are deleted** (the standings snapshot is the
  history); the round is `done`; a fresh round opens immediately
  (`ensureOpenRound`) and love slots reset, so voting for the round **after**
  the new game resumes right away. Implementation: a
  guarded claim first moves the round `picking → done` (UPDATE ... WHERE
  status='picking' AND the game is still `backlog` AND NOT EXISTS (a playing
  game)); if the guard loses because a game is playing, the confirm is
  rejected with "Another game is already playing. Finish it before picking
  the next game." Then the game-start update, the per-game heat updates and
  the vote deletion run as one `runBatch` scoped to the frozen round id.
  Games added while picking are absent from the snapshot and keep their
  heat untouched.
- **Bootstrap:** the very first round is opened lazily — any attempt to read
  the round state or vote opens a round if none is open. There is no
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

### 3.4 Voting: like and love

- Each member marks each backlog game **Like** or **Love** — one vote level per
  member per game per round, changeable freely (re-clicking the pressed
  button removes the vote; switching level overwrites in place).
- **Naming:** members see the lower vote as **Like**; the stored value and
  code identifiers keep the legacy term `ok` (`votes.level` enum
  `"ok" | "love"`, the `oks` count fields, the `setVote` input) — a
  labels-only rename, no data migration.
- **Loves** are limited to `LOVE_LIMIT` (2) per member per round and worth
  `LOVE_WEIGHT` (2) points — the real signal. The counter ("N of 2 loves
  left") is computed, not banked; members joining mid-round get the full
  limit.
- **Likes** are unlimited and worth 1 point — the tie-breaker. With
  `LOVE_WEIGHT = 2`, a game liked by everyone can outvote a game loved by
  only two members (majority rules).
- A game's **score** = `LOVE_WEIGHT × loves + oks + heat` (§3.2). Loves and
  likes are exclusive per member: re-loving my loved game consumes nothing.
- Votes are only counted for the **current round** and only on backlog
  games; voting is rejected while a round is `picking`.

### 3.5 Status transitions & roles

- `finishGame(gameId)` — playing → finished, sets `finishedAt`. Admin only.
  A single guarded write that never touches the round (the round stays open,
  §3.2); returns `{}`. A crash mid-finish simply leaves the game playing —
  the write is retryable.
- **Member** (everyone): add/edit games (open to all), import RAWG images when
  adding a game, delete their own imported media, add/edit/delete their own
  pitch on any game (one per member per game), vote (like/love/remove), flag/unflag.
- **Admin** (first user): additionally finish the playing game, "pick now"
  (forced close), and
  **confirming the pick** — accepting the pre-selected top game or choosing
  any backlog game instead; the confirm **starts the game**. Plus
  create/clear invite tokens, delete any screenshot, delete games. Voting
  is open to everyone; the pick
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
  status: text("status", { enum: ["backlog", "playing", "finished"] })
    .notNull()
    .default("backlog"),
  pitch: text("pitch").notNull().default(""),
  trailerYoutubeId: text("trailer_youtube_id"),
  coverUrl: text("cover_url"),
  rawgId: integer("rawg_id"), // external id used for server-side image import
  rawgSlug: text("rawg_slug"), // RAWG web page slug (https://rawg.io/games/<slug>), for detail links
  startedAt: integer("started_at", { mode: "timestamp_ms" }),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
  // warmth carried from past rounds: floor(frozenScore / HEAT_DIVISOR) on
  // every pick confirm, reset when the game is picked
  heat: integer("heat").notNull().default(0),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
}, (t) => [
  // At most one game can be playing at a time (guarded writes also enforce it).
  uniqueIndex("games_single_playing_idx")
    .on(t.status)
    .where(sql`${t.status} = 'playing'`),
  // A RAWG game can only exist once in the library (guarded inserts also
  // enforce it); NULL rawg_id values are distinct, so legacy rows are unaffected.
  uniqueIndex("games_rawg_id_unique_idx").on(t.rawgId),
]);

export const screenshots = sqliteTable(
  "screenshots",
  {
    id: text("id").primaryKey(), // nanoid
    gameId: text("game_id").notNull(),
    filename: text("filename").notNull(), // "<ulid>.<ext>" under media/<gameId>/ (object key)
    // Content type + stored size of the media object (R2 on the workers
    // platform, DATA_DIR/media on the sqlite platform). Legacy rows imported
    // from a pre-workers database keep image/webp defaults.
    contentType: text("content_type").notNull().default("image/webp"),
    bytes: integer("bytes"),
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
  // standings snapshot at close: JSON array of
  // { gameId, score, flagCount, loves, oks, heat }
  // sorted by score desc (ties by earlier createdAt)
  standingsJson: text("standings_json"),
  winnerGameId: text("winner_game_id"), // set by confirmPick; "done" with a
  // null winner only occurs when the backlog was empty at picking time
  triggeredBy: text("triggered_by"), // admin id, for forced closes only
  openedAt: integer("opened_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  closedAt: integer("closed_at", { mode: "timestamp_ms" }),
}, (t) => [
  // At most one open round and one picking round at a time.
  uniqueIndex("rounds_singleton_idx")
    .on(t.status)
    .where(sql`${t.status} IN ('open', 'picking')`),
]);

export const votes = sqliteTable(
  "votes",
  {
    id: text("id").primaryKey(), // nanoid
    userId: text("user_id").notNull(),
    gameId: text("game_id").notNull(),
    roundId: text("round_id").notNull(),
    level: text("level", { enum: ["ok", "love"] }).notNull(),
    castAt: integer("cast_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    // one vote per member per game per round — level changes overwrite in place
    uniqueIndex("votes_member_game_round_idx").on(t.userId, t.gameId, t.roundId),
    index("votes_game_round_idx").on(t.gameId, t.roundId),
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

// Cross-instance app counters maintained transactionally with their related
// writes (e.g. total media bytes) — replaces same-process filesystem checks.
export const appCounters = sqliteTable("app_counters", {
  name: text("name").primaryKey(),
  value: integer("value").notNull().default(0),
});

// Fixed-window counters backing the public (unauthenticated) rate limits on
// the workers platform, where per-isolate in-memory buckets would multiply by
// the number of warm isolates. One row per (limiter, key, window).
export const rateWindows = sqliteTable(
  "rate_windows",
  {
    bucket: text("bucket").notNull(), // limiter name, e.g. "join"
    key: text("key").notNull(), // client ip
    windowStart: integer("window_start").notNull(), // epoch ms, window start
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.bucket, t.key, t.windowStart] })],
);
```

Notes:

- All timestamps are `timestamp_ms` integers; database ids are nanoids generated
  in app code (`nanoid` package), while media filenames use ULIDs.
  `screenshots.bytes` is `NULL` for legacy rows
  imported before migration 0004; they are not backfilled and contribute 0 to
  the media-bytes counter.
- Two singleton partial unique indexes back the guarded lifecycle writes:
  migration 0005 `rounds_singleton_idx` (at most one open **or** picking
  round) and migration 0006 `games_single_playing_idx` (at most one playing
  game). They are the database-side backstop behind the guarded UPDATEs in
  §3; migration 0004 added `app_counters`, `rate_windows`, and
  `screenshots.content_type` / `screenshots.bytes`.
- Migration 0010 drops `game_ratings` (game ratings are removed) and folds
  legacy `chosen` rows into the new flow: a `chosen` game with no playing
  game becomes `playing` (`startedAt` falls back to `decidedAt` when it was
  never started); any leftover `chosen` row that coexisted with a playing
  game returns to the backlog. Migration 0011 replaces `casts` with the
  `votes` table and adds `games.heat` — applied to a **reset** database
  (no data was migrated; see RUNBOOK "Voting reset rollout").
- Multi-instance writes never use interactive transactions. Every multi-step
  invariant is a guarded single statement (`INSERT/UPDATE ... WHERE
  <precondition> [RETURNING]`) or an atomic `runBatch(db, statements)` —
  a native D1 `batch()` on Workers, one immediate better-sqlite3 transaction
  on sqlite. Raw `sql` fragments execute as single atomic statements but are
  **not valid `runBatch` items** (see `src/server/db/batch.ts`).
- `users.sessionVersion` starts at 0. Logout and successful reserved re-invites
  increment it; JWTs carry the same value as `sv`, and resolution requires an
  exact match.
- At pick confirmation the closed round's votes are deleted in the same
  `runBatch` that sets per-game heat (§3.2); the standings snapshot on the
  round is the only history. Between close and confirmation, votes are
  frozen and voting is disabled.
- `closedReason` keeps `"finish"` in its enum for legacy rows, but only
  `"forced"` is ever written now — the close is always the admin's (§3.2).
- `swipes` feed the swipe deck (§7): the deck is backlog games the user has
  not swiped yet, newest first. The row records seen-state only; the
  decision's vote/flag effects are applied by `applySwipeDecision` (§8).
- `pitches` are member pitches, distinct from the suggester's `games.pitch`:
  any member (including the game's creator) may add exactly one pitch per game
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
(`DB_DRIVER=sqlite` only) generates a 48-character, 24-hour token and writes
its link to `DATA_DIR/setup-invite.txt` using an atomic no-follow replacement
with mode `0600`. The token is never logged. Successful join removes the file;
restarting before setup rewrites a lost file or replaces an expired generated
token.

**Setup bootstrap is driver-dependent.** On sqlite it still runs at boot (the
Nitro plugin in `src/server/auth/bootstrap.ts`) with its mode-`0600` file
writes. On d1 there is no writable persistent disk and no clean boot moment,
so bootstrap runs **lazily, once per isolate**, from the first public join or
invite-lookup request (`ensureSetupReady`); `SETUP_INVITE_TOKEN` is the only
d1 bootstrap path — the generated-token and file-write branches are
sqlite-only. **Amended rule:** public invite GET endpoints never run the
disk-based setup bootstrap; on d1 they may trigger env-token validation and
stale-row cleanup only — never token generation, never file writes. A failed
attempt clears the per-process guard so a later request can retry.
Setup initialization errors fail the boot (sqlite) or the request (d1). Once
any user exists, setup-created rows are rejected; boot deletes stale unused
setup rows and the first successful join deletes the others atomically. Boot
validates `COOKIE_SECURE` before
setup initialization. Setup-file cleanup precedes cookie issuance. If cookie
issuance fails after the join commits, the consumed link is not retried and the
account is not rolled back. Other members request a new reserved admin
re-invite; an admin join automatically creates a fresh single-use reserved link
for the same admin, returns it to that join client, and writes a best-effort
mode-`0600` copy to `DATA_DIR/admin-recovery-invite.txt` (sqlite only). Successful admin
sign-in removes that recovery file.

Join mutations themselves are guarded single statements on both drivers:
invite/re-invite consumption is a guarded `UPDATE ... WHERE used_by IS NULL
AND expires_at > now`, the user INSERT computes first-user `is_admin` and
enforces case-insensitive name uniqueness inside the same guarded INSERT, and
a losing insert restores the consumed link (compensating
`used_by = NULL` update) so a rejected join never bricks the link.
Session-version bumps use `RETURNING` (`RunResult.changes` does not exist on
D1). Claim-before-insert ordering is documented in
`src/server/auth/invites.ts`.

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
reserved link remains, the web UI has no recovery path. A Telegram-based
self-service re-login is designed but deliberately not implemented — see
[TELEGRAM-RELOGIN.md](TELEGRAM-RELOGIN.md).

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
  input**. The create-game schema accepts only the match's `title`, an optional
  `pitch`, an optional YouTube `trailer` link (parsed per §6.1), and a
  **required** numeric `rawgId` — games can only be added through a RAWG match;
  unknown legacy fields (screenshot URLs) are stripped and cannot trigger
  fetching. The trailer can be set at add time or later on the edit screen.
- On create, the server fetches the fixed RAWG detail endpoint
  itself. It considers `background_image` plus `short_screenshots`, deduplicated
  and capped at 6, cover first. Only HTTPS `media.rawg.io` URLs without
  credentials/custom ports are accepted; redirects are rejected
  (`redirect: "manual"` plus a 3xx check), JSON responses have an
  8-second timeout/1 MiB cap, and image responses have a 10-second
  timeout/15 MiB streaming cap. The node-side DNS/private-address validation
  was removed for the Workers port (Workers `fetch` cannot reach private
  ranges and there is no DNS API); the https + host allowlist, credential/port
  checks, redirect rejection, timeouts, and streaming byte caps remain, via
  portable web APIs. The RAWG key never reaches the browser.
- Each valid image is stored **as original bytes** — no Sharp, no re-encode,
  no resize, **no thumbnails**; the full image serves both cover and gallery
  roles. On sqlite the object lands under `DATA_DIR/media/<gameId>/`; on
  Workers it goes to the R2 bucket bound as `MEDIA` with key
  `<gameId>/<filename>` (`src/server/media/store.ts`). Content types are
  restricted to jpeg/png/webp with a magic-signature check. Legacy
  `_t.webp` thumbnail URLs still resolve: the media route maps the alias back
  to the full-image row and serves the original bytes. A `screenshots` row
  stores the filename plus the object's `content_type`/`bytes`. The first
  imported image supplies the cover.
- Quota: the total-media limit (still 1 GiB app-level, `MAX_MEDIA_BYTES_TOTAL`)
  is now a transactional counter in `app_counters` (`media_bytes`), not a
  filesystem scan. A guarded UPDATE reserves bytes before the object save and
  decrements on delete; a crash between reservation and save drifts the
  counter HIGH, which only makes the quota stricter — the safe direction.
  Legacy rows with `bytes NULL` are not backfilled. The old 1 GiB
  filesystem check and the same-process import queue (`runMediaExclusive`)
  are removed; the per-game import cap is re-checked inside a guarded
  INSERT ... WHERE. The total game cap is 1000, enforced by a guarded
  insert.
- Import is best-effort: failed fetches/decodes are skipped and import failure
  does not roll back a newly created game. The server logs only game/RAWG ids,
  never URLs, keys, sensitive paths, or the original error. Trailers stay manual
  YouTube links.
- Serving: authenticated route `GET /media/$gameId/$file` requires a matching
  screenshot row, maps legacy `_t.webp` aliases to the full-image row, and
  streams the object with the row's `Content-Type`,
  `Cache-Control: private, max-age=86400`, and a **path traversal guard**
  (resolve + prefix / safe-segment checks). Files are not in a public static
  dir — unauthenticated requests must not leak media, including orphaned objects.
- Deletion: importer or admin; game deletion also removes pitches. Storage
  objects are removed **before** the DB rows, and rows plus the media-byte
  decrement go in one `runBatch`, so a storage failure leaves the rows intact
  and the operation retryable rather than creating untracked objects.

---

## 7. UI design

**Look & feel.** Dark-first, gamer-ish but tasteful: near-black background
(`zinc-950`), `zinc-100` text, one accent color (**violet-500**), rounded-xl
cards with `zinc-900` surfaces and subtle `zinc-800` borders. System font
stack. Tailwind classes only, no component library. Mobile-first: single
column ≤640px, sidebar/topbar nav with 4 items: **Dashboard, Vote, Scores,
Settings** (invite section admin-only). Swipe, finished games and add-game
are reachable from the dashboard and vote pages.

**Canonical voting order.** All voting surfaces — `/vote`, `/backlog` and
the swipe deck — order backlog games in two tiers: games added after the
current round opened (this playthrough's fresh additions) first, newest
first; then the remaining (older) games by score desc, ties by earlier
addition (the standings rule). On `/vote` and `/backlog` the tiers render as
two sections ("Added this round" / "The older backlog"); the deck flattens
them in the same order. Game cards expose a one-click inline trailer toggle
(cover swaps for the trailer embed) and a RAWG details link when a
`rawg_slug` is stored.

**Score bars.** A game's score is visualized as a horizontal bar relative to
the top-scored backlog game (max width = 100%), rounded integer next to it.
Bars use a subtle gradient violet→fuchsia so more points = more saturated.
Blocked games (≥2 flags) show a red-tinted bar and a "blocked" badge.
Next to every score the **honest vote breakdown** is shown
(`VotingBreakdownBadge`): `2♥ · 3 likes · +2 past` — loves, likes and heat as
separate segments, heat only when > 0, so past-round warmth never
masquerades as current sentiment.

**Nope badge.** A small red "nope" chip with the flaggers' names on hover;
my own flag state shows as a toggleable "Nope" button on game cards.

**Pages.** All pages require session (except `/join/$token`).

| Route | Purpose |
|-------|---------|
| `/` | **Dashboard**: current `playing` game card (with the Finish button and a "copy cover image" button) — after a pick is confirmed the picked game simply is the playing card; when a pick is pending (**only after a forced close**), a banner "vote closed — waiting for the admin to confirm the next game" plus the frozen standings and (admin) the pick panel; otherwise a voting CTA whose prominence scales with state: while a game is playing, a quiet link with loves left; between games, a prominent panel — strongest for members who haven't used their loves (`lovesLeft === LOVE_LIMIT`, heading "You haven't used your loves yet — pick your two favorites") — plus a live top-5 standings preview with breakdown badges linking to `/backlog`, and an "+ Add game" link. |
| `/vote` | **The active ballot** for the always-open round: compact rows (`VotingGameRow`) — cover, title, breakdown badge, score bar, Like/Love toggles and the nope toggle — in the canonical two-tier order ("Added this round" / "The older backlog"); header shows "N of 2 loves left — likes are unlimited"; the Love button disables with a "Loves used" title at the limit; a "How voting works" link opens the explainer. During `picking` the page shows a closed notice linking back to `/`. |
| `/backlog` | **Scores** — read-only scoreboard: rank, cover, title, score bar + breakdown badge, added date, my vote, flag counts; two-tier order like `/vote`; **no voting UI** (a "Vote" button links to `/vote`, a "Loves left" chip in the header). Also the anchor for the dashboard's "All scores" link. |
| `/games/new`, `/games/$id/edit` | Create is **RAWG-only**: search, pick a match — the results list is replaced in the same card by a selected-game panel (cover, title, "← Change selection" link) holding the optional pitch, trailer and the save button; typing a new query also returns to the results. Matches already in the library (any status) are disabled in the results with a reason ("Already in the backlog" / "Currently playing" / "Already finished") from the `listRawgGames` index, and the save button stays disabled if a duplicate is somehow selected. The match's title, `rawgId` and `rawgSlug` are submitted and cover + screenshots are imported; no title field at add time (the trailer field matches the edit form). Edit form: title*, pitch (textarea), trailer URL; no manual upload zone. |
| `/games/$id` | **Pitch page**: title, status badge, trailer embed, screenshot gallery (lightbox optional, thumbs → full file), pitch text, like/love controls, nope toggle, score + breakdown, "Who voted" list (name + ♥/like). |
| `/swipe` | **Tinder mode**: full-screen card per unswiped backlog game — cover/screenshots (tap-through gallery), trailer embed (click-to-play), title (links to the detail page), RAWG details link, pitch, current score — in the canonical two-tier order. Four decisions per card, applied immediately via `applySwipeDecision`: **like** (right swipe / → / button) casts a like (downgrading an existing love), **pass** (left swipe / ← / button) withdraws my vote, **love** (button / ↑) casts a love (disabled at the love limit), **nope** (button / ↓) flags the game and withdraws my vote (disabled at the flag limit; shows "Noped" when I already flagged it). Like/love also clear my flag on that game — after any decision my state is exactly one of like / love / noped / none. Progress counter ("7 / 23"). **End of deck — or "Done" anytime — shows a session summary** (decision counts, loves left, links to `/vote` and `/backlog`) instead of a review screen. Empty deck → "you've seen every backlog game" + "Start over" (clears my swipes). |
| `/finished` | List of finished games with dates played and days spent per game. Header stats: games finished, total playing days (Σ finished−startedAt, where `startedAt` is the pick confirmation). |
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
have bounded per-user token buckets. All limiters return 429 with
`Retry-After`. Member-facing (Tier 2) limiters are in-memory per-process —
per-isolate on Workers. The public (Tier 1) join/invite-lookup limiters are
per-process token buckets on sqlite and durable fixed windows in the
`rate_windows` table on d1, keyed by `CF-Connecting-IP`; see §14.

| Function | Domain | Input → Output |
|----------|--------|----------------|
| `joinWithInvite` | auth | `{ token, name }` → `{ ok, redirect }` (sets cookie) |
| `logout` | auth | `{}` → clears cookie |
| `getMe` | auth | `{}` → `{ id, name, isAdmin, lovesLeft }` |
| `updateMyName` | auth | `{ name }` → `{}` |
| `createInviteToken` | auth | `{}` (admin) → `{ token }` |
| `createReInviteToken` | auth | `{ userId }` (admin) → `{ token }` (reserved link that re-logs-in that member) |
| `listMembers` | auth | `{}` (admin) → `{ id, name, isAdmin }[]` |
| `listInviteTokens` | auth | `{}` (admin) → token rows |
| `clearExpiredTokens` | auth | `{}` (admin) → `{}` |
| `listGames` | games | `{ status }` → `GameSummary[]` (with score, vote breakdown, my vote, flag state) |
| `listRawgGames` | games | `{}` → rawg-indexed games `{ rawgId, title, status }[]` — powers the duplicate marking on `/games/new` |
| `getGame` | games | `{ id }` → full detail incl. screenshots, voters, flags |
| `createGame` | games | `{ title, pitch?, rawgId, rawgSlug? }` (RAWG match required; slug powers the RAWG details link) → `{ id }` (server-side RAWG import is best-effort; no client image URLs). Rejects a `rawgId` already in the library regardless of status — guarded insert plus the `games_rawg_id_unique_idx` index |
| `updateGame` | games | `{ id, ...form }` → `{}` |
| `searchGamesExternal` | rawg | `{ query }` → RAWG match list (id, title, cover, platforms); requires `RAWG_API_KEY` |
| `addPitch` | games | `{ gameId, text }` → `{ id }` (any member, one per member per game) |
| `editPitch` | games | `{ id, text }` → `{}` (own pitch only) |
| `deletePitch` | games | `{ id }` → `{}` (own pitch or admin) |
| `deleteGame` | games | `{ id }` (admin) → `{}` (also deletes media files) |
| `listScreenshots` | media | `{ gameId }` → screenshot rows |
| `deleteScreenshot` | media | `{ id }` → `{}` (importer or admin) |
| `getRound` | voting | `{}` → `{ round: { id, status: open \| picking, lovesLeft, standings? }, ranked: GameSummary[] }` (`standings` = parsed snapshot while picking) |
| `setVote` | voting | `{ gameId, level: ok \| love \| none }` → `{ lovesLeft }` (opens a round lazily if needed; overwrites my level in place, enforces `LOVE_LIMIT` in the guard) |
| `flagGame` | voting | `{ gameId }` → `{}` (enforces `NOPE_LIMIT`) |
| `unflagGame` | voting | `{ gameId }` → `{}` |
| `getSwipeDeck` | voting | `{}` → `{ deck: SwipeCard[] }` (backlog, not yet swiped by me, newest first) |
| `recordSwipe` | voting | `{ gameId, liked }` → `{}` (idempotent per user+game; low-level primitive — clients use `applySwipeDecision`) |
| `applySwipeDecision` | voting | `{ gameId, decision: like \| pass \| love \| nope }` → `{ lovesLeft, myFlags }` (applies the decision's vote/flag effects, then records the swipe; refused before any write while picking or on non-backlog games) |
| `resetMySwipes` | voting | `{}` → `{}` (clears my swipes) |
| `pickNow` | voting | `{}` (**admin**) → `{}` (forced close into picking only while no game is playing, §3.2) |
| `confirmPick` | voting | `{ gameId }` (**admin**) → `{ winnerGameId }` (any backlog game; performs the §3.2 confirm: start the game, set heat, delete the round's votes, new round; rejected while a game is playing) |
| `finishGame` | games | `{ gameId }` (**admin**) → `{}` (playing → finished; the round stays open — no round close, §3.5) |

Voting logic lives in `src/server/voting/engine.ts` (pure functions, fully
unit-tested — see §11); round-close and status-transition logic lives in
`src/server/voting/rounds.ts`.

---

## 9. Project structure & conventions

```
games-backlog/
├── docs/ARCHITECTURE.md        # this file
├── package.json                # pnpm; scripts: dev, build, build:workers,
│                               # dev:workers, deploy:workers, d1:migrate:*, test, db:*
├── wrangler.jsonc              # workers config: D1 binding DB, R2 binding MEDIA
├── .dev.vars.example           # template for gitignored .dev.vars (wrangler dev)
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
│   │   ├── rateLimit.ts       # pure bounded token bucket + fixed-window helpers
│   │   └── types.ts           # DTO types used by routes
│   └── server/
│       ├── db/                # schema.ts (§4), client.ts (driver switch via
│       │                      #  DB_DRIVER), client.sqlite.ts, client.d1.ts,
│       │                      #  platform.ts (driver + Workers bindings),
│       │                      #  batch.ts (runBatch), migrate.ts, seed.ts
│       ├── auth/              # session.ts, invites.ts, setup/invite files, fns.ts
│       ├── voting/            # engine.ts (pure), rounds.ts, service.ts, fns.ts
│       ├── games/             # service.ts, schemas.ts, fns.ts
│       ├── media/             # images.ts (content types + YouTube), store.ts
│       │                      #  (R2 / filesystem seam), RAWG import service, fns.ts
│       ├── rawg/              # fixed-endpoint search/detail/image client, fns.ts
│       ├── entry.ts           # request-body cap + loopback-only proxy trust
│       └── rateLimit.ts       # request/user rate-limit wiring
├── data/                      # runtime (gitignored; sqlite path): app.db, media/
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

- Voting: love limit 2 per member per round, love weight 2 (a like is 1),
  heat divisor 2, 2-flag member limit and 2-flag block threshold; invite TTL
  7 days and session TTL 30 days.
- Media/import: 30 screenshot rows per game, 15 MiB per imported source image,
  6 RAWG images considered per import, 1 MiB RAWG JSON responses, 1 MiB HTTP
  request bodies, 1 GiB transactional media-byte counter, and 1000 total games.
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
export type GameStatus = "backlog" | "playing" | "finished";

export interface GameSummary {
  id: string; title: string;
  status: GameStatus; pitch: string; trailerYoutubeId: string | null;
  score: number;            // active cast points summed
  myPoints: number;         // my active cast points on it
  myFlag: boolean;          // I flagged this game
  flagCount: number;        // active flags on this game
  blocked: boolean;         // flagCount >= NOPE_BLOCK_THRESHOLD
  screenshotCount: number;
  coverThumb: string | null; // "/media/<gameId>/<file>" of first screenshot
}

export interface GameDetail extends GameSummary {
  createdAt: string; startedAt: string | null; finishedAt: string | null;
  createdBy: string; createdById: string;
  screenshots: { id: string; url: string; thumbUrl: string; caption: string }[];
  // thumbUrl aliases url (full images serve both roles; legacy `_t.webp`
  // requests map back to the full-image row)
  casters: { userId: string; name: string; points: number }[];
  myCasts: { id: string; points: number; castAt: string }[];
  flaggers: string[]; // user names, in flag order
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

- **Voting engine:** loves-left counts only my loves in the round and never
  goes below zero; vote score weighs loves, adds oks and heat; love blocked
  beyond the per-round limit but re-loving my loved game is free; ok always
  allowed; vote blocked on non-backlog games or a non-open round; nextHeat
  floors; flag limit (3rd flag rejected); block threshold.
- **Round close & pick (`rounds.ts`):** close freezes votes and snapshots
  standings (score, flag count, loves/oks/heat, sorted, ties by earlier
  `createdAt`; legacy snapshots without components parse with zeros);
  voting rejected while `picking`; a finish leaves an open round open
  (voting continues); **confirmPick:** rejected while a game is playing; pre-selection = top
  eligible game; any backlog game pickable (blocked allowed); winner's heat
  resets to 0; non-winners get `heat = floor(score / 2)` (chained decay
  4→2→1→0); the closed round's votes are deleted; a game added while
  picking keeps its heat; new round opened immediately; love slots implicitly
  reset.
- **Swipe deck:** excludes already-swiped and non-backlog games;
  `recordSwipe` idempotent; `resetMySwipes` clears.
- **Swipe decisions:** `applySwipeDecisionFor` applies each decision's
  vote/flag effects before recording the swipe; exclusivity (like/love
  clear my flag, nope/pass withdraw my vote, like downgrades a love);
  love- and flag-limit refusals write nothing; picking-round refusal
  before any write; idempotent retry.
- **Flags:** flag/unflag idempotence; only backlog games flaggable; limit
  enforcement; unflag frees a slot.
- **Auth:** valid/used/expired token; first user becomes admin; generated/env
  setup bootstrap and protected invite files; session cookie round-trip;
  session-version revocation, re-invite invalidation, and explicit legacy-grace
  acceptance/expiry; 401s and rate-limit metadata.
- **Media:** YouTube id extraction (watch/short/youtu.be/embed/invalid);
  content-type allowlist + magic-signature checks on stored bytes; the
  original-bytes store (filesystem on sqlite, R2 object keys on the d1 seam);
  path traversal rejection (`../`, absolute, encoded); fixed-host RAWG
  allowlist + redirect rejection, streaming byte limits, server-side `rawgId`
  import, per-game guarded cap, and media-byte counter reservation/decrement
  (including crash-drift direction). No manual-upload or client-URL import
  path exists. Concurrent-invariant coverage lives in
  `tests/voting/concurrency.test.ts`.
- **Games service:** status transitions; `finishGame` only from `playing`;
  delete cascades files.
- **Integration smoke:** Playwright runs against the built server with a fresh
  temp `DATA_DIR`, reads the setup file (and asserts the token is absent from
  logs), joins admin/member, checks reserved re-invite and logout revocation,
  creates games without file inputs, and probes security headers, cross-origin
  RPC rejection, body limits, and rate limiting. Detailed domain behavior stays
  in unit tests rather than making the smoke suite brittle.

Use an in-memory or temp-file SQLite per test (`new Database(":memory:")` via
Drizzle). Lifecycle invariants are guarded single statements: a losing guarded
write must leave no partial state, and `runBatch` commits all its statements
or none.

---

## 12. Work packages (for parallel subagents)

> Historical plan from the original build, pre-ok/love voting — it still
> names `/next`, `castPoints` and the points budget. §7 and §8 describe the
> current system; do not implement from this section.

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
  `finished`, an open round).
- Acceptance: `pnpm db:migrate` + `pnpm db:seed` work; schema exports match §4.

### T2 — Voting engine (`src/server/voting/**`) — depends only on the schema
(written by T0 from §4; import from `src/server/db/schema`)
- Pure `engine.ts`: `unspentBudget(user, casts, roundId)`,
  `score(gameId, casts)`, `rankBacklog(db, n)`, flag-limit checks.
- `rounds.ts`: `closeRound(db, reason, triggeredBy?)` (freeze + snapshot) and
  `confirmPick(db, gameId)` (guarded claim → start the game → consume → halve
  → open new round); `ensureOpenRound(db)`.
- `fns.ts`: `getRound`, `castPoints`, `revokePoints`, `flagGame`, `unflagGame`,
  `getSwipeDeck`, `recordSwipe`, `applySwipeDecision`, `resetMySwipes`,
  `pickNow` (admin), `confirmPick` (admin).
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
  toggle (calling T2's `castPoints`/`flagGame`), finish flow per §3.5.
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
  shows the playing card, quick-cast, and the pick-pending banner per
  §7; `/next` shows the ranked vote with score bars, blocked badges, admin
  "Pick now" (confirm dialog), and the picking state (standings for all;
  pre-selected selectable list + confirm for admins).
- `/swipe` implements Tinder mode per §7: card stack with trailer embed and
  screenshot gallery, touch-drag + arrow keys + four decision buttons
  (like/pass/love/nope), decisions applied immediately via
  `applySwipeDecision`, session summary instead of a review screen.
- Acceptance: §11 round scenarios reflected in UI; the §11 integration
  scenario works manually via seeded users.

### T7 — Finished, backlog & settings (routes `/finished`, `/backlog`,
`/settings`)
- Finished list + stats header (§7); backlog ranked list
  with score bars + sort toggle + cast steppers/nope toggles (T2 fns) +
  add-game link; settings page (name, logout, admin invite management
  consuming T3's functions).
- Acceptance: pages render; invite link lifecycle tested.

### T8 — Polish & deployment (after T1–T7 merged)
- Empty states, error toasts, pending states, mobile nav check, favicon,
  deployment docs (Workers deploy via GitHub Actions), README with a
  one-paragraph product pitch and screenshot placeholder.
- Acceptance: fresh clone → `.env` → `pnpm i && db:migrate && build && start`
  works following the README alone.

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

Production runs on Cloudflare Workers; the same codebase runs locally on the
sqlite driver for dev, tests, and e2e. `DB_DRIVER` selects the storage
backend at build/boot time.

**Local node server (sqlite driver):** `DB_DRIVER=sqlite` (default),
`pnpm build` → Nitro node server, state under `DATA_DIR` (default `./data`):
`app.db` + WAL files, `media/`, and protected `setup-invite.txt` /
`demo-invite.txt` when applicable. Used for local development, tests, and
the e2e suite — not a production path. First boot: read the mode-`0600`
setup file (never the logs) → first user becomes admin → create
invite/reserved re-invite links for the group.

**Cloudflare Workers:** `DB_DRIVER=d1`, built with `NITRO_PRESET=cloudflare_module`
(`pnpm build:workers`). `wrangler.jsonc` is the single workers config: the D1
database is bound as `DB` and the R2 bucket as `MEDIA`. Deploys run in
`.github/workflows/ci.yml` on push to `main` (build → BOS conversion → bucket
ensure → `pnpm d1:migrate:remote` → `cf deploy --prebuilt` with a secrets file
built from GitHub Actions secrets); `pnpm deploy:workers` remains for manual
ops. `SESSION_SECRET` and `SETUP_INVITE_TOKEN` are Worker secrets uploaded by
CI. Migrations are tracked in `d1_migrations` via `cf d1 migrations apply`
(there are no auto-migrations on D1). No writable disk: the generated
setup-token/file branches are sqlite-only and `SETUP_INVITE_TOKEN` is the only
bootstrap path. Operator procedure: [CF-DEPLOY.md](CF-DEPLOY.md).

Common hardening (Workers production and the local node server): 1 MiB request-body cap (node path; the
Workers preset does not enforce Nitro's cap — same-origin bodies only, see
SECURITY.md known limits), security headers, same-origin RPC protection, and
bounded rate limits. CSP allowlists required RAWG/YouTube content but still
permits inline scripts/styles; it is not a nonce-based strict CSP. Outbound
integrations: fixed RAWG API/media endpoints server-side and allowlisted
YouTube embeds/posters client-side. No client-selected import URL.

## 14. Implementation status

The current tree includes the reserved re-invite and case-insensitive duplicate
name work (`invite_tokens.reserved_for`, migration `0002`) and the public
deployment hardening change (migration `0003` adds `users.session_version`).
The following decisions are current and supersede the historical plan in §12:

**RAWG-only media**

- Manual screenshot upload, multipart parsing, upload RPCs, and all client
  `screenshotUrls` inputs are removed. Create-game input carries only the
  match's title, an optional pitch, and a required `rawgId` (games are added
  only through a RAWG match); legacy unknown fields are stripped by Zod.
- RAWG detail metadata and images are fetched server-side from fixed endpoints.
  Image URLs are restricted to HTTPS `media.rawg.io`, with redirect rejection,
  timeouts, and streaming byte limits (node DNS checks were removed in the
  Workers port — see the port entry below). Valid images are stored as
  original bytes (no Sharp, no thumbnails); importer/admin deletion remains.
- Game/media caps, immediate guarded cap-check writes, and sanitized
  best-effort import error logging are implemented. One-playing enforcement
  and the finish write are guarded single statements; imports and
  deletion remove storage objects before rows, with rows + the media-byte
  decrement in one batch and matching-row media serving. The 1 GiB media
  counter is app-level, not a physical or cross-process quota; a crash can
  drift it HIGH (stricter, never looser).

**Auth and setup**

- Sessions last 30 days and carry `sv`; resolution compares it with
  `users.session_version`. Logout and successful reserved re-invites increment
  the version and revoke older cookies. Legacy tokens without `sv` require the
  explicit, expiring `LEGACY_SESSION_GRACE_UNTIL` window at user version 0.
- Generated setup tokens are 48 characters and valid for 24 hours. Setup,
  admin-recovery, and demo links are written atomically with no-follow/mode
  `0600` to files under `DATA_DIR`, never logs. On the d1 driver bootstrap is
  lazy per isolate from the public join/invite-lookup paths and
  `SETUP_INVITE_TOKEN` is the only bootstrap path (no generated tokens, no
  file writes); see §5.1. Boot errors fail fast, including invalid
  `COOKIE_SECURE` before setup initialization. Env setup configuration removes
  stale generated setup files. Admin cookie failure creates a new reserved
  recovery link rather than retrying the consumed link or stranding the first
  admin.
- Keep an offline reserved admin re-invite. If no admin session or reserved link
  remains, the web UI has no recovery path. Rolling back to a pre-session-version
  image also rolls back revocation enforcement; rotate the secret after a
  security incident instead of relying on old-image rollback.

**HTTP and abuse controls**

- `src/server/entry.ts` configures the request-body cap and loopback-only proxy
  trust. `vite.config.ts` adds security headers and the custom server entry.
- Join/invite lookup, invite creation, RAWG search, and game creation use
  bounded in-memory token buckets. These limits reset on restart and are not
  distributed across processes; on Workers the member-facing buckets are
  per-isolate (accepted Tier-2 limitation).

**Cloudflare Workers port (current tree).** The port makes the app deployable
beyond one Node process. All claims below are implemented in the current
source:

- Dual database driver (`src/server/db/client.ts`, `client.sqlite.ts`,
  `client.d1.ts`, `platform.ts`): env `DB_DRIVER` selects better-sqlite3
  (local dev, tests, e2e — WAL, auto-migrations) or Cloudflare D1 (binding
  `DB` via `globalThis.__env__`; migrations via `pnpm d1:migrate:remote`
  (`cf d1 migrations apply`, tracked in `d1_migrations`; none auto-applied).
  Services see one async Drizzle surface; nothing in `src/server/**` calls
  `db.transaction` directly — multi-statement invariants use guarded single
  statements (`UPDATE/INSERT ... WHERE <precondition> [RETURNING]`) or the
  atomic `runBatch` helper (`src/server/db/batch.ts`: native D1 batch, one
  immediate better-sqlite3 transaction). Raw `sql` fragments execute as
  single atomic statements and cannot be batch items.
- Partial unique indexes back the singletons: migration 0005
  `rounds_singleton_idx` (one open/picking round), migration 0006
  `games_single_playing_idx` (one playing game). Migration 0004 added
  `app_counters`, `rate_windows`, and `screenshots.content_type`/`bytes`.
  Migration 0010 drops `game_ratings` and folds legacy `chosen` rows into
  the playing/backlog states (see the §4 notes).
- Voting: `setVoteFor` validates round+game status and the love limit inside
  one guarded INSERT..SELECT..WHERE (ON CONFLICT DO NOTHING so a concurrent
  same-row writer re-enters the retry loop and takes the update path); flag
  writes enforce `NOPE_LIMIT` in the guard. `closeOpenRound(db, { reason,
  triggeredBy? })` is the idempotent freeze-then-snapshot close and
  `forceCloseRoundFor(db, userId)` rejects the forced close while a game is
  playing; `confirmPick` claims the round transition guarded (additionally
  requiring that no game is playing), then applies the game-start update, the
  per-game heat updates and the vote deletion in one batch. Concurrency
  tests: `tests/voting/concurrency.test.ts`.
- Games/media: create/finish use guarded writes; `finishGameFor` is a
  single guarded write (playing → finished) with no round interaction — the
  round stays open after a finish (see §3.5). `deleteGameFor` removes
  storage objects first, then one batch
  for rows + media-byte decrement.
- Media store (`src/server/media/store.ts`): Sharp is gone; RAWG images are
  stored as original bytes — R2 (`MEDIA` binding, key `<gameId>/<filename>`,
  content-type metadata) on Workers, `DATA_DIR/media/<gameId>/` on sqlite. No
  thumbnails; the full image serves both roles and legacy `_t.webp` URLs
  alias to it. jpeg/png/webp allowlist + magic-signature check; per-game
  import cap inside a guarded INSERT; the 1 GiB filesystem check and
  `runMediaExclusive` queue are replaced by the transactional
  `app_counters`/`media_bytes` counter (guarded reservation before save,
  decrement on delete, crash drift HIGH = safe; legacy `bytes NULL` rows are
  not backfilled).
- RAWG fetcher (`src/server/rawg/service.ts`): node DNS/private-address
  validation removed (Workers `fetch` cannot reach private ranges; no DNS
  API). The https + `media.rawg.io` host allowlist, `redirect: "manual"` with
  3xx rejection, timeouts, and streaming byte caps remain via portable web
  APIs.
- Auth: joins are guarded single statements — invite/re-invite consumption
  via guarded `UPDATE ... WHERE used_by IS NULL`, first-user admin computed
  inside a guarded INSERT that also enforces case-insensitive name
  uniqueness, and a losing insert restores the consumed link (compensating
  update) so failures never brick a link. Session-version bumps use
  `RETURNING` (`RunResult.changes` does not exist on D1). Setup bootstrap is
  lazy on d1: the Nitro plugin still boots it on sqlite, while on d1 the
  first join/invite-lookup request runs env-token validation + stale-row
  cleanup per isolate — `SETUP_INVITE_TOKEN` is the only d1 bootstrap path
  (no generated tokens, no file writes); see §5.1 for the amended rule.
- Rate limits: member-facing (Tier 2) limits stay in-memory per-isolate. The
  public (Tier 1) join/invite-lookup limits gain a durable fixed-window
  backing in `rate_windows` on d1 — one atomic upsert-count statement keyed
  by `CF-Connecting-IP`, window = one full bucket refill, `Retry-After` from
  the window remainder; stale rows are pruned opportunistically. The sqlite
  path keeps in-memory buckets.
- Seed: one `runBatch`; the demo invite-file write is sqlite-only.
- Workers build (see `vite.config.ts`, `package.json`, `wrangler.jsonc`):
  `NITRO_PRESET=cloudflare_module` + the `DB_DRIVER` define, D1/R2 bindings,
  `build:workers` / `dev:workers` / `deploy:workers` / `d1:migrate:*`
  scripts, and a gitignored `.dev.vars` for local wrangler dev.
- `drizzle-orm` remains pinned at 0.45.4 with its pnpm patch; `nitro` is
  pinned to the stable date-versioned 3.0 line (`3.0.26122300`). Recheck both
  during upgrades.

**Verification gate**

Do not deploy this change until typecheck, unit tests, production build, the
Playwright suite, built-server security probes (413, 429 + `Retry-After`, 403,
headers/CSP hydration, proxy IP handling, setup-token log absence, and legacy
JWT behavior), and the production dependency audit all pass. The smoke suite
uses a throwaway `DATA_DIR` and fixed port 4173; behavior coverage belongs in
unit tests. Record the actual results with the change rather than relying on
counts from older revisions.
