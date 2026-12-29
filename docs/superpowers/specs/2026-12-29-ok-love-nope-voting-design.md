# Ok / Love / Nope voting with game heat — design

Date: 2026-12-29. Decided with the owner across the brainstorm conversation
(2026-12-29); inventory of current code verified on this checkout the same day.

## Intent and why

The group is 5–8 invited members (participation varies per round), voting over
roughly 5–10 backlog games. Today's model — a 10-point budget spread via
cast/revoke steppers — is cognitively heavy: cards are large, "casting" feels
like a commitment even though it is freely changeable, and the arithmetic
(points, budget, per-game cap, halved carryover rows) has to be explained.
The group wants a simpler, "pointier" ballot whose semantics match how they
actually decide offline: enthusiasm levels plus a veto, with the admin's pick
informed by the math but not bound to it.

## The system (as decided with the owner)

One vote per member per game per round, at one of three levels:

| Level | Per member | Score contribution | Effect |
|---|---|---|---|
| **Ok** | unlimited games | +1 | "fine with playing this" |
| **Love** | `LOVE_LIMIT = 2` games per round | `LOVE_WEIGHT = 2` | the real signal |
| **Nope** | `NOPE_LIMIT = 2` active (unchanged) | 0 | `NOPE_BLOCK_THRESHOLD = 2` flags blocks a pick (unchanged) |

- **Live score** of a backlog game = `2×loves + 1×oks + heat`.
- **Heat** is a per-game integer (new `games.heat`), the replacement for the
  halved-cast carryover. It is surfaced separately so the vote breakdown stays
  honest (past warmth must not masquerade as current sentiment):
  `2♥ · 3 ok · +2 past`.
- **On pick confirmation**, for every non-winning backlog game:
  `heat = floor(frozenScore / HEAT_DIVISOR)` where `frozenScore` is the game's
  standings score (which already includes its current heat), `HEAT_DIVISOR = 2`.
  The winner's heat resets to 0. A strong runner-up (4 pts) decays
  4 → 2 → 1 → 0 over subsequent rounds; a lone Ok leaves no lasting warmth
  (floor). Rounding is floor (owner-confirmed), matching the existing
  `floor(points / 2)` semantics.
- **Votes are changeable any time while the round is open** (same as today;
  the UI just stops talking about "casting"). Voting closes when the admin
  closes the round (`pickNow`), as today.
- **Picking**: unchanged behavior — the standings freeze on close, the pick
  panel pre-selects the **top eligible** (not blocked) game by score
  (now including heat, so the prefill is still deterministic math), and the
  admin may confirm **any** backlog game. Offline discussion influencing the
  pick is expected; the votes are a prefill, not a lock.
- Loves and Oks are exclusive: one level per (member, game, round); changing
  level overwrites in place. Removing my vote ("none") is always allowed.

### Approaches considered and rejected (from the conversation)

- **Keep the 10-point budget, cap 3 per game, leaner stepper UI.** Rejected:
  still arithmetic for voters; the owner wants named levels.
- **Love worth +3.** Rejected: with +2, majority Ok consensus can outvote
  minority passion — the majority-rules flavor the owner chose ("love counts
  double" needs zero explaining).
- **Nope worth negative points (−3), symmetric, no block.** Rejected: turns
  Nope into a cheap strategic downvote and deletes the hard block guarantee;
  Nope stays a scarce veto action (counts toward the block; silence does not).
- **Love limit 1 or 3.** Rejected for this group size: 1 is too scarce at ~8
  games (thin rounds tie everywhere); 3 washes out (15 loves over 8 games).
- **Carryover as halved cast rows (status quo mechanics).** Rejected: carried
  loves would materialize as fake Ok rows and pollute the breakdown; per-row
  halving only gives one round of memory; the row machinery (carried flag,
  budget filtering, merge rules) is strictly more complex than one integer.

## Goals

- Ballot a member can understand in one glance: three buttons, "loves left"
  counter, visible breakdown per game.
- Deterministic prefill for the admin pick, freely overridable.
- Simpler schema than today (no cast status/carried machinery).
- ARCHITECTURE.md updated as the source of truth in the same change.

## Non-goals / anti-goals

- No change to Nope semantics, Tinder Mode mechanics, rounds lifecycle
  (lazy open, singleton, forced close between games only), or the auth gate.
- No leaderboard/catalog merge (discussed, undecided — separate effort).
- No heat editing UI, no per-round heat configuration, no time-based decay.
- Do not reintroduce `db.transaction` or raw `sql` fragments in `runBatch`
  (repo rules).

## Data model changes

- **New `votes` table** (replaces `casts`, which is dropped):
  `id` (nanoid PK), `userId`, `gameId`, `roundId`, `level` text enum
  `("ok" | "love")`, `castAt` timestamp_ms. **Unique index on
  `(userId, gameId, roundId)`** — one vote per member per game per round.
  Index `(gameId, roundId)` for standings aggregation. No status column, no
  carried, no points — history lives in `rounds.standingsJson` as today.
- **`games.heat`**: integer, not null, default 0.
- **`rounds`**: unchanged shape; `standingsJson` entries extend to
  `{ gameId, score, flagCount, loves, oks, heat }` (old snapshots without the
  new fields must keep parsing/displaying — tolerant parse).
- `vetoes`, `swipes` unchanged.

### Migration — none; the database is reset

The owner confirmed (2026-12-29) that production holds **no data worth
preserving** — the remote D1 is wiped instead of transformed, and the local
dev DB is deleted. The migration is therefore **pure generated DDL**:
`pnpm db:generate` diff (create `votes`, add `games.heat`, drop `casts`),
zero hand-written SQL. The whole transform question (carried rows → heat
seeding, per-pair collapsing of multi-row casts, clamping members whose old
10-point budget would migrate to more loves than `LOVE_LIMIT`) disappears —
nothing is migrated.

Surfaces the reset touches indirectly (all mechanical, caught by
typecheck): `src/server/db/seed.ts` seeds demo casts and needs a votes-based
rewrite; `src/routes/backlog.tsx` header copy ("Unspent points N/10",
"Cast points"); `GamesGameCard` readOnly variant (`myVote` instead of
`myPoints`); game deletion in `src/server/games/service.ts` must delete
`votes` rows where it deletes `casts` today. Two semantic notes for the
builder: vote reads in `buildSummaries`/`getRoundStateFor` must be scoped to
the current round id (today's code sums all active casts unscoped — legal
only because confirm re-pointed/deleted rows; the new model deletes at
confirm, scope anyway), and at `confirmPick` a backlog game missing from
`standingsJson` (added while picking) gets `nextHeat(0) = 0`.

### Rollout (owner-confirmed: drop the current DB)

1. Reset remote D1 to empty: drop all app tables **and the `d1_migrations`
   tracking table** via `cf d1 execute --remote` (or recreate the database),
   so CI's `pnpm d1:migrate:remote` re-applies every migration from scratch
   onto the new schema. Local dev: delete `data/app.db` — `getDb()`
   auto-migrates a fresh one.
2. Ensure the `SETUP_INVITE_TOKEN` GitHub secret exists — re-add a fresh
   `openssl rand -hex 24` value if it was deleted after the first admin
   joined (CF-DEPLOY.md §3). With no user rows left, the setup bootstrap
   works again.
3. Push to `main`: CI runs check → migrate (fresh schema) → deploy. The
   old worker errors between the wipe and the new deploy landing — accepted,
   there is nothing to serve.
4. Open `https://<worker-host>/join/<SETUP_INVITE_TOKEN value>`, join as
   first admin (admin joins automatically receive a reserved recovery
   link), then delete the `SETUP_INVITE_TOKEN` secret and push again per
   CF-DEPLOY.md §3. Invite the group from `/settings` as usual.

## Domain constants (`src/lib/config.ts`)

Remove `BUDGET_PER_ROUND`, `PER_GAME_CAP`, `CARRYOVER_DIVISOR`. Add:

- `LOVE_LIMIT = 2` — max Love votes per member per round.
- `LOVE_WEIGHT = 2` — score contribution of a Love (Ok is 1, implicit).
- `HEAT_DIVISOR = 2` — `heat = floor(frozenScore / HEAT_DIVISOR)` on confirm.

`NOPE_LIMIT` and `NOPE_BLOCK_THRESHOLD` stay. All numbers stay in config only.

## Engine (`src/server/voting/engine.ts`, pure, unit-tested directly)

- `lovesLeft(userId, votes, roundId)` replaces `unspentBudget`.
- `voteValidationError(input)` replaces `castValidationError`: game must be
  backlog, round open, level valid; Love additionally requires
  `loveCount + (already love on this game ? 0 : 1) <= LOVE_LIMIT`.
- Aggregation helpers: per-game `{ loves, oks }` from votes;
  `score(gameId, votes, heat)` = `LOVE_WEIGHT × loves + oks + heat`.
- `buildStandings` unchanged sort rule (score desc, ties by earlier
  `createdAt`), entries extended with `loves`, `oks`, `heat`.
- `nextHeat(frozenScore)` = `floor(frozenScore / HEAT_DIVISOR)` replaces
  `halvePoints`/`carryoverPoints`.
- `preSelectGameId`, all flag functions (`isBlocked`, `isEligible`,
  `memberFlagCount`, `flagLimitReached`, `flagValidationError`) unchanged.
- Deleted: `unspentBudget`, `activePointsForMemberOnGame`,
  `castValidationError`, `halvePoints`, `carryoverPoints`.

## Service and server functions

- **`setVoteFor(db, userId, gameId, level)`** replaces `castPointsFor`,
  `revokePointsFor`, `uncastPointFor`. One guarded write per call, retry loop
  (5 attempts) exactly like today:
  - `level = "none"`: guarded DELETE of my `(user, game, round)` row while the
    round is open and no round is picking.
  - `level = "ok" | "love"`: guarded upsert (`INSERT ... ON CONFLICT
    (user_id, game_id, round_id) DO UPDATE SET level`) with WHERE guards:
    round open, no picking round, game backlog; for `love` additionally
    `count(my love rows this round) + (existing row is love ? 0 : 1)
    <= LOVE_LIMIT`. Returns `{ lovesLeft }`.
- `getRoundStateFor`: `round.unspentPoints` → `round.lovesLeft`; ranked
  summaries gain `loves`, `oks`, `heat`, and `myVote: "ok" | "love" | null`
  (replaces `myPoints`); `score` includes heat.
- `flagGameFor` / `unflagGameFor` / swipe functions unchanged.
- `closeOpenRound`: unchanged flow; standings now computed with heat included
  and components stored.
- `confirmPick`: same guarded claim, same "new round opens immediately"
  behavior; the final `runBatch` becomes: winner game → `playing`
  (+ `heat = 0`); per non-winning backlog game → `heat = nextHeat(frozenScore)`
  (read from the round's `standingsJson`); **delete all votes of the closed
  round** (winner's included — standingsJson is the record). No per-cast rows,
  no consumed/halved branches.
- **fns.ts**: delete `castPoints`, `revokePoints`, `uncastPoint`; add
  `setVote` (`withSession`, zod `{ gameId, level: "ok"|"love"|"none" }`).
  `getRound`, `flagGame`, `unflagGame`, swipe fns, `pickNow`, `confirmPick`
  keep their names/middleware. No rate limiters on voting fns (unchanged —
  member-facing limits are explicitly low priority in this repo).
- `getUnspentPoints` (rounds.ts) → `getLovesLeft`.

## UI

Vote page becomes compact rows instead of large cards ("pointier"). Sketch of
one backlog row (open round, me = 1 love left, I ok'd this game):

```
┌──────────────────────────────────────────────────────────────┐
│ ▦  Deep Rock Galactic      2♥ · 3 ok · +2 past   ▓▓▓▓▓░░  9  │
│    [ Ok ✓ ] [ Love ] [ Nope ]              blocked → badge   │
└──────────────────────────────────────────────────────────────┘
```

- **`VotingVoteControls`** (new component, replaces `VotingCastStepper`,
  which is deleted): three toggle buttons. Ok pressed = my vote is Ok;
  Love pressed = my vote is Love; Love disabled with "Loves used" when
  `lovesLeft = 0` and this game isn't already my Love (signifying the max,
  per the owner's ask). Nope is the existing `VotingNopeToggle` restyled
  compact. All calls `router.invalidate()` after `setVote`/flag fns, as today.
- **`/vote` header**: "You have {lovesLeft} of {LOVE_LIMIT} loves left — oks
  are unlimited." Two-tier sections (added this round / older) stay.
- **Breakdown badges** everywhere scores are shown (vote rows, dashboard
  standings preview, frozen standings, pick panel): `2♥ · 3 ok · +2 past`
  (heat badge only when > 0), alongside the existing score bar. Score bar
  max stays relative to the top game.
- **`/games/$id`**: stepper → `VotingVoteControls`; "Who cast points here"
  → "Who voted" list with ♥ / ok per member.
- **`SwipeReview`**: per liked game an Ok/Love quick-toggle (respecting the
  love limit) instead of steppers + budget paragraph; "Remaining budget"
  section becomes "Loves left".
- **Dashboard**: `DashboardVoteCta` copy → loves-left ("You haven't used your
  loves yet — pick your two favorites."); `DashboardStandingsPreview` shows
  badges incl. heat; **add an "Add game" button** to the dashboard (link to
  `/games/new`, same styling as other secondary actions) — the dashboard then
  carries everything a member needs: current game, top-3 standings, vote CTA,
  add game.
- **`NextPickPanel`**: per game "`{score}` · `{loves}♥ · {oks} ok · +{heat}
  past` · `{flagCount} nope(s)`"; "Top eligible" prefill and blocked warnings
  unchanged.
- **`/vote/how-it-works` rewrite**: Ok/Love/Nope with limits, loves are the
  signal and oks the tie-breaker; rounds — one always-open round per
  playthrough, votes changeable until the admin closes; heat — "games that
  did well but didn't win keep half their score as warmth and fade over
  rounds"; the admin pick preselects the top eligible game and can override.
  Numbers rendered from config imports, never hardcoded.

## Tests

- `tests/voting/engine.test.ts`: rewrite for `lovesLeft`,
  `voteValidationError` (incl. love-limit edge: changing my ok→love consumes
  a love; re-loving my loved game consumes nothing), score-with-heat,
  `buildStandings` (score desc, createdAt tiebreak, components),
  `nextHeat` floor, `preSelectGameId`, flags (unchanged, keep cases).
- `tests/voting/casting.test.ts` → `setvote.test.ts`: level set/change/
  remove, idempotency, love limit at the SQL guard, voting blocked while
  picking, non-backlog rejection, `getRoundStateFor` shape (`lovesLeft`,
  `myVote`, badges data).
- `tests/voting/rounds.test.ts`: confirmPick deletes the round's votes, sets
  `heat = floor(score/2)` on non-winners, winner heat 0; two consecutive
  rounds → chained decay 4 → 2 → 1 → 0; old standingsJson (without new
  fields) still parses.
- `tests/voting/concurrency.test.ts`: love-limit race (two simultaneous loves
  with 1 slot left → one wins), double confirmPick idempotent (heat set once).
- `tests/e2e/smoke.spec.ts`: voting sections rewritten — love button, loves
  counter, ok/love on second member, nopes/block unchanged, forced pick,
  finish & re-pick now asserts heat ("+N past") instead of "10 of 10 points".
- No migration tests: nothing is migrated — the DB is reset (see Rollout);
  fresh DBs are covered by the sqlite auto-migrate path in `createTestDb`.

## Documentation

ARCHITECTURE.md updated in the same change (it is the source of truth):
§1 summary, §2 fixed-decisions row (voting model), §3.2 (pick/confirm — heat
replaces halved carryover), §3.4 (casting → voting levels), §4 (votes table,
games.heat, standingsJson shape), §7 (vote page rows, badges), §8 (fns table:
setVote), §10 constants line, §11 testing requirements, §14 status. The stale
`/next` route description in §7 is corrected to `/` while touching that
table. RUNBOOK gets a short note pointing at the Rollout section above
(reset + fresh first-admin via `SETUP_INVITE_TOKEN`).

## Sequencing (for the plan phase)

1. Config constants + engine rewrite + engine tests (pure, no DB).
2. Schema diff via `pnpm db:generate` (pure DDL) + service/rounds/fns,
   service tests. Local dev DBs are deleted, not migrated.
3. UI components + routes + explainer rewrite.
4. e2e rewrite; docs (ARCHITECTURE, RUNBOOK); then the Rollout above.

Each step passes `pnpm typecheck && pnpm test`; steps 3–4 additionally need
`pnpm build && pnpm test:e2e`.

## Left to the builder (my calls, correctable)

- Component names (`VotingVoteControls`) and exact row layout within the
  existing dark zinc/violet idiom.
- Whether `votes` rows store `level` text vs weight integer (text chosen —
  readable in DB dumps).
- The upsert's exact SQL shape (must stay a single guarded statement; D1
  batch rules in `src/server/db/batch.ts` apply only to runBatch, which this
  is not).
- Test file naming/structure within the conventions above.
