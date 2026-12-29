# Ok / Love / Nope Voting with Game Heat — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 10-point cast/budget voting system with Ok/Love/Nope levels (2 loves per member per round, worth 2; oks unlimited, worth 1) plus per-game heat that halves each round, with compact vote-row UI and a fresh-database rollout.

**Architecture:** One vote row per (member, game, round) in a new `votes` table (level enum, unique index); `games.heat` carries round-over warmth; `confirmPick`'s existing `runBatch` sets `heat = floor(frozenScore / 2)` on non-winners and deletes the closed round's votes. UI swaps the cast stepper for three toggle buttons (Ok / Love / Nope) and a loves-left counter. The database is reset, not migrated — no transform SQL.

**Tech Stack:** TanStack Start (React 19, server functions), Drizzle (sqlite + D1 dual driver, guarded single statements + `runBatch`), Zod, Tailwind v4, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-29-ok-love-nope-voting-design.md` — the plan argues from it; read it first. Its "Verified" claims were checked against this checkout on 2026-12-29.

## Global Constraints

- Every commit passes the standard check: `pnpm typecheck && pnpm test` (host toolchain, plain pnpm — see AGENTS.md).
- Domain constants live **only** in `src/lib/config.ts`; UI imports them, never hardcodes. New: `LOVE_LIMIT = 2`, `LOVE_WEIGHT = 2`, `HEAT_DIVISOR = 2`. Remove `BUDGET_PER_ROUND`, `PER_GAME_CAP`, `CARRYOVER_DIVISOR` (Task 2).
- Server-side imports use explicit `.ts` extensions and `import type`; unit tests import without the extension (repo convention).
- No `db.transaction`; no raw `sql` fragments as `runBatch` items. Guarded single statements with retry loops, exactly like the current `castPointsFor` pattern.
- Nope semantics unchanged: `NOPE_LIMIT = 2`, `NOPE_BLOCK_THRESHOLD = 2`, flags never affect scores.
- No comments in source files; keep the dark zinc/violet Tailwind idiom, `FeatureThing` component names.
- `src/routeTree.gen.ts` is generated — never hand-edit.
- No new rate limiters on voting fns (member limits are low priority per AGENTS.md).
- E2e (`pnpm test:e2e`, needs `pnpm build` first, port 4173 free) is only guaranteed green again after Task 6; Tasks 2–5 keep unit/type check green and may leave e2e temporarily red. Run e2e at Tasks 2 and 6.
- Commit on local `main`, one task = one commit, never push.

## Review Focus

The five failure modes the spec implies that no task's happy-path tests cover — each pinned by a test in the owning task:

1. **Love-limit race**: two concurrent `setVote("love")` with one slot left — exactly one must win (Task 3, concurrency test).
2. **Votes during picking / on non-backlog games**: must be rejected, never written (Task 3, service tests — guard survives even though UI hides the controls).
3. **Heat chaining and winner reset**: 4 → 2 → 1 → 0 across rounds; winner's heat resets to 0 (Task 3, rounds test).
4. **Old `standingsJson` snapshots** (created before this change, without `loves`/`oks`/`heat`) must still parse and display (Task 3, rounds test).
5. **Idempotent re-vote**: setting the same level twice is a no-op; ok→love keeps a single row (unique index backs it); "none" on no row is a no-op (Task 3, service tests).

Also spec-pinned: a backlog game added while the round is picking gets no heat update at confirm (`nextHeat(0) = 0`) — covered by Task 3's rounds test.

---

### Task 1: Engine — new vote math (additive, pure)

**Files:**
- Modify: `src/lib/config.ts` (add 3 constants; leave old ones until Task 2)
- Modify: `src/server/voting/engine.ts` (add new exports; leave old ones until Task 2)
- Test: `tests/voting/engine.test.ts` (add describe blocks; keep old ones until Task 2)

**Interfaces (produces — Task 2/3 consume):**
```ts
export type VoteLevel = "ok" | "love";
export interface VoteLike { userId: string; gameId: string; roundId: string; level: VoteLevel; }
export interface VoteStats { loves: number; oks: number; }
export function lovesLeft(userId: string, votes: readonly VoteLike[], roundId: string): number;
export function voteStats(gameId: string, votes: readonly VoteLike[]): VoteStats;
export function voteScore(stats: VoteStats, heat: number): number; // LOVE_WEIGHT*loves + oks + heat
export interface VoteCheckInput { userId: string; gameId: string; level: VoteLevel; gameStatus: GameStatus; roundStatus: RoundStatus; roundId: string; votes: readonly VoteLike[]; }
export function voteValidationError(input: VoteCheckInput): string | null;
export function nextHeat(frozenScore: number): number; // Math.floor(frozenScore / HEAT_DIVISOR)
// StandingEntry gains loves: number; oks: number; heat: number (buildStandings sort rule unchanged)
```

- [ ] **Step 1: Write failing tests** in `tests/voting/engine.test.ts` (new `describe` blocks, plain object fixtures like the existing ones):
  - `lovesLeft`: counts only my `level === "love"` rows in the round; `LOVE_LIMIT - loves` floor at 0 when over; ignores other members/rounds/oks.
  - `voteStats`: counts loves/oks per game from mixed votes.
  - `voteScore`: `{loves: 2, oks: 3}` + heat 2 → 9; heat 0 → 7; zero votes → heat passthrough.
  - `voteValidationError`: rejects non-backlog game, `picking`/`done` round; love when `lovesLeft === 0` and my existing vote on the game is not love; **accepts** love when I already love that game (re-set is free) and ok always (unlimited).
  - `nextHeat`: 4 → 2, 3 → 1, 1 → 0, 0 → 0.
  - `buildStandings` with the extended entries: sorts score desc, ties by earlier `createdAt`, entries carry `loves`/`oks`/`heat`.
- [ ] **Step 2: Run to verify failure** — `pnpm test tests/voting/engine.test.ts` (expected: imports fail, functions not defined).
- [ ] **Step 3: Implement** the exports above in `engine.ts` and the three constants in `config.ts` (`LOVE_LIMIT = 2`, `LOVE_WEIGHT = 2`, `HEAT_DIVISOR = 2`, each with the same one-line comment style as `NOPE_LIMIT`). Extend `StandingEntry` with `loves`/`oks`/`heat` (number, required). Extend `buildStandings`'s `StandingCandidate` mapping to pass them through. Do not remove any existing export.
- [ ] **Step 4: Run tests, verify pass** — `pnpm test tests/voting/engine.test.ts`, then `pnpm typecheck && pnpm test`.
- [ ] **Step 5: Commit** — `git add src/lib/config.ts src/server/voting/engine.ts tests/voting/engine.test.ts && git commit -m "Add ok/love vote math and heat decay to the voting engine"`

### Task 2: Schema + migration + seed (fresh database)

**Files:**
- Modify: `src/server/db/schema.ts` (add `votes` table + `games.heat`; remove `casts`)
- Modify: `src/server/db/seed.ts` (seed `votes` instead of `casts`)
- Create: `drizzle/` migration (generated)
- Test: none new (schema is exercised by Task 3's service tests; seed is demo-only)

**Interfaces (produces):**
```ts
// schema.ts
export const votes = sqliteTable("votes", {
  id: text("id").primaryKey(),           // nanoid
  userId: text("user_id").notNull(),
  gameId: text("game_id").notNull(),
  roundId: text("round_id").notNull(),
  level: text("level", { enum: ["ok", "love"] }).notNull(),
  castAt: integer("cast_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
}, (t) => [
  uniqueIndex("votes_member_game_round_idx").on(t.userId, t.gameId, t.roundId),
  index("votes_game_round_idx").on(t.gameId, t.roundId),
]);
// games gains: heat: integer("heat").notNull().default(0)
```

**Consumes:** nothing from Task 1. NOTE: this task leaves `src/` not compiling (services still import `casts`) — it exists to generate the migration and must be committed **together with** Task 3's service swap or squashed into it. Steps below generate the artifacts; the commit happens in Task 3. Alternative for the implementer: do Tasks 2+3 as one working session and one commit — allowed if cleaner.

- [ ] **Step 1: Edit `schema.ts`** — add `votes` and `games.heat` exactly as above; delete the `casts` table. Remove the now-unused `carried`-related schema helpers if any.
- [ ] **Step 2: Generate the migration** — `pnpm db:generate`. Verify the generated SQL is pure DDL (CREATE TABLE votes, ALTER TABLE games ADD heat, DROP TABLE casts) with **no data-transform statements**; if drizzle-kit emits anything data-shaped, stop and re-check the schema edit.
- [ ] **Step 3: Reset local dev DB** — `rm -f data/app.db` (owner-confirmed: no data worth preserving; `getDb()` auto-migrates a fresh one).
- [ ] **Step 4: Update `seed.ts`** — replace the `casts` inserts (~L147–215) with `votes` rows: each demo member gets oks and at most `LOVE_LIMIT` loves per round, levels chosen so the demo standings look like the design's sample round (one frontrunner with 2 loves, a runner-up, rest oks). Import `LOVE_LIMIT` from `../lib/config.ts`; never hardcode.
- [ ] **Step 5: Verify** — `pnpm typecheck` is expected to FAIL on `casts` imports in `src/server/voting/{service,rounds}.ts` and `src/server/games/service.ts` (fixed in Task 3). `pnpm test` similarly. Do not commit yet.

### Task 3: Server swap — setVote, heat on confirm, round state (with Task 2's commit)

**Files:**
- Modify: `src/server/voting/schemas.ts`, `fns.ts`, `service.ts`, `rounds.ts`
- Modify: `src/server/games/service.ts` (summaries, voters list, deletion)
- Modify: `src/server/auth/users.ts` (`getUnspentPoints` → `getLovesLeft`)
- Modify: `src/lib/types.ts` (`GameSummary`, `GameDetail`)
- Delete: old engine/config exports and their tests
- Test: rewrite `tests/voting/casting.test.ts` → `tests/voting/setvote.test.ts`; update `tests/voting/{rounds,concurrency}.test.ts`, `tests/voting/flags.test.ts` (only if it touches casts)

**Interfaces (consumes Task 1; produces for Tasks 4–6):**
```ts
// schemas.ts
export const setVoteInputSchema = z.object({ gameId: gameIdSchema, level: z.enum(["ok", "love", "none"]) });
// fns.ts (server fn, POST, withSession) — castPoints/revokePoints/uncastPoint deleted
export const setVote = ...handler: setVoteFor(getDb(), context.user.id, data.gameId, data.level)
// rounds.ts
export async function getLovesLeft(db: DB, userId: string): Promise<number>; // replaces getUnspentPoints
// service.ts
export async function setVoteFor(db: DB, userId: string, gameId: string, level: VoteLevel | "none"): Promise<{ lovesLeft: number }>;
// RoundState.round: { id; status; openedAt; lovesLeft; standings? }  (unspentPoints → lovesLeft)
// GameSummary: myPoints → myVote: VoteLevel | null; adds loves: number; oks: number; heat: number; score = LOVE_WEIGHT*loves + oks + heat
// GameDetail: casters → voters: { userId: string; name: string; level: VoteLevel }[]; myCasts deleted; myVote inherited
// getMe (auth/users.ts L65): unspentPoints → lovesLeft
```

- [ ] **Step 1: Write failing service tests** (`tests/voting/setvote.test.ts`, using `createTestDb()` + `tests/helpers/` patterns from the old `casting.test.ts`):
  - ok vote creates one row; re-ok is a no-op (same row, level unchanged); ok→love updates in place; love→ok updates in place; `"none"` deletes; `"none"` with no row is a no-op.
  - love limit: third distinct-game love rejected with a message naming the limit; two loves then removing one (`"none"`) then a third love succeeds.
  - rejection: vote while a round is `picking`; vote on a `playing`/`finished` game — both throw, nothing written.
  - `getRoundStateFor`: returns `lovesLeft`, `myVote`, per-game `loves`/`oks`/`heat`, `score` includes heat.
- [ ] **Step 2: Write failing rounds tests** (update `tests/voting/rounds.test.ts`):
  - `confirmPick`: winner → `playing` with `heat = 0`; every other backlog game in standings gets `heat = floor(score/2)`; all of the closed round's `votes` rows are gone; a game **not** in standingsJson keeps `heat` unchanged.
  - Heat chain: round with runner-up score 4 → confirm → heat 2; next round nobody votes, close + confirm → heat 1; again → 0.
  - `closeOpenRound` standings entries carry `loves`/`oks`/`heat` and score = `LOVE_WEIGHT*loves + oks + heat`.
  - Old-snapshot tolerance: `parseStandings` on a JSON string without `loves`/`oks`/`heat` returns entries (fields default 0) — pin with a literal old-shape JSON fixture.
- [ ] **Step 3: Write failing concurrency tests** (update `tests/voting/concurrency.test.ts`): two parallel `setVoteFor(…, "love")` on different games with one slot left → exactly one row lands (loser gets the limit error or a clean retry-failure); double `confirmPick` → heat applied once (idempotent, same guarded-claim pattern as today).
- [ ] **Step 4: Run tests, verify they fail** — `pnpm test tests/voting/` (import/compile failures first; after implementing schemas, assertion failures).
- [ ] **Step 5: Implement the server swap.** Key shapes:
  - `setVoteFor`: same retry-loop skeleton as today's `castPointsFor` (5 attempts, re-read state, throw the engine's message). Three guarded single statements: `"none"` → guarded DELETE of my `(user, game, round)` row under `roundOpenCondition`; no row → guarded `INSERT INTO votes … SELECT <id, user, game, round, level, now> WHERE EXISTS(round open) AND NOT EXISTS(picking round) AND EXISTS(game backlog)` plus, for `"love"`, `AND (SELECT COUNT(*) FROM votes WHERE user_id = ? AND round_id = ? AND level = 'love') + 1 <= LOVE_LIMIT`; existing row → guarded `UPDATE votes SET level = ?` with the same guards (love guard `+1 <= LOVE_LIMIT` only when the existing level is not already `"love"`). Return `{ lovesLeft }` computed fresh after the write.
  - `getRoundStateFor` + `buildSummaries`: vote reads **scoped to the current round id** (`and(eq(votes.roundId, current.id))` — today's unscoped read was only legal because confirm re-pointed rows); per game compute `voteStats`, read `games.heat`, `voteScore`; `myVote` from my row.
  - `closeOpenRound`: candidates now `{ gameId, score: voteScore(stats, game.heat), flagCount, loves, oks, heat: game.heat, createdAt }` → `buildStandings`.
  - `confirmPick`: keep the guarded claim and `ensureOpenRound` exactly; the `runBatch` becomes: winner `UPDATE games SET status='playing', startedAt, decidedAt, heat=0`; for each non-winner standings entry `UPDATE games SET heat = nextHeat(entry.score)`; one `DELETE FROM votes WHERE round_id = pickingRound.id`. All as drizzle statement objects (no raw `sql` fragments as batch items).
  - `rounds.ts` `getUnspentPoints` → `getLovesLeft` (loves count via `lovesLeft` engine fn); `fns.ts` re-export renamed; `auth/users.ts` `getMe` field `unspentPoints` → `lovesLeft`.
  - `games/service.ts`: its own summary builder (L61–88) swaps casts→votes with the same round-scoped stats; detail `casters`→`voters` with `level` (sort: loves first then name, or points-equivalent desc then name — builder's choice, keep it stable); deletion batch (L286) deletes `votes` where `casts` was deleted. Do **not** delete vetoes/media rows logic.
  - `fns.ts`: add `setVote` (POST, `withSession`, `schemaValidator(setVoteInputSchema)`); delete `castPoints`/`revokePoints`/`uncastPoint` and their schemas.
  - Delete from `engine.ts`: `unspentBudget`, `activePointsForMemberOnGame`, `castValidationError`, `halvePoints`, `carryoverPoints`, `CastLike`/`CastCheckInput`; delete `BUDGET_PER_ROUND`/`PER_GAME_CAP`/`CARRYOVER_DIVISOR` from config; delete the corresponding old tests in `engine.test.ts`. Sweep: `grep -rn "BUDGET_PER_ROUND\|PER_GAME_CAP\|CARRYOVER_DIVISOR\|castPoints\|uncastPoint\|revokePoints\|myPoints\|unspentPoints" src/ tests/` must return only the new-code hits you intended (UI hits are Task 4/5 — if `pnpm typecheck` fails on components, fix minimally: rename props/usages so it compiles; the real UI redesign is Task 4).
- [ ] **Step 6: Run full gate** — `pnpm typecheck && pnpm test` green. If the standard check is green, commit Tasks 2+3 together: `git commit -m "Replace point casting with ok/love votes and per-game heat"` (schema, migration, seed, server, tests — one coherent cutover).
- [ ] **Step 7: Smoke the built app** (catches what unit tests can't): `pnpm build && pnpm test:e2e` — e2e **will fail** on the old voting assertions (fixed in Task 6); confirm failures are only the expected string/selector misses, not crashes (a crash means a server fn/schema bug — fix before proceeding). Port 4173 must be free.

### Task 4: Vote-page redesign — compact rows, breakdown badges, loves-left

**Files:**
- Create: `src/components/VotingVoteControls.tsx`, `src/components/VotingBreakdownBadge.tsx`, `src/components/VotingGameRow.tsx`
- Delete: `src/components/VotingCastStepper.tsx`
- Modify: `src/components/GamesGameCard.tsx` (readOnly variant), `src/components/VotingNopeToggle.tsx` (only if restyling needed for rows), `src/routes/vote/index.tsx`, `src/routes/backlog.tsx` (header chip copy)

**Interfaces:**
```tsx
// VotingVoteControls — the single voting control (replaces the stepper everywhere)
interface VotingVoteControlsProps { gameId: string; myVote: VoteLevel | null; lovesLeft: number; onDone?: () => void; }
// Buttons: Ok (aria-pressed={myVote === "ok"}), Love (aria-pressed={myVote === "love"}),
// Nope handled separately by VotingNopeToggle. Clicking the pressed Ok/Love button again
// calls setVote with "none" (removes my vote). Love disabled (title "Loves used") when
// lovesLeft === 0 && myVote !== "love". Calls setVote from server/voting/fns, then
// router.invalidate(); pending/error states exactly like the old stepper.
// VotingBreakdownBadge
interface VotingBreakdownBadgeProps { loves: number; oks: number; heat: number; }
// Renders "2♥ · 3 ok · +2 past" — heat segment only when heat > 0; zero votes → "—" or empty.
// VotingGameRow — one compact backlog row for /vote (design sketch in spec §UI):
interface VotingGameRowProps { game: GameSummary; lovesLeft: number; maxScore: number; }
// cover thumb (32–48px) or initial, title link to /games/$id, breakdown badge, score bar,
// [Ok][Love] controls + Nope toggle, "Blocked" badge inline (not absolute) when game.blocked.
```

- [ ] **Step 1: Implement the three components** per the interfaces above, following the existing dark idiom (look at `VotingCastStepper`'s pending/error/`run` pattern and copy it into `VotingVoteControls`; `VotingNopeToggle` stays as-is beside the controls).
- [ ] **Step 2: Rewire `/vote`** (`src/routes/vote/index.tsx`): header line becomes `You have {lovesLeft} of {LOVE_LIMIT} loves left — oks are unlimited.` (picking/empty variants keep their existing messages, s/points/votes/ where copy says "cast points": "Nobody has voted yet — mark the games you want to play."); replace the `GamesGameCard` grid with `VotingGameRow` list (`space-y-2`, single column; keep the two-tier "Added this round" / "The older backlog" sections and `splitVotingTiers`); blocked chip moves inside the row.
- [ ] **Step 3: Rewire `/backlog`** (`src/routes/backlog.tsx`): header chip `Loves left {lovesLeft} / {LOVE_LIMIT}`; "Cast points" button label → "Vote"; `GamesGameCard` gets `lovesLeft` instead of `unspentPoints` and its readOnly footer shows my vote ("♥ from you" / "ok from you") instead of "`{myPoints} pts` from you".
- [ ] **Step 4: Verify** — `pnpm typecheck && pnpm test`; then `pnpm dev` and click through: ok toggles, love maxes at 2 with "Loves used" disabled state, un-press removes, nope blocks at 2, blocked badge shows. Kill the dev server.
- [ ] **Step 5: Commit** — `git add -A src/components/VotingVoteControls.tsx src/components/VotingBreakdownBadge.tsx src/components/VotingGameRow.tsx src/routes/vote/index.tsx src/routes/backlog.tsx src/components/GamesGameCard.tsx && git rm src/components/VotingCastStepper.tsx && git commit -m "Redesign the vote page around compact ok/love rows"`

### Task 5: Other surfaces — dashboard, pick panel, swipe review, game detail

**Files:**
- Modify: `src/components/DashboardVoteCta.tsx`, `src/components/DashboardStandingsPreview.tsx`, `src/routes/index.tsx`, `src/components/NextPickPanel.tsx`, `src/components/NextStandingsList.tsx`, `src/components/SwipeReview.tsx`, `src/routes/swipe.tsx`, `src/routes/games/$id/index.tsx`, `src/components/DashboardLifecyclePanel.tsx` (copy only)

**Interfaces:** consume `VotingVoteControls`, `VotingBreakdownBadge`, `GameSummary.myVote`/`loves`/`oks`/`heat`, `getRound().round.lovesLeft`, `getMe().lovesLeft`.

- [ ] **Step 1: Dashboard.** `DashboardVoteCta` props `unspentPoints` → `lovesLeft`; copy: `{lovesLeft} of {LOVE_LIMIT} loves left` / when 0: `Both loves used — oks are open.`; prominent variants keep their structure, "Cast your points" button → "Vote". `DashboardStandingsPreview` rows add `VotingBreakdownBadge` after the score bar. `src/routes/index.tsx`: pass `lovesLeft`; add an "Add game" `Link` to `/games/new` (same secondary-link styling as `NextPickNowButton`'s row) in the dashboard header/actions area — the dashboard must surface: current game, top standings, vote CTA, add game. `DashboardLifecyclePanel` L53 "cast your points" → "vote"; L81 freeze copy s/points/votes/.
- [ ] **Step 2: Pick surfaces.** `NextPickPanel` meta line (L113–116) → `{score} points · <VotingBreakdownBadge> · {flagCount} nopes` (use the badge component; keep "Top eligible"/"Blocked" logic untouched). `NextStandingsList` adds the badge per row.
- [ ] **Step 3: Swipe review.** `SwipeReview`: "Remaining budget" section → "Loves left {lovesLeft} / {LOVE_LIMIT}"; each liked row replaces `VotingCastStepper` with `VotingVoteControls`; intro copy "Assign points from your budget…" → "Mark the games you liked — ok or love. You can change votes any time until the pick." `src/routes/swipe.tsx` L148/L261 "assign points" copy → "vote".
- [ ] **Step 4: Game detail.** `src/routes/games/$id/index.tsx`: replace stepper import/usage with `VotingVoteControls` (`myVote={game.myVote}`, `lovesLeft` from `me.lovesLeft`); header line → `{score} points from the group · {me.lovesLeft} of {LOVE_LIMIT} loves left`; "Who cast points here" → "Who voted", list shows ♥ or "ok" per voter instead of points; empty state "Nobody has voted here yet."
- [ ] **Step 5: Verify** — `pnpm typecheck && pnpm test`; `pnpm dev` click-through of dashboard, pick flow (pickNow → panel → confirm), swipe review, detail page. Kill dev server.
- [ ] **Step 6: Commit** — `git add -A src/components src/routes && git commit -m "Carry ok/love voting through dashboard, picking, swipe and detail pages"`

### Task 6: Explainer + e2e suite

**Files:**
- Modify: `src/routes/vote/how-it-works.tsx`
- Modify: `tests/e2e/smoke.spec.ts`

- [ ] **Step 1: Rewrite the explainer** (`/vote/how-it-works`), all numbers from config imports:
  - Intro: mark each backlog game ok or love; the highest-backed eligible game is preselected when the admin picks.
  - Bullets: `LOVE_LIMIT` loves per round, each worth `LOVE_WEIGHT`; oks unlimited and worth 1 — the tie-breaker; votes change freely until the admin closes the round; one round runs per playthrough, always open while a game plays; nopes (`NOPE_LIMIT` active each, `NOPE_BLOCK_THRESHOLD` blocks a pick); **heat** — "games that did well but didn't win keep half their score as warmth (`+N past`) and fade each round"; the admin confirms the top eligible game but can pick any backlog game; Tinder Mode likes never vote.
- [ ] **Step 2: Rewrite the e2e voting sections** (`smoke.spec.ts` L231–459 per the inventory; join/auth/lifecycle sections untouched). New scenario spine, same fixtures:
  - Vote page: member 1 clicks "Love" on game A (asserts aria-pressed + loves counter "1 of 2 loves left"), "Ok" on game B; member 2 "Love" on A — score bar `aria-valuenow` reflects `LOVE_WEIGHT*2 + 0` heat = 4; third distinct-game love is rejected/disabled ("Loves used"); re-click pressed Love removes.
  - Nopes: two members nope game A → "Blocked" badge (unchanged assertions, adapted selector to the row).
  - Forced pick: "Pick now" → frozen standings (badge text `1♥ · 1 ok`), member sees no radios, admin's "Top eligible" prefill is the runner-up (A blocked), confirm → "Now playing".
  - Finish & re-pick: after finish, standings show the runner-up with `+2 past` (heat = floor(4/2)); second forced close + confirm; loves counter back to `2 of 2`.
  - `/backlog` read-only: no "Love"/"Ok" buttons; "Loves left" chip.
  - Sweep first: `grep -n "point\|cast\|Cast\|budget\|10" tests/e2e/smoke.spec.ts` and update every hit that asserts removed strings.
- [ ] **Step 3: Run the full gate** — `pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e` (port 4173 free). All green.
- [ ] **Step 4: Commit** — `git add src/routes/vote/how-it-works.tsx tests/e2e/smoke.spec.ts && git commit -m "Rewrite the voting explainer and e2e suite for ok/love voting"`

### Task 7: Documentation + rollout notes

**Files:**
- Modify: `docs/ARCHITECTURE.md`, `docs/RUNBOOK.md`

- [ ] **Step 1: Update ARCHITECTURE.md** (section map with line ranges is in the spec's inventory): §1 (L32/L54 points-budget mentions), §2 fixed-decisions voting row (L72), §3.2 pick/confirm (L112–168 — halved carryover → heat `floor(score / HEAT_DIVISOR)`, votes deleted at confirm), §3.4 casting → voting levels (L182–200), §4 data model (rounds L315, casts L337 → votes table, games.heat, standingsJson shape incl. loves/oks/heat), §7 UI (L612–666: vote rows, badges; correct the stale `/next` row to `/`), §8 fns table (castPoints/revokePoints/uncastPoint → `setVote` `{gameId, level}`), §10 constants line (L779: "`LOVE_LIMIT` 2, `LOVE_WEIGHT` 2, `HEAT_DIVISOR` 2, 2-flag member limit and block threshold"), §11 testing requirements (L835–849), §14 status note.
- [ ] **Step 2: Update RUNBOOK.md** — replace any "unspent points" wording in the fn table; add a short "Voting reset rollout" note: remote D1 is wiped (all tables + `d1_migrations`), CI re-applies migrations, first admin joins via the `SETUP_INVITE_TOKEN` link (re-add the secret first if deleted — CF-DEPLOY.md §3), delete the secret after joining.
- [ ] **Step 3: Verify** — `pnpm typecheck && pnpm test` (docs don't affect it; run anyway as the final gate), and proofread the two docs against the spec one final time.
- [ ] **Step 4: Commit** — `git add docs/ARCHITECTURE.md docs/RUNBOOK.md && git commit -m "Document ok/love voting, heat decay and the reset rollout"`

## Rollout (after all tasks — owner-driven, not a commit)

Per the spec's Rollout section: wipe remote D1 (all app tables + `d1_migrations`) or recreate the DB; ensure the `SETUP_INVITE_TOKEN` GitHub secret exists (fresh `openssl rand -hex 24` if it was deleted); push `main` → CI migrates + deploys; open `https://<worker>/join/<token>` to become first admin (a reserved recovery link is issued automatically); delete the secret and push; invite the group from `/settings`.

## Self-Review Notes

- Spec coverage: constants (T1), votes/heat schema + reset (T2), setVote/engine/service/rounds (T1/T3), preselect-override unchanged (T3 keeps guarded claim; T5 badge only), UI rows/badges/loves-left/disabled-love (T4), dashboard incl. add-game (T5), swipe review (T5), detail page (T5), explainer (T6), e2e (T6), ARCHITECTURE/RUNBOOK (T7), rollout (above). Non-goals respected: no nope changes, no catalog merge, no heat UI editing.
- Deliberate task coupling: T2+T3 commit together (schema cutover is atomic for typecheck); noted inline.
- Type consistency: `VoteLevel`/`VoteLike` names, `lovesLeft` (not lovesUsed), `myVote`, `voters` (not casters) used uniformly from T3 onward.
