# Mobile-Only Layout — Design

**Date:** 2026-12-30
**Status:** Draft for review

## Intent

MondayQuest is used by a gaming group on their phones. The app already
ships a PWA manifest with `display: standalone` and sessions are
single-device, so desktop layouts are dead weight. This design strips
all responsive breakpoints, moves navigation to a bottom tab bar (the
standard mobile game pattern), and integrates the sword-in-ring logo as
the home button — eliminating the dedicated header entirely. No flows,
server functions, or domain logic change.

## Goals

- Mobile-first layout everywhere: single column, edge-to-edge with
  horizontal padding, no `max-w-*` constraints.
- Bottom tab bar navigation: thumb-reachable, game-menu feel.
- Logo (sword-in-ring) doubles as the Dashboard/home button in the tab
  bar — no separate header bar.
- Landscape orientation: tab bar shrinks to icons-only to preserve
  vertical space.
- Keep the existing "juice" language: violet glow, equipped active
  state, consistent with the 2026-12-30 juiced-game-feel design.

## Non-goals / anti-goals

- **No flow changes.** Same pages, same interactions, same server
  functions, same route paths.
- **No desktop support.** Desktop browsers get the mobile layout.
  This is intentional.
- **No logo redesign.** The sword-in-ring SVG stays as-is.
- **No new animations.** Reuse the existing juice primitives.
- No light theme, no external assets, no schema changes.

## Constraints

- Tailwind CSS v4, dark-only zinc/violet palette.
- CSP allowlists external hosts — all icons remain inline SVG.
- Standard check must pass: `pnpm typecheck && pnpm test`.
- E2e smoke suite must still pass (selectors may need updating for
  nav restructuring).
- Route paths do not change.

## Approaches considered

1. **Slim top bar + bottom tab bar** — logo in a ~44px header strip,
   tab bar at bottom. *Rejected:* wastes vertical space on a dedicated
   header for just the logo.
2. **Bottom tab bar, logo integrated as home button** — logo is the
   leftmost tab, doubles as Dashboard link. **Chosen.** Zero vertical
   space for branding, standard mobile game pattern.
3. **Bottom tab bar, logo as content watermark** — logo faint behind
   page content. *Rejected:* brand presence too subtle.

## Design

### Layout structure (`__root.tsx`)

```
┌──────────────────────────┐
│                          │
│     Page content         │  ← edge-to-edge, px-4 padding
│     (single column)      │
│                          │
├──────────────────────────┤
│  🗡️    🗳️    📜    ⚙️    │  ← bottom tab bar (fixed)
│  Home  Vote  Log   Set   │
└──────────────────────────┘
```

- Root layout: `flex flex-col h-screen` (or `min-h-screen` with `pb-*`
  to clear the fixed tab bar).
- Main content: `flex-1 overflow-y-auto px-4 py-4` — full width, no
  max-width.
- Tab bar: `fixed bottom-0 left-0 right-0` with safe-area padding
  (`pb-[env(safe-area-inset-bottom)]`) for iOS home indicator.
- Join pages (`/join/*`): unchanged — centered layout, no tab bar.

### Tab bar (`Nav.tsx` — complete rewrite)

Four elements, left to right:

| Element | Icon | Label | Route | Notes |
|---|---|---|---|---|
| Home | Sword-in-ring logo SVG | "Home" | `/` | Logo doubles as home button |
| Vote | IconVote (existing) | "Vote" | `/vote` | |
| Quest Log | IconLog (existing) | "Quest Log" | `/backlog` | |
| Settings | IconSettings (existing) | "Settings" | `/settings` | |

- Each tab: icon above label, centered, `flex-1` for equal width.
- Active tab: violet "equipped" glow (existing pattern from juice
  design) — `text-violet-300` + subtle `bg-violet-500/15` +
  `ring-1 ring-violet-500/50`.
- Inactive tabs: `text-zinc-500`, hover `text-zinc-300`.
- Landscape (`landscape:` variant): hide labels, icons only, reduce
  bar height from ~56px to ~44px.
- Safe area: `padding-bottom: env(safe-area-inset-bottom)` so the bar
  sits above the iOS home indicator.

### Logo as home button

The sword-in-ring SVG (`public/logo.svg`) is rendered inline at ~28px
within the first tab. Tapping it navigates to `/` (Dashboard). The
"MondayQuest" wordmark is dropped from the tab bar — the logo alone is
recognizable and saves horizontal space. The wordmark still appears
on the join page and as the PWA icon.

### Content layout changes (all routes)

- Remove all `sm:`, `md:`, `lg:` prefixed classes.
- Remove `max-w-5xl`, `max-w-2xl`, `max-w-md` etc. — content is
  full-width with `px-4` (or `px-6` on slightly larger phones).
- Backlog grid: `grid sm:grid-cols-2 lg:grid-cols-3` → single column
  `space-y-4` (or `grid grid-cols-1 gap-4`).
- Dashboard, Vote, Settings, game detail, forms: all become single
  column, full width.
- Join page: stays centered, already mobile-friendly.

### Landscape handling

Using Tailwind's `landscape:` variant:

- Tab bar: `landscape:py-1` (reduce vertical padding), labels hidden
  (`landscape:hidden` on label spans), icons slightly smaller.
- Content padding: `landscape:px-6` (slightly more horizontal padding
  since vertical space is precious).

## File map

- **Rewrite:** `src/components/Nav.tsx` — bottom tab bar with logo-as-home.
- **Modify:** `src/routes/__root.tsx` — remove `md:flex` sidebar layout,
  add bottom tab bar + safe-area padding, strip responsive classes.
- **Modify:** All route files — strip `sm:`/`md:`/`lg:` classes, remove
  `max-w-*` constraints:
  - `src/routes/index.tsx` (Dashboard)
  - `src/routes/vote/index.tsx`, `src/routes/vote/how-it-works.tsx`
  - `src/routes/backlog.tsx`
  - `src/routes/finished.tsx`
  - `src/routes/settings.tsx`
  - `src/routes/swipe.tsx`
  - `src/routes/games/*` (new, detail, edit)
  - `src/routes/join/*`
- **Modify:** All component files — strip responsive classes:
  - All `Dashboard*.tsx`, `Voting*.tsx`, `Games*.tsx`, `Media*.tsx`,
    `Settings*.tsx`, `Swipe*.tsx`, `NextPick*.tsx`, `Auth*.tsx`
- **Modify:** `src/styles.css` — add safe-area-inset support if not
  handled inline.
- **Modify:** `tests/e2e/smoke.spec.ts` — update nav selectors for the
  new bottom tab bar structure.
- **Untouched:** everything under `src/server/`, the DB layer, auth,
  rate limiting, CSP config, all server function tests.

## What's left to the builder

- Exact tab bar height and icon sizes (within the 44-56px range).
- Exact safe-area padding values.
- ~~Whether the logo tab shows a label ("Home") or is icon-only~~
  **Resolved:** icon-only (user decision). The logo is visually
  distinct and recognizable as the home button.
- Specific padding values (`px-4` vs `px-6`) per breakpoint.
- E2e selector updates for the new nav structure.
