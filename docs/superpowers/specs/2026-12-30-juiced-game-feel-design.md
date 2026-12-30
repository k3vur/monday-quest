# Juiced-Up Game Feel — Design

**Date:** 2026-12-30
**Status:** Draft for review (builder check back; author's calls flagged above)

## Intent

MondayQuest works well but does not *feel* like a gaming app. The group
that uses it should get moments of delight — whimsy, gamer-aligned
wording, and poignant visual feedback on the actions that matter
(voting, loving, nope-ing, picking, finishing) — while navigation stays
fast and never becomes annoying. This is a presentation-layer overhaul
of the whole app in one pass; no server, database, or auth behavior
changes.

## Goals

- Gamer-aligned wording **where it adds something**. Quest terminology
  is used only where it ties to the app's own name (MondayQuest).
- Satisfying, visible feedback on key actions: cast love, cast ok,
  remove vote, flag nope, confirm next pick, finish game, swipe.
- Navigation with a game-menu feel: icons, hover glow, an "equipped"
  active state — but every click navigates instantly.
- Consistent button press/hover feedback across all screens, including
  secondary ones (game detail, forms, settings, join).

## Non-goals / anti-goals

- **No RPG-specific theming.** Not all games in the backlog are RPGs.
  No mana/HP bars, classes, guilds, parties, XP, levels, loot,
  inventory grids, or rarity systems. The visual language is general
  gamer UI: glow, stamps, pops, bursts, sliders.
- **No sound.** All feedback is visual.
- **No navigation friction.** No animation may delay, intercept, or
  gate a click. No interstitial/loading pages added.
- **No layout restructuring.** The current structure (sidebar on
  desktop, top bar on mobile, single-column content) stays.
- **No renames that don't add anything.** Dashboard, Vote, Settings,
  and "Tinder Mode" keep their names (user decision).
- No light theme (project non-goal), no external assets (CSP), no new
  server functions, no schema changes.

## Constraints

- Tailwind CSS v4, dark-only zinc/violet palette; `src/styles.css` is
  nearly empty today.
- CSP and security headers live in `vite.config.ts` and allowlist
  external hosts — all icons must be **inline SVG**, all animation
  assets bundled. No CDN icon fonts, no external animation assets.
- Animation library: **`motion`** (the framer-motion successor,
  imported from `motion/react`) — **the user's pick**, overriding the
  minimal-dependency default. Pin a React-19-compatible version.
  Configure `MotionConfig reducedMotion="user"` at the root so
  `prefers-reduced-motion` is respected everywhere.
- Animations should use transform/opacity only (no layout-thrashing
  properties) to stay smooth on mobile.
- Standard check must pass: `pnpm typecheck && pnpm test`; the e2e
  smoke suite (`pnpm build && pnpm test:e2e`) must still pass.
- Route paths do not change (`/backlog` stays `/backlog`); only labels
  and copy change.

## Approaches considered

1. **Full RPG inventory theme** — nav as inventory slots, rarity
   colors, tooltips, item metaphors everywhere. *Rejected by user:*
   overfits to RPGs, which not all backlog games are.
2. **Juiced-up current layout** — keep structure; game-item styling on
   nav, gamer lingo where it adds, animated feedback on key actions.
   **Chosen.**
3. **Copy + micro-animations only** — wording and small feedback, nav
   visually unchanged. *Rejected:* not enough whimsy.

How the animations are built: CSS-only vs. an animation library was
put to the user; **the user chose the animation library** (`motion`).

## Wording map (final)

| Today | New | Note |
|---|---|---|
| Nav label "Scores" (`/backlog`) | **Quest Log** | user-approved |
| "Finished games →" link (bottom of `/backlog`) + `/finished` page heading | **Hall of Fame** | user-approved; there is no `/finished` nav item today and none is added (no layout restructuring) |
| Button "Pick & start playing" | **Accept Quest** | user-approved |
| Pick-confirm success moment | "Quest accepted!" banner | proposed, ties to Accept Quest |
| Finish-game success moment | "GG!" stamp on the playing card | proposed; universal gamer lingo, not RPG-specific |
| Dashboard, Vote, Settings, Tinder Mode, Ok / ♥ Love / Nope | unchanged | user decision |

Minor empty-state and heading copy may get light gamer flavor at the
builder's discretion, provided it is general-gamer (not RPG-specific)
and does not rename the items above.

## Feedback moments (spec)

Intensity order: love > pick confirm > finish > nope > ok > swipe >
navigation. All durations short (150–400ms); nothing blocks input.

**Timing rule for all action feedback (resolves builder-check Q1–Q3):**
press feedback (button scale via `whileTap`) is instant and purely
client-side; the *celebration* (bursts, stamps, shakes, counter ticks)
plays only **after the server confirms** the mutation, then
`router.invalidate()` runs. No optimistic mutation state, no rollback
logic: a rejected mutation simply shows the existing error message and
no celebration. Where a moment must be visible before the invalidate
swaps the UI (pick confirm, finish), the invalidate is delayed by a
short fixed beat (~700–900ms) after the celebration starts — the click
itself is never gated.

1. **Cast love** (`VotingVoteControls.tsx`) — biggest juice: button
   pops (spring scale), a burst of ~6 small hearts floats up from the
   button and fades, and the "loves left" counter animates (pip
   fills / number ticks). Celebration fires after `setVote` succeeds.
2. **Cast ok** — quieter: quick checkmark pop on the button, after
   `setVote` succeeds.
3. **Remove vote** — quick scale-down/fade of the active state, after
   `setVote` succeeds.
4. **Flag nope** (`VotingNopeToggle.tsx` / `VotingGameRow.tsx`) — the
   row shakes briefly (~300ms) with a red flash on the border, after
   `flagGame` succeeds.
5. **Confirm next pick** (`NextPickPanel.tsx`, rendered on the
   dashboard while the round is `picking`) — click "Accept Quest" →
   `confirmPick` succeeds → the panel is replaced by a "Quest
   accepted!" banner with a small sparkle burst → after ~800ms,
   `router.invalidate()` reveals the playing card, which animates in
   (fade + slide up). On error: existing error message, no banner. The
   current `navigate({ to: "/" })` is a no-op (the panel already lives
   on `/`) and is removed.
6. **Finish game** (`DashboardLifecyclePanel.tsx` /
   `DashboardPlayingCard.tsx`) — click "Finish game" → `finishGame`
   succeeds → a "GG!" stamp lands on the playing card (scale-in +
   slight rotation, like the swipe stamps) → after ~700ms,
   `router.invalidate()` swaps to the vote CTA. On error: no stamp,
   existing error message. No optimistic stamping.
7. **Score bars** (`VotingScoreBar.tsx`) — the fill animates when the
   score changes, using `scaleX` with `transform-origin: left` (the
   transform/opacity-only constraint forbids animating `width`).
8. **Navigation** (`Nav.tsx`) — inline SVG icon beside each label,
   violet hover glow, active page gets an "equipped" highlight (violet
   frame/glow + small marker). Page content fades/slides in quickly
   (~150ms) on route change. Clicks remain instant.
9. **Swipe mode** (`SwipeCardStage.tsx`) — keep the existing drag,
   fly-out, and Like/Pass stamps; add a stamp pop (scale-in) at the
   moment the drag passes `SWIPE_THRESHOLD`. Enhance, do not rebuild.
10. **Everywhere else** — buttons across game detail, forms, settings,
    and join get a consistent press-scale and hover-glow treatment so
    the whole app feels cohesive.

## File map

- **Modify:** `src/components/Nav.tsx` (icons, glow, equipped state,
  labels), `src/components/VotingVoteControls.tsx`,
  `src/components/VotingNopeToggle.tsx`,
  `src/components/VotingGameRow.tsx`, `src/components/VotingScoreBar.tsx`,
  `src/components/NextPickPanel.tsx`,
  `src/components/DashboardLifecyclePanel.tsx`,
  `src/components/DashboardPlayingCard.tsx`,
  `src/components/DashboardVoteCta.tsx`,
  `src/components/SwipeCardStage.tsx`, `src/routes/__root.tsx`
  (MotionConfig + page-transition wrapper), `src/routes/backlog.tsx`
  and `src/routes/finished.tsx` (labels), plus a wording/feedback pass
  over the remaining routes (`index.tsx`, `vote/*`, `swipe.tsx`,
  `settings.tsx`, `games/*`, `join/*`) and their components.
- **Create:** `src/components/juice/` — shared motion primitives
  (e.g. `HeartBurst`, `PopButton`, `Stamp`, `ShakeRow`, `PageFade`,
  `SparkleBurst`) so every screen uses one consistent vocabulary.
- **Modify:** `package.json` / `pnpm-lock.yaml` — add `motion`.
- **Modify:** `tests/e2e/smoke.spec.ts` — update only the selectors and
  expected labels affected by the intentional renames ("Scores" →
  "Quest Log", "Pick & start playing" → "Accept Quest", the nav
  active-class assertion for the new "equipped" styling). Routine
  maintenance of the minimal smoke suite; no behavior coverage moves
  into e2e (per AGENTS.md, behavior coverage belongs in unit tests).
- **Untouched:** everything under `src/server/`, the DB layer, auth,
  rate limiting, CSP config, tests of server behavior.

## Builder-check resolutions (author's calls, flagged for veto)

A fresh reviewer subagent read this doc against the codebase and
raised five questions. None required the product owner; all are
settled below and marked as the author's calls:

1. **Pick-confirm topology** — the doc originally described navigating
   to the dashboard after confirm, but `NextPickPanel` already lives
   on the dashboard. Resolved in moment #5: banner replaces the panel
   in place, then a delayed invalidate reveals the playing card.
2. **Finish-stamp ordering** — resolved in moment #6 and the timing
   rule: stamp only after server confirmation, then delayed
   invalidate. No optimistic stamping (a rejected finish must never
   show "GG!").
3. **Optimistic vs. confirmed juice** — resolved by the timing rule:
   press feedback instant, celebration only after server confirmation,
   no optimistic mutation state or rollback logic.
4. **E2e suite** — updating `tests/e2e/smoke.spec.ts` selectors for
   intentionally renamed copy is in scope (see File map).
5. **"Hall of Fame" target** — there is no `/finished` nav item; the
   rename applies to the "Finished games →" link at the bottom of
   `/backlog` and the `/finished` page heading. No nav item added.
6. **Score-bar animation vs. transform-only constraint** — resolved as
   `scaleX` with left transform-origin (moment #7).

## What's left to the builder

- Exact icon glyphs (inline SVG, stroke style consistent with the
  existing logo).
- Exact particle counts, distances, and durations within the feel
  ranges above.
- Minor empty-state flavor copy (general-gamer only).
- Unit tests for any new pure logic (e.g. burst particle angle
  generation) under `tests/`; visual behavior itself is verified via
  the e2e smoke suite and manual review.
