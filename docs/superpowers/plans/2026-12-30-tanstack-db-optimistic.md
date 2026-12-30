# Plan: TanStack DB for Optimistic Updates

**Goal:** Eliminate perceived lag on vote/nope/pick button presses using TanStack DB's built-in optimistic mutations with automatic rollback. UI updates instantly on click; server syncs in background; failures roll back automatically.

**User picked:** TanStack DB (post-1.0) over TanStack Query.

**Why TanStack DB over Query:** Optimistic by default (no `onMutate`/`onError` boilerplate), designed for TanStack Start + Drizzle (both already in this stack), live queries keep all components in sync automatically, single source of truth per record.

## Background

### Current pattern
1. User clicks "Love" → `setPending(true)` → `await setVote(...)` → `router.invalidate()` → UI updates
2. Feels laggy: UI waits for network round-trip before showing any change

### Target pattern with TanStack DB
1. User clicks "Love" → collection update applies instantly → UI changes immediately
2. Server sync runs in background via `onUpdate` handler
3. On success: confirmed, optimistic state becomes permanent
4. On failure: automatic rollback to pre-mutation state + error surface

### Key TanStack DB concepts
- **Collections**: Typed data stores loaded from server functions. Single source of truth.
- **Live queries**: `useLiveQuery` subscribes to collection changes. All components reading the same data update reactively.
- **Optimistic mutations**: `collection.update(id, draft => { ... })` applies instantly. The `onUpdate`/`onInsert`/`onDelete` handlers sync to server. Automatic rollback on failure.
- **Transactions**: `createTransaction({ mutationFn })` batches multiple mutations atomically.

## Architecture

### Collections to create

| Collection | Source server fn | Key mutations |
|---|---|---|
| `games` | `listGames` | vote, nope, create, update, delete, finish |
| `round` | `getRound` | pickNow, confirmPick (round status changes) |
| `me` | `getMe` | updateName, logout |

### Server function mapping

Existing server functions become the sync/mutation handlers:

```
listGames (GET)  → games collection sync
getRound (GET)   → round collection sync
getMe (GET)      → me collection sync

setVote (POST)   → games.onUpdate (myVote, score fields)
flagGame (POST)  → games.onUpdate (myFlag, flagCount fields)
unflagGame (POST)→ games.onUpdate (myFlag, flagCount fields)
createGame (POST)→ games.onInsert
updateGame (POST)→ games.onUpdate (title, pitch, trailer fields)
deleteGame (POST)→ games.onDelete
finishGame (POST)→ games.onUpdate (status field) + round sync
pickNow (POST)   → round.onUpdate (status field)
confirmPick (POST)→ round.onUpdate + games.onUpdate (status)
```

## Tasks

### Task 1: Install and set up TanStack DB
- `pnpm add @tanstack/db @tanstack/react-db`
- Create `src/lib/db/collections.ts` — collection definitions
- Create `src/lib/db/provider.tsx` — DbProvider wrapper for `__root.tsx`
- Set up SSR hydration (check TanStack DB SSR docs for the Start-specific pattern)

### Task 2: Define collections with sync from server functions

```tsx
// src/lib/db/collections.ts
import { createCollection } from '@tanstack/db'

export const gamesCollection = createCollection({
  id: 'games',
  schema: gameSummarySchema, // zod schema matching GameSummary
  getKey: (game) => game.id,
  sync: {
    sync: async ({ collection }) => {
      const games = await listGames({ data: {} })
      collection.insert(games)
    },
  },
  onUpdate: async ({ transaction }) => {
    for (const mutation of transaction.mutations) {
      const changes = mutation.changes
      if ('myVote' in changes) {
        await setVote({ data: { gameId: mutation.key, level: changes.myVote ?? 'none' } })
      }
      if ('myFlag' in changes) {
        if (changes.myFlag) {
          await flagGame({ data: { gameId: mutation.key } })
        } else {
          await unflagGame({ data: { gameId: mutation.key } })
        }
      }
      // ... other field mappings
    }
  },
  onInsert: async ({ transaction }) => {
    for (const mutation of transaction.mutations) {
      await createGame({ data: mutation.modified })
    }
  },
  onDelete: async ({ transaction }) => {
    for (const mutation of transaction.mutations) {
      await deleteGame({ data: { id: mutation.key } })
    }
  },
})
```

### Task 3: Create live query hooks

```tsx
// src/lib/db/hooks.ts
import { useLiveQuery } from '@tanstack/react-db'
import { gamesCollection, roundCollection } from './collections'

export function useGames() {
  return useLiveQuery((q) =>
    q.from({ games: gamesCollection }).select('*')
  )
}

export function useGame(id: string) {
  return useLiveQuery((q) =>
    q.from({ games: gamesCollection })
      .where(({ games }) => eq(games.id, id))
      .select('*')
  )[0]
}

export function useRound() {
  return useLiveQuery((q) =>
    q.from({ round: roundCollection }).select('*')
  )[0]
}
```

### Task 4: Migrate vote mutations to optimistic updates

**VotingVoteControls.tsx** — replace direct `setVote` call:

```tsx
// Before: await setVote(...) then router.invalidate()
// After:
function handleVote(level: 'ok' | 'love' | 'none') {
  gamesCollection.update(gameId, (draft) => {
    draft.myVote = level === 'none' ? null : level
    // Optimistically adjust score
    if (level === 'love') draft.score += LOVE_WEIGHT
    if (level === 'ok') draft.score += 1
    // ... adjust lovesLeft on round collection too
  })
  // Server sync happens automatically via onUpdate
  // Rollback is automatic on failure
}
```

**VotingNopeToggle.tsx** — same pattern:

```tsx
function handleToggle() {
  gamesCollection.update(gameId, (draft) => {
    draft.myFlag = !draft.myFlag
    draft.flagCount += draft.myFlag ? -1 : 1
  })
}
```

### Task 5: Migrate remaining mutations
- `NextPickPanel.tsx` — confirmPick → round + games collection updates
- `DashboardLifecyclePanel.tsx` — finishGame → games + round collection updates
- `GamesGameForm.tsx` — createGame/updateGame → games collection insert/update
- `GamesDeleteGameButton.tsx` — deleteGame → games collection delete
- `SettingsNameForm.tsx` — updateName → me collection update

### Task 6: Migrate data reading from loaders to live queries
- Replace `Route.useLoaderData()` with `useLiveQuery` hooks in components
- Loaders become thin: just ensure collection is synced (call `collection.preload()` or similar)
- Keep `router.invalidate()` for non-collection data (auth state, etc.)

### Task 7: Handle the juice timing rule
Current rule: "celebration only after server confirmation."

With TanStack DB:
- **Press feedback**: instant (optimistic update applies immediately)
- **Celebration** (HeartBurst, SparkleBurst, GG! stamp): fire in the `onUpdate` success callback, NOT on the optimistic update
- This preserves the existing rule: no celebration for failed mutations

```tsx
// In the collection's onUpdate handler:
onUpdate: async ({ transaction }) => {
  try {
    await setVote({ ... })
    // Server confirmed — fire celebration
    celebrationCallback?.()
  } catch (err) {
    // Automatic rollback happens here
    // No celebration
    throw err
  }
}
```

### Task 8: SSR hydration
- Research TanStack DB SSR pattern for TanStack Start
- Ensure collection data is dehydrated on server and hydrated on client
- Check for hydration mismatch issues
- The `router-query` skill mentions `setupRouterSsrQueryIntegration` for Query — check if TanStack DB has an equivalent

### Task 9: Verify
- `pnpm typecheck && pnpm test` — all 310 unit tests pass
- `pnpm build && pnpm test:e2e` — all 18 e2e tests pass
- Manual: vote buttons feel instant
- Manual: network throttle → error → rollback works
- Manual: celebrations still fire only after confirmation
- Manual: multiple components (vote page + dashboard) stay in sync

## Files

**Create:**
- `src/lib/db/collections.ts` — collection definitions
- `src/lib/db/hooks.ts` — live query hooks
- `src/lib/db/provider.tsx` — DbProvider wrapper

**Modify:**
- `package.json` — add `@tanstack/db`, `@tanstack/react-db`
- `src/routes/__root.tsx` — add DbProvider
- `src/components/VotingVoteControls.tsx` — optimistic vote
- `src/components/VotingNopeToggle.tsx` — optimistic nope
- `src/components/NextPickPanel.tsx` — optimistic pick
- `src/components/DashboardLifecyclePanel.tsx` — optimistic finish
- `src/components/GamesGameForm.tsx` — optimistic create/update
- `src/components/GamesDeleteGameButton.tsx` — optimistic delete
- `src/components/SettingsNameForm.tsx` — optimistic name update
- All route files — migrate from `useLoaderData` to live queries
- `tests/e2e/smoke.spec.ts` — update for timing changes

**Untouched:**
- All server functions (`src/server/`) — they become sync handlers, signatures unchanged
- Database schema, auth, rate limiting

## Risks

| Risk | Mitigation |
|---|---|
| SSR hydration mismatch | Research TanStack DB SSR docs thoroughly; test with `pnpm build && pnpm start` |
| Optimistic score calculation drift | Server is source of truth; sync corrects any drift. Keep optimistic math simple. |
| Juice celebrations firing on failed mutations | Fire celebrations in `onUpdate` success callback only, never on optimistic apply |
| E2E tests timing-sensitive | Tests may need `waitFor` adjustments for async sync |
| TanStack DB API churn (post-1.0) | Pin version; check changelog before upgrading |
| Learning curve | Team is small (invite-only app); one person learns the API |

## Rollback plan

If TanStack DB proves problematic:
1. Revert to current server-function + `router.invalidate()` pattern (git revert)
2. Or fall back to TanStack Query (plan exists at `2026-12-30-tanstack-query-optimistic.md`)
3. Or accept current latency with improved loading states (Option D from discussion)
