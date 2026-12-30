# Mobile-Only Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Strip all desktop responsive breakpoints, replace the top-bar/sidebar nav with a bottom tab bar where the sword-in-ring logo doubles as the home button, and make all layouts single-column edge-to-edge — without changing any flows.

**Architecture:** The root layout (`__root.tsx`) switches from `md:flex` sidebar to a flex-column with a fixed bottom tab bar. `Nav.tsx` is rewritten as a bottom tab bar with four icon tabs (logo=home, vote, log, settings). All route and component files have `sm:`/`md:`/`lg:` classes and `max-w-*` constraints removed. Safe-area insets handle iOS. Landscape orientation shrinks the tab bar via Tailwind's `landscape:` variant.

**Tech Stack:** TanStack Start (React 19), Tailwind CSS v4, motion (existing juice primitives), inline SVG icons.

**Spec:** `docs/superpowers/specs/2026-12-30-mobile-only-layout-design.md`

## Global Constraints

- No flow changes: same pages, same interactions, same server functions, same route paths.
- No logo redesign: the sword-in-ring SVG (`public/logo.svg`) stays as-is.
- No new animations: reuse existing juice primitives.
- Dark-only zinc/violet palette; all icons inline SVG (CSP constraint).
- Standard check must pass: `pnpm typecheck && pnpm test`.
- E2E smoke suite must pass: `pnpm build && pnpm test:e2e`.
- Logo tab is icon-only (no "Home" label) — user decision.

## Review Focus

1. **Safe-area on iOS** — the fixed bottom tab bar must sit above the home indicator. Test: e2e viewport with `env(safe-area-inset-bottom)` non-zero; tab bar content remains tappable.
2. **Landscape tab bar shrink** — labels hidden, bar height reduced. Test: e2e with landscape viewport; labels not visible, icons still tappable.
3. **Logo-as-home navigation** — tapping the logo tab navigates to `/`. Test: e2e clicks logo from any page, lands on dashboard.
4. **Active tab styling** — the current page's tab shows the violet "equipped" glow. Test: e2e checks active class on each tab when on its route.
5. **Content not obscured by tab bar** — main content has bottom padding to clear the fixed tab bar. Test: e2e scrolls to bottom of a long page; last element fully visible above tab bar.

---

### Task 1: Rewrite Nav.tsx as bottom tab bar + update __root.tsx layout

**Files:**
- Rewrite: `src/components/Nav.tsx`
- Modify: `src/routes/__root.tsx`
- Modify: `src/styles.css` (safe-area support)

**Interfaces:**
- Consumes: `public/logo.svg` (existing), `src/components/juice/icons.tsx` (existing `IconVote`, `IconLog`, `IconSettings`)
- Produces: `Nav` component — a fixed bottom tab bar with 4 icon-only tabs. Used by `__root.tsx`.

- [ ] **Step 1: Rewrite `Nav.tsx` as a bottom tab bar**

Replace the entire file. The new `Nav` component:

```tsx
import { Link } from "@tanstack/react-router";
import logoUrl from "../../public/logo.svg?url";
import { IconLog, IconSettings, IconVote } from "./juice/icons";

const items = [
  { to: "/", label: "Home", Icon: null, isLogo: true },
  { to: "/vote", label: "Vote", Icon: IconVote, isLogo: false },
  { to: "/backlog", label: "Quest Log", Icon: IconLog, isLogo: false },
  { to: "/settings", label: "Settings", Icon: IconSettings, isLogo: false },
] as const;

export function Nav() {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-zinc-800 bg-zinc-950 pb-[env(safe-area-inset-bottom)]">
      <div className="flex items-stretch">
        {items.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            activeOptions={{ exact: item.to === "/" }}
            aria-label={item.label}
            className="group flex flex-1 flex-col items-center justify-center gap-0.5 px-2 py-2 text-zinc-500 transition-colors hover:text-zinc-300 aria-[current=page]:text-violet-300 landscape:py-1"
            activeProps={{
              className: "bg-violet-500/15 ring-1 ring-inset ring-violet-500/50",
            }}
          >
            {item.isLogo ? (
              <img src={logoUrl} alt="" width={28} height={28} className="h-7 w-7 landscape:h-6 landscape:w-6" />
            ) : (
              <item.Icon className="h-6 w-6 landscape:h-5 landscape:w-5" />
            )}
            <span className="text-[10px] font-medium leading-tight landscape:hidden">
              {item.label}
            </span>
          </Link>
        ))}
      </div>
    </nav>
  );
}
```

Key decisions baked in:
- Logo tab is icon-only (no label span rendered for it — the `aria-label` provides accessibility).
- `pb-[env(safe-area-inset-bottom)]` handles iOS home indicator.
- `landscape:py-1` + `landscape:hidden` on labels + smaller icons in landscape.
- Active state: `bg-violet-500/15 ring-1 ring-inset ring-violet-500/50` (the "equipped" glow).
- All tabs are `flex-1` for equal width.

- [ ] **Step 2: Update `__root.tsx` to use the new layout**

Replace the `RootDocument` body layout. Remove `md:flex`, `md:sticky`, `md:h-screen`, `md:w-56` etc. New structure:

```tsx
<body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
  <MotionConfig reducedMotion="user">
    {isJoin ? (
      <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">{children}</div>
    ) : (
      <div className="flex min-h-screen flex-col">
        <main className="flex-1 overflow-y-auto px-4 pb-20 pt-4 landscape:pb-16">
          <PageFade key={pathname}>{children}</PageFade>
        </main>
        <Nav />
      </div>
    )}
  </MotionConfig>
  <Scripts />
</body>
```

Key changes:
- `flex min-h-screen flex-col` instead of `min-h-screen md:flex`.
- `main` gets `pb-20` (landscape `pb-16`) to clear the fixed tab bar (~56px portrait, ~44px landscape + safe area).
- No `max-w-5xl` on main — full width with `px-4`.
- `Nav` rendered after `main` (it's `fixed bottom-0` so DOM order doesn't matter visually, but this is cleaner).

- [ ] **Step 3: Add safe-area support to `styles.css`**

Add to `src/styles.css`:

```css
/* iOS safe-area: ensure the fixed bottom tab bar clears the home indicator. */
@supports (padding-bottom: env(safe-area-inset-bottom)) {
  body {
    padding-bottom: env(safe-area-inset-bottom);
  }
}
```

- [ ] **Step 4: Run typecheck and unit tests**

Run: `pnpm typecheck && pnpm test`
Expected: PASS (no unit tests cover Nav or layout; this verifies nothing broke).

- [ ] **Step 5: Commit**

```bash
git add src/components/Nav.tsx src/routes/__root.tsx src/styles.css
git commit -m "Replace sidebar/topbar nav with bottom tab bar; logo doubles as home button"
```

---

### Task 2: Strip responsive classes from all route files

**Files:**
- Modify: `src/routes/index.tsx`
- Modify: `src/routes/vote/index.tsx`
- Modify: `src/routes/vote/how-it-works.tsx`
- Modify: `src/routes/backlog.tsx`
- Modify: `src/routes/finished.tsx`
- Modify: `src/routes/settings.tsx`
- Modify: `src/routes/swipe.tsx`
- Modify: `src/routes/games/new.tsx`
- Modify: `src/routes/games/$gameId/index.tsx`
- Modify: `src/routes/games/$gameId/edit.tsx`
- Modify: `src/routes/join/index.tsx`
- Modify: `src/routes/join/$token.tsx`

**Interfaces:**
- Consumes: nothing from prior tasks (independent).
- Produces: route files with no `sm:`/`md:`/`lg:` classes and no `max-w-*` constraints.

- [ ] **Step 1: Strip responsive classes and max-widths from each route file**

For each route file, remove:
- All `sm:`, `md:`, `lg:` prefixed Tailwind classes.
- All `max-w-*` classes (`max-w-5xl`, `max-w-2xl`, `max-w-md`, etc.).
- Grid responsive cols: `sm:grid-cols-2 lg:grid-cols-3` → `grid-cols-1` (or just `space-y-4`).

Specific changes per file:

**`src/routes/index.tsx`:**
- `max-w-5xl` → remove (full width).
- No grid classes to change.

**`src/routes/vote/index.tsx`:**
- `max-w-5xl` → remove.

**`src/routes/backlog.tsx`:**
- `max-w-5xl` → remove.
- `grid gap-5 sm:grid-cols-2 lg:grid-cols-3` → `space-y-4` (single column stack).

**`src/routes/settings.tsx`:**
- `max-w-2xl` → remove.
- `sm:p-6` → `p-5` (single padding value).

**`src/routes/finished.tsx`:**
- `max-w-*` → remove.
- Any `sm:`/`md:`/`lg:` classes → remove.

**`src/routes/swipe.tsx`:**
- `max-w-*` → remove.
- Any `sm:`/`md:`/`lg:` classes → remove.

**`src/routes/games/new.tsx`, `src/routes/games/$gameId/index.tsx`, `src/routes/games/$gameId/edit.tsx`:**
- `max-w-*` → remove.
- Any `sm:`/`md:`/`lg:` classes → remove.

**`src/routes/vote/how-it-works.tsx`:**
- `max-w-*` → remove.
- Any `sm:`/`md:`/`lg:` classes → remove.

**`src/routes/join/index.tsx`, `src/routes/join/$token.tsx`:**
- Already mobile-centered; just remove any `max-w-*` and responsive classes.

- [ ] **Step 2: Run typecheck and unit tests**

Run: `pnpm typecheck && pnpm test`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add src/routes/
git commit -m "Strip responsive breakpoints and max-widths from all routes; single-column mobile layout"
```

---

### Task 3: Strip responsive classes from all component files

**Files:**
- Modify: All files in `src/components/` that contain `sm:`, `md:`, `lg:` classes or `max-w-*`.

**Interfaces:**
- Consumes: nothing from prior tasks (independent).
- Produces: component files with no responsive classes or max-width constraints.

- [ ] **Step 1: Find all components with responsive classes**

Run: `grep -rl 'sm:\|md:\|lg:\|max-w-' src/components/ --include='*.tsx'`

- [ ] **Step 2: Strip responsive classes from each found component**

For each file, remove `sm:`, `md:`, `lg:` prefixes and `max-w-*` classes. Common patterns:
- `sm:p-6` → `p-5` (pick the mobile value).
- `sm:grid-cols-2` → remove (single column).
- `md:text-2xl` → use the base size.
- `max-w-md` → remove.

- [ ] **Step 3: Run typecheck and unit tests**

Run: `pnpm typecheck && pnpm test`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/components/
git commit -m "Strip responsive breakpoints and max-widths from all components"
```

---

### Task 4: Update e2e test selectors for the new nav structure

**Files:**
- Modify: `tests/e2e/smoke.spec.ts`

**Interfaces:**
- Consumes: the new `Nav` component from Task 1.
- Produces: updated e2e tests that pass against the new bottom tab bar.

- [ ] **Step 1: Update nav-related selectors in `smoke.spec.ts`**

Changes needed:

1. **Line ~120** (first admin joins test):
   - OLD: `await expect(admin.locator("nav a")).toHaveText(["Dashboard", "Vote", "Quest Log", "Settings"]);`
   - NEW: The logo tab is icon-only (no text). Check `aria-label` instead:
   ```tsx
   await expect(admin.locator("nav a")).toHaveCount(4);
   await expect(admin.locator('nav a[aria-label="Home"]')).toBeVisible();
   await expect(admin.locator('nav a[aria-label="Vote"]')).toBeVisible();
   await expect(admin.locator('nav a[aria-label="Quest Log"]')).toBeVisible();
   await expect(admin.locator('nav a[aria-label="Settings"]')).toBeVisible();
   ```

2. **Line ~175** (voting test — active tab check):
   - OLD: `const nav = admin.locator("nav a"); await expect(nav.filter({ hasText: "Vote" })).toHaveClass(/bg-violet-500\/15/);`
   - NEW: Use `aria-label`:
   ```tsx
   await expect(admin.locator('nav a[aria-label="Vote"]')).toHaveClass(/bg-violet-500\/15/);
   await expect(admin.locator('nav a[aria-label="Quest Log"]')).not.toHaveClass(/bg-violet-500\/15/);
   ```

3. **Search for any other `nav a` or `hasText: "Dashboard"` / `hasText: "Vote"` / `hasText: "Quest Log"` / `hasText: "Settings"` selectors** and update them to use `aria-label` instead.

4. **The `getByRole("main").getByRole("link", { name: "Vote" })` selector** (in the finish-game test) — this targets a "Vote" link inside the main content area (the DashboardVoteCta), not the nav. This should still work since it's scoped to `main`. Verify it still passes.

- [ ] **Step 2: Add e2e tests for Review Focus items**

Add these tests to `smoke.spec.ts` inside the `test.describe.serial` block:

```tsx
test("logo tab navigates to dashboard from any page", async () => {
  await admin.goto("/settings");
  await admin.locator('nav a[aria-label="Home"]').click();
  await admin.waitForURL("/");
  await expect(admin.getByText("Now playing")).toBeVisible();
});

test("active tab shows equipped glow on each route", async () => {
  await admin.goto("/");
  await expect(admin.locator('nav a[aria-label="Home"]')).toHaveClass(/bg-violet-500\/15/);
  await expect(admin.locator('nav a[aria-label="Vote"]')).not.toHaveClass(/bg-violet-500\/15/);

  await admin.goto("/vote");
  await expect(admin.locator('nav a[aria-label="Vote"]')).toHaveClass(/bg-violet-500\/15/);
  await expect(admin.locator('nav a[aria-label="Home"]')).not.toHaveClass(/bg-violet-500\/15/);

  await admin.goto("/backlog");
  await expect(admin.locator('nav a[aria-label="Quest Log"]')).toHaveClass(/bg-violet-500\/15/);

  await admin.goto("/settings");
  await expect(admin.locator('nav a[aria-label="Settings"]')).toHaveClass(/bg-violet-500\/15/);
});

test("tab bar labels hidden in landscape, icons still visible", async () => {
  await admin.setViewportSize({ width: 844, height: 390 }); // iPhone landscape
  await admin.goto("/");
  // Labels should be hidden in landscape
  await expect(admin.locator('nav a[aria-label="Vote"] span')).toBeHidden();
  // Icons should still be visible
  await expect(admin.locator('nav a[aria-label="Vote"] svg')).toBeVisible();
  await admin.setViewportSize({ width: 390, height: 844 }); // back to portrait
});

test("content bottom padding clears the fixed tab bar", async () => {
  await admin.goto("/backlog");
  // Scroll to the very bottom of the page
  await admin.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  // The last element (Hall of Fame link) should be fully visible above the tab bar
  const hallOfFame = admin.getByRole("link", { name: "Hall of Fame" });
  await expect(hallOfFame).toBeVisible();
  const box = await hallOfFame.boundingBox();
  const navBox = await admin.locator("nav").boundingBox();
  expect(box!.y + box!.height).toBeLessThan(navBox!.y);
});
```

- [ ] **Step 3: Build and run e2e**

Run: `pnpm build && pnpm test:e2e`
Expected: ALL PASS.

- [ ] **Step 4: Commit**

```bash
git add tests/e2e/smoke.spec.ts
git commit -m "Update e2e selectors for bottom tab bar; add landscape, logo-nav, and safe-area tests"
```

---

### Task 5: Final verification

**Files:** None (verification only).

- [ ] **Step 1: Run the full standard check**

Run: `pnpm typecheck && pnpm test`
Expected: PASS.

- [ ] **Step 2: Build and run e2e**

Run: `pnpm build && pnpm test:e2e`
Expected: ALL PASS.

- [ ] **Step 3: Manual visual check** (if possible)

Start the dev server (`pnpm dev`) and verify:
- Bottom tab bar is visible and fixed at the bottom.
- Logo tab navigates to `/` when tapped.
- Active tab shows violet glow.
- Content is single-column, edge-to-edge with padding.
- In landscape (dev tools responsive mode), tab bar shrinks to icons-only.
- No horizontal scroll on any page.
