# Tinder Mode applies votes immediately — design

Date: 2026-12-31. Decided with the owner across the brainstorm conversation
(2026-12-31); inventory of current code verified on this checkout the same day.

## Intent and why

Votes are non-committal — changeable any time until the admin picks — so
deferring them to an end-of-session review screen adds a second pass without
adding safety. Tinder Mode becomes a fast ballot: each swipe decision
immediately sets the member's state on that game. The owner confirmed
(2026-12-31) the "active signal" semantics: every decision is definitive, not
a soft hint, and the review screen goes away.

## Decision semantics (as decided with the owner)

| Decision | Input | Vote effect | Flag effect | Swipe record |
|---|---|---|---|---|
| **Like** | swipe right / → / button | cast **ok** — downgrades an existing love | clears my flag | `liked = true` |
| **Pass** | swipe left / ← / button | withdraws my vote | — | `liked = false` |
| **Love** | button / ↑ | cast **love** (spends `lovesLeft`) | clears my flag | `liked = true` |
| **Nope** | button / ↓ | withdraws my vote | flags the game | `liked = false` |

- **Fully exclusive** (owner-confirmed): after any decision, my state on the
  game is exactly one of `ok` / `love` / `noped` / `none`. Like and Love
  clear my nope flag on that game; Nope withdraws my vote. (The vote/backlog
  page keeps today's independent vote + flag controls — making those
  exclusive too is separate scope.)
- Limits stay server-enforced via the existing guards (`setVoteFor`,
  `flagGameFor`); the client additionally disables Love when `lovesLeft = 0`
  and the game isn't already my love, and Nope at `NOPE_LIMIT` active flags.
- Nope on a game I already flagged: the button shows an active "Noped" state
  and is disabled; Pass/Like/Love still advance the card (my call).
- **Review screen removed** (owner-confirmed): end of deck — or "Done" anytime
  — shows a simple summary: counts of each decision this session, loves left,
  links to `/vote` and `/backlog`. `SwipeReview.tsx` and `mergeLikedCards`
  are deleted; the footer line "Liking never votes — you ok or love the games
  you liked at the end" is replaced with the new semantics.

## Approaches considered

- **One combined server function (chosen).** `applySwipeDecision`
  `{ gameId, decision }` → a service that reuses the existing guarded helpers.
  One round trip per card, one error surface, all invariants (love limit,
  flag limit, round status, backlog-only) enforced in one place.
- **Client orchestrates the existing fns** (`recordSwipe` + `setVote` +
  `flagGame`). Rejected: 2–3 round trips per card, and partial failures
  (swipe saved, vote failed) leave mixed state the UI must reconcile.

## Service and server functions

- `src/server/voting/schemas.ts`: `applySwipeDecisionInputSchema` =
  `{ gameId, decision: enum ["like", "pass", "love", "nope"] }`.
- `src/server/voting/service.ts`: `applySwipeDecisionFor(db, userId, gameId,
  decision)`:
  - Upfront checks: game exists and is `backlog`; no round is `picking`
    (all four decisions touch votes, so this matches `setVoteFor`'s
    "Voting is closed while the group picks" error). My call: this makes
    swipe-Nope unavailable during picking even though the vote page still
    allows flagging then — accepted; picking is brief and admin-driven.
  - Applies the decision through the existing helpers, **vote/flag changes
    first, `recordSwipeFor` last**, so a failure never marks a game seen
    without its decision applied. Every step is idempotent, so a client
    retry converges; on error the card does not advance.
    - like: `setVoteFor(ok)` → `unflagGameFor` → `recordSwipeFor(true)`
    - pass: `setVoteFor(none)` → `recordSwipeFor(false)`
    - love: `setVoteFor(love)` → `unflagGameFor` → `recordSwipeFor(true)`
    - nope: `flagGameFor` → `setVoteFor(none)` → `recordSwipeFor(false)`
  - Returns `{ lovesLeft, myFlags }` so the client can sync its counters.
- `src/server/voting/fns.ts`: `applySwipeDecision` (`withSession` +
  validator). `recordSwipe`, `resetMySwipes`, `getSwipeDeck` stay
  (`resetMySwipes` powers "Start over").
- `RoundState.round` gains `myFlags` (my active flag count) so the swipe
  loader can disable Nope at the limit (my call; also useful on the vote
  page later).

## UI

- `src/routes/swipe.tsx`: `handleSwipe(liked)` becomes
  `handleDecision(decision)`; four buttons under the card — Pass, Like, plus
  the extra **Love** and **Nope** buttons the owner asked for; keyboard
  ← / → / ↑ / ↓. Fly-out direction: like/love fly right, pass/nope fly left
  (my call). The card awaits the server before advancing (as today).
- `src/components/SwipeSession.ts`: the reducer drops `liked: SwipeCard[]`
  and the `review` phase; it tracks per-session decision counts
  (`{ liked, loved, noped, passed }`) for the summary. Phases become
  `swiping | done | empty-deck | empty-backlog`. `mergeLikedCards` deleted.
- `src/components/SwipeReview.tsx`: deleted.
- `src/lib/mutations.ts`: `useApplySwipeDecision` with an optimistic update
  of the round query cache (pattern of `useSetVote`/`useFlagGame`): patch
  the cached ranked summaries (`myVote`, `myFlag`, `flagCount`,
  `loves`/`oks`/`score`) and `lovesLeft`; roll back on error.
- `SwipeCard` already carries `myVote`, `myFlag`, `flagCount`, `blocked` —
  the card buttons can show current state (e.g. a loved game shows the Love
  button active).

## Tests

- `tests/voting/swipes.test.ts`: extend with `applySwipeDecisionFor` cases —
  each decision's vote/flag/swipe effects; exclusivity (like clears my flag,
  nope withdraws my vote, love downgrade path); love-limit refusal leaves
  vote and swipe untouched; picking-round refusal before any writes;
  idempotent retry after a simulated failure.
- `tests/swipe/session.test.ts`: reducer rewritten for decision counts and
  the `done` phase; `mergeLikedCards` tests deleted.
- `tests/e2e/smoke.spec.ts`: the "member swipes the deck, reviews likes,
  votes from the review screen" test is rewritten — swipes now cast votes
  directly (assert vote/flag state after like/pass/love/nope via the vote
  page); review-screen assertions removed.

## Documentation

ARCHITECTURE.md updated in the same change (it is the source of truth):
§1 swipe-mode bullet ("Liking doesn't vote" → decisions apply votes),
§4 `swipes` row, §7 `/swipe` route-table row (four decisions, summary
instead of review screen), §8 fns table (add `applySwipeDecision`), §11
testing requirements and the T6 swipe entries.

## Sequencing (for the plan phase)

1. Schemas + service + fns + unit tests (`pnpm typecheck && pnpm test`).
2. Session reducer + swipe route UI + mutation + reducer tests.
3. e2e rewrite + ARCHITECTURE.md; then `pnpm build && pnpm test:e2e`.

## Left to the builder (my calls, correctable)

- Button order/layout under the card and exact summary-screen copy, within
  the existing dark zinc/violet idiom.
- The exact shape of the optimistic cache patch.
- Whether the summary screen's decision counts persist across a
  "Start over" (proposal: they reset with the session).
