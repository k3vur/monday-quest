# Plan: Navigation Transitions (Fix Ghost Flash)

**Goal:** Eliminate the "old screen ghost flash" during navigation. Currently `PageFade` uses `key={pathname}` which unmounts/remounts on route change, causing the old page to briefly reappear during the fade.

**Approach:** Use TanStack Router's built-in view transition / transition support instead of the manual `PageFade` wrapper. The router can coordinate transitions so the old page exits before the new one enters, with no ghost flash.

**User picked:** Option C — TanStack Router built-in transition support.

## Tasks

### Task 1: Research TanStack Router transition API
- Read `.agents/skills/react-router/` for transition/view-transition docs
- Check the pinned TanStack Router version in package.json for available APIs
- Determine if `viewTransition` or similar is available

### Task 2: Remove PageFade, implement router transitions
- Remove `PageFade` wrapper from `__root.tsx`
- Remove `key={pathname}` pattern
- Implement router-level transition (view transitions API or router transition classes)
- Ensure `MotionConfig reducedMotion="user"` still applies

### Task 3: Verify no ghost flash
- Build + e2e
- Manual check: navigate between pages, confirm no old-page ghost
- Check `prefers-reduced-motion` still respected

### Task 4: Clean up
- Remove unused `PageFade` from `juice/primitives.tsx` if no longer used elsewhere
- Update any e2e tests that depend on PageFade behavior

## Files
- `src/routes/__root.tsx` — remove PageFade, add router transitions
- `src/components/juice/primitives.tsx` — remove PageFade if unused
- `tests/e2e/smoke.spec.ts` — update if needed

## Constraints
- Must respect `prefers-reduced-motion`
- No ghost flash of old page content
- Navigation must feel instant (no artificial delays)
