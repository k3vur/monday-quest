# Plan: TanStack Query for Optimistic Updates

**Goal:** Eliminate perceived lag on vote/nope/pick button presses using TanStack Query's optimistic mutation pattern. UI updates instantly on click; server syncs in background; failures roll back automatically.

**User picked:** TanStack Query (Option A) — the documented standard integration pattern.

**Why Query over DB:** Mature, well-documented, the `router-query` skill in `.agents/skills/` covers the exact SSR setup. Cache-based — all components reading the same query stay in sync automatically.

## Background

### Current pattern
1. User clicks "Love" → `setPending(true)` → `await setVote(...)` → `router.invalidate()` → UI updates
2. Feels laggy: UI waits for network round-trip before showing any change

### Target pattern with TanStack Query
1. User clicks "Love" → `onMutate` fires: cancel queries, snapshot, optimistic cache update → UI changes immediately
2. Server call runs in background via `mutationFn`
3. On success: `onSettled` invalidates → fresh data syncs
4. On failure: `onError` rolls back to snapshot + error surfaces

### Key integration points (from `.agents/skills/router-query/SKILL.md`)
- `createRootRouteWithContext<{ queryClient: QueryClient }>()` — double parentheses factory pattern
- QueryClient created inside `createRouter` factory (SSR-safe, no module-level singleton)
- `defaultPreloadStaleTime: 0` — let Query manage freshness, not Router's preload cache
- `setupRouterSsrQueryIntegration` from `@tanstack/react-router-ssr-query` for SSR dehydration/hydration/streaming
- Loaders call `queryClient.query({ ...options, staleTime: 'static' })`
- Components use `useSuspenseQuery(queryOptions)`

## Architecture

### Query keys

| Query key | Data | Source server fn |
|---|---|---|
| `['round']` | Round state + ranked games | `getRound` |
| `['games']` | All games list | `listGames` |
| `['games', id]` | Single game detail | `getGame` |
| `['me']` | Current user | `getMe` |

### Mutation mapping

| Mutation | Server fn | Optimistic update | Invalidation |
|---|---|---|---|
| `useSetVote` | `setVote` | Update game's `myVote`, `score`; update `lovesLeft` | `['round']`, `['games']` |
| `useFlagGame` | `flagGame`/`unflagGame` | Update game's `myFlag`, `flagCount`, `blocked` | `['round']`, `['games']` |
| `useConfirmPick` | `confirmPick` | Update round status, game status | `['round']`, `['games']` |
| `useFinishGame` | `finishGame` | Update game status, round state | `['round']`, `['games']` |
| `useCreateGame` | `createGame` | Add game to list | `['games']`, `['round']` |
| `useUpdateGame` | `updateGame` | Update game fields | `['games', id]`, `['games']` |
| `useDeleteGame` | `deleteGame` | Remove from list | `['games']`, `['round']` |
| `useUpdateName` | `updateName` | Update me.name | `['me']` |

## Tasks

### Task 1: Install dependencies
```bash
pnpm add @tanstack/react-query @tanstack/react-router-ssr-query
```

### Task 2: Set up QueryClient in router

**`src/router.tsx`** — create router factory with QueryClient:

```tsx
import { QueryClient } from '@tanstack/react-query'
import { createRouter } from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { routeTree } from './routeTree.gen'

export function createAppRouter() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: 1,
      },
    },
  })

  const router = createRouter({
    routeTree,
    defaultPreloadStaleTime: 0,
    context: { queryClient },
  })

  setupRouterSsrQueryIntegration({ router, queryClient })

  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>
  }
}
```

### Task 3: Update root route for context

**`src/routes/__root.tsx`** — use `createRootRouteWithContext`:

```tsx
import { createRootRouteWithContext } from '@tanstack/react-router'
import type { QueryClient } from '@tanstack/react-query'

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient
}>()({
  beforeLoad: async ({ location }) => { /* existing auth check */ },
  head: () => ({ /* existing */ }),
  shellComponent: RootDocument,
})
```

### Task 4: Define query options

**`src/lib/queries.ts`** — central query option definitions:

```tsx
import { queryOptions } from '@tanstack/react-query'
import { getRound, getMe } from '../server/voting/fns'
import { listGames, getGame } from '../server/games/fns'

export const roundQueryOptions = queryOptions({
  queryKey: ['round'],
  queryFn: () => getRound({ data: {} }),
})

export const gamesQueryOptions = queryOptions({
  queryKey: ['games'],
  queryFn: () => listGames({ data: {} }),
})

export const gameQueryOptions = (id: string) => queryOptions({
  queryKey: ['games', id],
  queryFn: () => getGame({ data: { id } }),
})

export const meQueryOptions = queryOptions({
  queryKey: ['me'],
  queryFn: () => getMe({ data: {} }),
})
```

### Task 5: Define mutation hooks with optimistic updates

**`src/lib/mutations.ts`** — mutation hooks:

```tsx
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { setVote, flagGame, unflagGame } from '../server/voting/fns'

export function useSetVote() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ gameId, level }: { gameId: string; level: 'ok' | 'love' | 'none' }) =>
      setVote({ data: { gameId, level } }),
    onMutate: async ({ gameId, level }) => {
      await queryClient.cancelQueries({ queryKey: ['round'] })
      await queryClient.cancelQueries({ queryKey: ['games'] })

      const previousRound = queryClient.getQueryData(['round'])
      const previousGames = queryClient.getQueryData(['games'])

      // Optimistically update round data
      queryClient.setQueryData(['round'], (old: any) => {
        if (!old) return old
        return {
          ...old,
          ranked: old.ranked.map((g: any) =>
            g.id === gameId
              ? { ...g, myVote: level === 'none' ? null : level }
              : g
          ),
        }
      })

      return { previousRound, previousGames }
    },
    onError: (err, vars, context) => {
      if (context?.previousRound) {
        queryClient.setQueryData(['round'], context.previousRound)
      }
      if (context?.previousGames) {
        queryClient.setQueryData(['games'], context.previousGames)
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['round'] })
      queryClient.invalidateQueries({ queryKey: ['games'] })
    },
  })
}

export function useFlagGame() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ gameId, flagged }: { gameId: string; flagged: boolean }) =>
      flagged
        ? unflagGame({ data: { gameId } })
        : flagGame({ data: { gameId } }),
    onMutate: async ({ gameId, flagged }) => {
      await queryClient.cancelQueries({ queryKey: ['round'] })
      const previousRound = queryClient.getQueryData(['round'])

      queryClient.setQueryData(['round'], (old: any) => {
        if (!old) return old
        return {
          ...old,
          ranked: old.ranked.map((g: any) =>
            g.id === gameId
              ? {
                  ...g,
                  myFlag: !flagged,
                  flagCount: g.flagCount + (flagged ? -1 : 1),
                }
              : g
          ),
        }
      })

      return { previousRound }
    },
    onError: (err, vars, context) => {
      if (context?.previousRound) {
        queryClient.setQueryData(['round'], context.previousRound)
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['round'] })
    },
  })
}
```

### Task 6: Migrate loaders to query pattern

Each route loader changes from direct server function calls to `queryClient.query()`:

**Before:**
```tsx
loader: async () => {
  const round = await getRound({ data: {} })
  return { round }
}
```

**After:**
```tsx
loader: ({ context }) => {
  return context.queryClient.query({
    ...roundQueryOptions,
    staleTime: 'static',
  })
}
```

### Task 7: Migrate components from `useLoaderData` to `useSuspenseQuery`

**Before:**
```tsx
const { round } = Route.useLoaderData()
```

**After:**
```tsx
const { data: round } = useSuspenseQuery(roundQueryOptions)
```

### Task 8: Migrate mutation calls in components

**VotingVoteControls.tsx** — replace direct `setVote` call:

```tsx
// Before:
async function run(level) {
  setPending(true)
  await setVote({ data: { gameId, level } })
  await router.invalidate()
  setPending(false)
}

// After:
const setVoteMutation = useSetVote()

function run(level: 'ok' | 'love' | 'none') {
  setVoteMutation.mutate(
    { gameId, level },
    {
      onSuccess: () => {
        // Fire celebration here (after server confirms)
        if (level !== 'none') {
          setCelebrate(level)
          setTimeout(() => setCelebrate(null), JUICE.burstMs)
        }
      },
      onError: (err) => {
        setError(err.message)
      },
    }
  )
}
```

### Task 9: Handle juice timing rule

Critical: celebrations (HeartBurst, SparkleBurst, GG! stamp) must fire ONLY in `onSuccess`, never in `onMutate`. This preserves the existing rule: "celebration only after server confirmation."

- Press feedback (`whileTap` scale): instant, purely client-side (unchanged)
- Optimistic UI update: instant (onMutate)
- Celebration: after server confirms (onSuccess)
- Rollback: automatic on error (onError)

### Task 10: Migrate remaining components
- `VotingNopeToggle.tsx` → `useFlagGame`
- `NextPickPanel.tsx` → `useConfirmPick`
- `DashboardLifecyclePanel.tsx` → `useFinishGame`
- `GamesGameForm.tsx` → `useCreateGame` / `useUpdateGame`
- `GamesDeleteGameButton.tsx` → `useDeleteGame`
- `SettingsNameForm.tsx` → `useUpdateName`

### Task 11: Verify
- `pnpm typecheck && pnpm test` — all 310 unit tests pass
- `pnpm build && pnpm test:e2e` — all 18 e2e tests pass
- Manual: vote buttons feel instant (optimistic update visible immediately)
- Manual: network throttle → error → rollback works correctly
- Manual: celebrations fire only after server confirmation
- Manual: vote page + dashboard stay in sync (same cache)
- Manual: SSR hydration works (no mismatch errors in console)

## Files

**Create:**
- `src/lib/queries.ts` — query option definitions
- `src/lib/mutations.ts` — mutation hooks with optimistic updates

**Modify:**
- `package.json` — add `@tanstack/react-query`, `@tanstack/react-router-ssr-query`
- `src/router.tsx` — QueryClient setup + SSR integration
- `src/routes/__root.tsx` — `createRootRouteWithContext`
- All route files — loaders use `queryClient.query()`, components use `useSuspenseQuery`
- `src/components/VotingVoteControls.tsx` — use `useSetVote`
- `src/components/VotingNopeToggle.tsx` — use `useFlagGame`
- `src/components/NextPickPanel.tsx` — use `useConfirmPick`
- `src/components/DashboardLifecyclePanel.tsx` — use `useFinishGame`
- `src/components/GamesGameForm.tsx` — use create/update mutations
- `src/components/GamesDeleteGameButton.tsx` — use `useDeleteGame`
- `src/components/SettingsNameForm.tsx` — use `useUpdateName`
- `tests/e2e/smoke.spec.ts` — update for timing changes

**Untouched:**
- All server functions (`src/server/`) — they become `queryFn`/`mutationFn`, signatures unchanged
- Database schema, auth, rate limiting, CSP

## Risks

| Risk | Mitigation |
|---|---|
| SSR hydration mismatch | Use `setupRouterSsrQueryIntegration` — handles dehydration/hydration automatically. Test with `pnpm build && pnpm start`. |
| Optimistic score drift | Server is source of truth; `onSettled` invalidation corrects any drift. Keep optimistic math simple (just myVote/flag, not score recalculation). |
| Juice celebrations on failed mutations | Fire celebrations in `onSuccess` only, never `onMutate`. |
| E2E test timing | Tests may need `waitFor` adjustments for async cache updates. |
| `defaultPreloadStaleTime: 0` changes preload behavior | This is required per the router-query skill. Test navigation feels correct. |
| Loader + useSuspenseQuery double-fetch | Use `staleTime: 'static'` in loader query — cached data is reused, no double-fetch. |

## Rollback plan

If TanStack Query integration proves problematic:
1. Revert to current server-function + `router.invalidate()` pattern (git revert)
2. Or accept current latency with improved loading states
3. The server functions themselves don't change — only the client-side data layer
