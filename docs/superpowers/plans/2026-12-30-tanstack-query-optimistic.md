# Plan: TanStack Query Optimistic Updates

**Goal:** Eliminate perceived lag on vote button presses (ok/love/nope). Currently every mutation waits for server confirmation + `router.invalidate()` before UI updates. Add `@tanstack/react-query` for optimistic mutations with automatic rollback on error.

**User picked:** Full TanStack Query integration (option A).

**Note:** TanStack Query is NOT currently in this project. This is an architectural shift from the current server-function + `router.invalidate()` pattern.

## Background

Current pattern:
1. User clicks "Love" → `setPending(true)` → `await setVote(...)` → `router.invalidate()` → UI updates
2. Feels laggy because UI waits for network round-trip

Target pattern with TanStack Query:
1. User clicks "Love" → optimistic update (UI changes immediately) → server call in background → on success: keep, on error: rollback + show error

## Tasks

### Task 1: Install and configure TanStack Query
- `pnpm add @tanstack/react-query`
- Create `QueryClientProvider` wrapper in `__root.tsx`
- Configure default options (staleTime, retry, etc.)
- Set up query client with sensible defaults for this app

### Task 2: Create query/mutation hooks for voting
- `useRound()` — query for round state (replaces `getRound` loader dependency for client-side updates)
- `useSetVote()` — mutation with optimistic update for ok/love/none
- `useFlagGame()` — mutation with optimistic update for nope
- `useConfirmPick()` — mutation for pick confirmation
- `useFinishGame()` — mutation for finish game

### Task 3: Optimistic update logic
For `useSetVote`:
- `onMutate`: cancel outgoing queries, snapshot current state, optimistically update the cache
- `onError`: rollback to snapshot, show error message
- `onSettled`: invalidate to sync with server

For `useFlagGame`:
- Same pattern: optimistic flag/unflag, rollback on error

### Task 4: Integrate with existing components
- Update `VotingVoteControls.tsx` to use `useSetVote` instead of direct `setVote` call
- Update `VotingNopeToggle.tsx` to use `useFlagGame`
- Update `NextPickPanel.tsx` to use `useConfirmPick`
- Update `DashboardLifecyclePanel.tsx` to use `useFinishGame`
- Keep the "juice" celebrations (HeartBurst, etc.) — fire on `onSuccess` not `onMutate`

### Task 5: Handle the juice timing rule
Current rule: "celebration only after server confirmation." With optimistic updates:
- Press feedback: instant (onMutate)
- Celebration: after server confirms (onSuccess)
- This preserves the existing timing rule — no optimistic celebration

### Task 6: SSR/hydration considerations
- TanStack Start SSR + TanStack Query hydration
- Ensure loader data hydrates into QueryClient cache
- Check `.agents/skills/router-query/` for SSR integration patterns

### Task 7: Verify
- Build + e2e (all 18 tests must pass)
- Manual check: vote buttons feel instant
- Manual check: error rollback works (test with network throttling)
- Manual check: celebrations still fire after confirmation

## Files
- `package.json` — add `@tanstack/react-query`
- `src/routes/__root.tsx` — add QueryClientProvider
- `src/lib/queries.ts` — new: query client config + hook definitions
- `src/components/VotingVoteControls.tsx` — use mutation hook
- `src/components/VotingNopeToggle.tsx` — use mutation hook
- `src/components/NextPickPanel.tsx` — use mutation hook
- `src/components/DashboardLifecyclePanel.tsx` — use mutation hook
- `tests/e2e/smoke.spec.ts` — may need updates for timing changes

## Constraints
- Juice celebrations fire ONLY after server confirmation (existing timing rule)
- Rollback must be seamless (no flash of wrong state)
- SSR hydration must work correctly
- All existing e2e tests must pass
- `router.invalidate()` may still be needed for non-Query data (loaders)

## Risks
- **Biggest risk:** SSR hydration mismatch between loader data and Query cache
- **Mitigation:** Read `.agents/skills/router-query/` skill for the established pattern
- **Fallback:** If hydration is problematic, scope TanStack Query to client-only mutations and keep loaders as-is
