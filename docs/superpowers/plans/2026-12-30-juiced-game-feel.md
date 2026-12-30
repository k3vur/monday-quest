# Juiced-Up Game Feel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make MondayQuest feel like a game — gamer wording where it adds something, and poignant visual feedback on voting, picking, finishing, and swiping — without touching navigation speed, layout, or any server behavior.

**Architecture:** Presentation-layer only. A new `src/components/juice/` module holds shared motion primitives (`motion` library, the user's pick), deterministic particle configs, timing constants, and a `confirmThenCelebrate` flow helper that sequences *mutate → celebrate → delayed refresh* so celebrations only ever fire on server-confirmed success. Feature components (`VotingVoteControls`, `NextPickPanel`, `DashboardLifecyclePanel`, `Nav`, …) consume these primitives. All state stays local to components; no server, DB, or auth changes.

**Tech Stack:** React 19, TanStack Start/Router, Tailwind CSS v4 (dark-only), `motion` (imported from `motion/react`), Vitest (node env — pure-logic tests only, no DOM), Playwright e2e smoke.

**Spec:** `docs/superpowers/specs/2026-12-30-juiced-game-feel-design.md`

## Global Constraints

- Dark-only zinc/violet Tailwind v4 palette; no light theme.
- All icons inline SVG; no external assets or CDN fonts (CSP in `vite.config.ts` allowlists hosts).
- Animation library is `motion` (user's pick); root wrapped in `<MotionConfig reducedMotion="user">` so `prefers-reduced-motion` is respected everywhere.
- Animations use transform/opacity only (no `width`/`height` animation) for mobile smoothness.
- No navigation friction: clicks navigate instantly; press-scale only on action (mutation) buttons, never on navigation links.
- No RPG-specific theming (no mana/HP/classes/guilds/XP/inventory/rarity); quest wording only where it ties to the app name.
- Route paths unchanged; no server/DB/auth/rate-limit changes; nothing under `src/server/` is modified.
- Domain constants rule: shared juice timings live in `src/components/juice/timing.ts` (colocated pure module), not hardcoded inline.
- Standard check before every commit: `pnpm typecheck && pnpm test`. E2e requires `pnpm build` first and fixed port 4173.
- Host toolchain: Node via nvm — non-fish shells need `export PATH="$HOME/.local/share/nvm/v26.15.1/bin:$PATH"` first (see AGENTS.md); pnpm 12.31.0.
- Unit tests import via relative paths **without** `.ts` extension; server files use explicit `.ts` extensions.
- Never commit secrets; review `git diff --staged` before committing.

## Review Focus

1. **Reduced-motion users** — every celebration must collapse to instant state change. Pinned by: `MotionConfig reducedMotion="user"` (Task 1) and a manual emulated-`prefers-reduced-motion` pass (Task 11).
2. **Server rejects a mutation** (love limit reached, blocked pick, finish conflict) — no heart burst / banner / stamp may fire; the existing error message shows. Pinned by: unit tests of `confirmThenCelebrate`'s failure path (Task 1) and the rule that every celebration routes through it (Tasks 5–7).
3. **E2E-asserted copy drift** — the smoke suite hard-asserts nav labels, button names, and loves-left sentences. Pinned by: sanctioned selector updates in Tasks 3, 6, 9 and the preserve-list in Task 9; full `pnpm build && pnpm test:e2e` in Task 11.
4. **SSR/hydration mismatch** — TanStack Start SSRs; random particle values would hydrate differently. Pinned by: deterministic `burstParticles` (no `Math.random`, unit-tested in Task 2) and e2e running against the **built** server (Tasks 3, 11).
5. **Rapid double-clicks double-firing celebrations** — existing `pending` guards must survive the rewrite. Pinned by: keep-guards steps in Tasks 5–7 and the existing e2e vote/pick flows (Task 11).

---

### Task 1: Add `motion`, root `MotionConfig`, and the juice timing/flow module

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml`, `src/routes/__root.tsx`
- Create: `src/components/juice/timing.ts`, `src/components/juice/flow.ts`
- Test: `tests/pages/juice.test.ts`

**Interfaces:**
- Produces: `JUICE` constants object (below) and `confirmThenCelebrate(args)` used by Tasks 5–7; `MotionConfig` wrapper at the root used by all later tasks.

- [ ] **Step 1: Write the failing test** in `tests/pages/juice.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import { JUICE } from "../../src/components/juice/timing";
import { confirmThenCelebrate } from "../../src/components/juice/flow";

describe("JUICE constants", () => {
  it("pins the spec's timing values", () => {
    expect(JUICE.pressScale).toBe(0.96);
    expect(JUICE.pageFadeMs).toBe(150);
    expect(JUICE.loveBurstCount).toBe(6);
    expect(JUICE.nopeShakeMs).toBe(300);
    expect(JUICE.pickBannerMs).toBe(800);
    expect(JUICE.finishStampMs).toBe(700);
  });
});

describe("confirmThenCelebrate", () => {
  it("runs mutate → onConfirmed → refresh, waiting settleMs before refresh", async () => {
    vi.useFakeTimers();
    const order: string[] = [];
    const promise = confirmThenCelebrate({
      mutate: async () => { order.push("mutate"); },
      onConfirmed: () => { order.push("celebrate"); },
      refresh: async () => { order.push("refresh"); },
      settleMs: 800,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(["mutate", "celebrate"]);
    await vi.advanceTimersByTimeAsync(799);
    expect(order).toEqual(["mutate", "celebrate"]);
    await vi.advanceTimersByTimeAsync(1);
    await promise;
    expect(order).toEqual(["mutate", "celebrate", "refresh"]);
    vi.useRealTimers();
  });

  it("propagates mutation errors without celebrating or refreshing", async () => {
    const onConfirmed = vi.fn();
    const refresh = vi.fn();
    await expect(
      confirmThenCelebrate({
        mutate: async () => { throw new Error("rejected"); },
        onConfirmed,
        refresh,
        settleMs: 800,
      }),
    ).rejects.toThrow("rejected");
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes immediately when settleMs is 0", async () => {
    const order: string[] = [];
    await confirmThenCelebrate({
      mutate: async () => { order.push("mutate"); },
      onConfirmed: () => { order.push("celebrate"); },
      refresh: async () => { order.push("refresh"); },
      settleMs: 0,
    });
    expect(order).toEqual(["mutate", "celebrate", "refresh"]);
  });
});
```

- [ ] **Step 2: Run it to verify it fails.** Run: `pnpm test tests/pages/juice.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement `timing.ts` and `flow.ts`.**
  - `timing.ts`: `export const JUICE = { pressScale: 0.96, pageFadeMs: 150, loveBurstCount: 6, nopeShakeMs: 300, pickBannerMs: 800, finishStampMs: 700 } as const;`
  - `flow.ts`: `export interface ConfirmThenCelebrateArgs { mutate: () => Promise<void>; onConfirmed: () => void; refresh: () => Promise<void>; settleMs: number }` and `export async function confirmThenCelebrate(args: ConfirmThenCelebrateArgs): Promise<void>` — await `mutate()`, call `onConfirmed()`, `await new Promise(r => setTimeout(r, settleMs))`, await `refresh()`. Errors from `mutate` propagate before any celebration.
- [ ] **Step 4: Run the test to verify it passes.** Run: `pnpm test tests/pages/juice.test.ts` — Expected: PASS.
- [ ] **Step 5: Add the dependency and wire the root.** Run: `pnpm add motion` (installs latest v12, React-19 compatible; commit the lockfile). In `src/routes/__root.tsx`, import `{ MotionConfig }` from `"motion/react"` and wrap the entire `<body>` content (both the join branch and the app branch) in `<MotionConfig reducedMotion="user">…</MotionConfig>`.
- [ ] **Step 6: Verify.** Run: `pnpm typecheck && pnpm test` — Expected: all PASS.
- [ ] **Step 7: Commit.**

```bash
git add package.json pnpm-lock.yaml src/routes/__root.tsx src/components/juice/timing.ts src/components/juice/flow.ts tests/pages/juice.test.ts
git commit -m "Add motion library, root MotionConfig, and juice timing/flow module"
```

### Task 2: Juice primitives, deterministic particles, and nav icons

**Files:**
- Create: `src/components/juice/particles.ts`, `src/components/juice/primitives.tsx`, `src/components/juice/icons.tsx`
- Test: `tests/pages/juiceParticles.test.ts`

**Interfaces:**
- Consumes: `JUICE` from Task 1.
- Produces: `burstParticles(count)`, `HeartBurst`, `SparkleBurst`, `Stamp`, `ShakeRow`, `PageFade`, and `IconDashboard`/`IconVote`/`IconLog`/`IconSettings` used by Tasks 3–9.

- [ ] **Step 1: Write the failing test** in `tests/pages/juiceParticles.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { burstParticles } from "../../src/components/juice/particles";

describe("burstParticles", () => {
  it("returns exactly count particles", () => {
    expect(burstParticles(6)).toHaveLength(6);
  });
  it("is deterministic (SSR-safe: no Math.random)", () => {
    expect(burstParticles(6)).toEqual(burstParticles(6));
  });
  it("spreads angles across the full circle and keeps distances in range", () => {
    const particles = burstParticles(6);
    const angles = particles.map((p) => p.angle);
    expect(Math.min(...angles)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...angles)).toBeLessThan(360);
    for (const p of particles) {
      expect(p.distance).toBeGreaterThanOrEqual(24);
      expect(p.distance).toBeLessThanOrEqual(64);
      expect(p.size).toBeGreaterThanOrEqual(10);
      expect(p.size).toBeLessThanOrEqual(18);
    }
  });
});
```

- [ ] **Step 2: Run it to verify it fails.** Run: `pnpm test tests/pages/juiceParticles.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement `particles.ts`.** `export interface BurstParticle { angle: number; distance: number; delay: number; size: number }` and `export function burstParticles(count: number): BurstParticle[]` — deterministic per index (e.g. angle = `(360 / count) * i + 15`, distance/size/delay derived from index arithmetic; no randomness).
- [ ] **Step 4: Run the test to verify it passes.** Run: `pnpm test tests/pages/juiceParticles.test.ts` — Expected: PASS.
- [ ] **Step 5: Implement `primitives.tsx`** (all client components importing from `"motion/react"`, consuming `JUICE` and `burstParticles`):
  - `HeartBurst({ show }: { show: boolean })` — when `show` flips true, renders `JUICE.loveBurstCount` ♥ spans from `burstParticles`, each floating up ~40px while fading out over ~600ms, then unmounts (use `AnimatePresence` or a keyed remount).
  - `SparkleBurst({ show }: { show: boolean })` — same shape with ✦ glyphs, violet.
  - `Stamp({ text, show, tone }: { text: string; show: boolean; tone?: "violet" | "red" })` — absolutely-positioned rotated bordered label (same visual language as the existing swipe Like/Pass stamps) that scale-springs in when `show` is true.
  - `ShakeRow({ shake, children }: { shake: boolean; children: ReactNode })` — `motion.div` wrapper that runs an x-keyframe shake (~`JUICE.nopeShakeMs`) when `shake` flips true.
  - `PageFade({ children }: { children: ReactNode })` — `motion.div` with `initial={{ opacity: 0, y: 8 }}`, `animate={{ opacity: 1, y: 0 }}`, duration `JUICE.pageFadeMs / 1000`.
- [ ] **Step 6: Implement `icons.tsx`.** Four inline SVG components `IconDashboard`, `IconVote`, `IconLog`, `IconSettings` — stroke `currentColor`, `aria-hidden`, 16×16 viewBox, glyph choice is the builder's (house, ballot/check, scroll/list, gear). No text content inside the SVGs (e2e asserts exact link text).
- [ ] **Step 7: Verify.** Run: `pnpm typecheck && pnpm test` — Expected: all PASS.
- [ ] **Step 8: Commit.**

```bash
git add src/components/juice/particles.ts src/components/juice/primitives.tsx src/components/juice/icons.tsx tests/pages/juiceParticles.test.ts
git commit -m "Add juice primitives, deterministic burst particles, and nav icons"
```

### Task 3: Nav overhaul — icons, hover glow, "equipped" active state, Quest Log label

**Files:**
- Modify: `src/components/Nav.tsx`, `tests/e2e/smoke.spec.ts`

**Interfaces:**
- Consumes: icons and `JUICE` from Tasks 1–2.

- [ ] **Step 1: Update the e2e expectations first** in `tests/e2e/smoke.spec.ts`: line ~123 nav text array `"Scores"` → `"Quest Log"`; line ~247 `nav.filter({ hasText: "Scores" })` → `hasText: "Quest Log"`. Keep the `bg-violet-500/15` class assertions unchanged (Step 3 preserves that class).
- [ ] **Step 2: Run e2e to verify it fails.** Run: `pnpm build && pnpm test:e2e` — Expected: FAIL on the nav text assertion.
- [ ] **Step 3: Implement in `src/components/Nav.tsx`.**
  - Change the `/backlog` item label from `"Scores"` to `"Quest Log"`.
  - Render the matching icon component inside each `Link` before the label, `aria-hidden`, sized ~1em, with a small gap.
  - Hover: add a violet glow (`hover:shadow-[0_0_12px_rgba(139,92,246,0.25)]` or equivalent ring/glow) alongside the existing hover classes.
  - Active ("equipped"): **keep** the existing `activeProps` class `bg-violet-500/15 text-violet-300` (e2e depends on it) and add `ring-1 ring-violet-500/50` plus a small marker (e.g. a `•` or left indicator span, `aria-hidden`).
  - Keep link text nodes exactly `Dashboard`, `Vote`, `Quest Log`, `Settings` — no extra whitespace text inside the links.
- [ ] **Step 4: Verify.** Run: `pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e` — Expected: all PASS.
- [ ] **Step 5: Commit.**

```bash
git add src/components/Nav.tsx tests/e2e/smoke.spec.ts
git commit -m "Game-menu nav: icons, hover glow, equipped active state, Quest Log label"
```

### Task 4: Page-transition fade on route change

**Files:**
- Modify: `src/routes/__root.tsx`

**Interfaces:**
- Consumes: `PageFade` from Task 2.

- [ ] **Step 1: Implement.** In `RootDocument`, wrap the authenticated app's `<main>` content in `<PageFade key={pathname}>` where `pathname` comes from `useRouterState({ select: (s) => s.location.pathname })` (the component already uses `useRouterState` for `isJoin`). Keying on pathname remounts the fade per route. Leave the join branch unwrapped.
- [ ] **Step 2: Verify.** Run: `pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e` — Expected: all PASS (e2e exercises many navigations; the 150ms fade must not break any assertion — Playwright auto-waits).
- [ ] **Step 3: Commit.**

```bash
git add src/routes/__root.tsx
git commit -m "Fade page content in on route change"
```

### Task 5: Voting feedback — love burst, ok pop, nope shake, score-bar animation, loves counter

**Files:**
- Modify: `src/components/VotingVoteControls.tsx`, `src/components/VotingNopeToggle.tsx`, `src/components/VotingGameRow.tsx`, `src/components/VotingScoreBar.tsx`, `src/routes/vote/index.tsx`, `src/routes/backlog.tsx`
- Create: `src/components/VotingLovesCounter.tsx`

**Interfaces:**
- Consumes: `JUICE`, `confirmThenCelebrate`, `HeartBurst`, `ShakeRow` from Tasks 1–2.
- Produces: `VotingLovesCounter` (used in Task 5 only); `VotingNopeToggleProps` gains `onFlagged?: () => void`.

- [ ] **Step 1: `VotingScoreBar.tsx`** — replace the inner fill `div` (currently `style={{ width: percent% }}`) with a `motion.div` of full width, `style={{ transformOrigin: "left" }}`, `initial={false}`, `animate={{ scaleX: percent / 100 }}`, keeping the existing gradient/blocked classes and the outer `role="progressbar"` wrapper untouched.
- [ ] **Step 2: `VotingVoteControls.tsx`** — keep the existing `pending` guard and error handling. Convert the two buttons to `motion.button` with `whileTap={{ scale: JUICE.pressScale }}`. Add local `celebrate` state (`"ok" | "love" | null`); rewrite `run()` to use `confirmThenCelebrate` with `mutate` = the existing `setVote` call, `onConfirmed` = `() => setCelebrate(level)`, `refresh` = `router.invalidate()`, `settleMs: 0`. Render `<HeartBurst show={celebrate === "love"} />` anchored at the love button (relative wrapper), and a brief scale-pop on the ok button when `celebrate === "ok"` (e.g. keyed `motion.span` checkmark or animate scale 1→1.25→1). Reset `celebrate` after the burst (~600ms timeout).
- [ ] **Step 3: `VotingNopeToggle.tsx` + `VotingGameRow.tsx`** — add `onFlagged?: () => void` to `VotingNopeToggleProps`; call it after `flagGame` succeeds (not on unflag). In `VotingGameRow`, add local `shake` state, wrap the `<li>` content in `ShakeRow` (or make the `li` itself the motion element), and pass `onFlagged={() => { setShake(true); setTimeout(() => setShake(false), JUICE.nopeShakeMs); }}`.
- [ ] **Step 4: `VotingLovesCounter.tsx`** — new component with props `{ lovesLeft: number; variant: "header" | "chip" }`. It must render **exactly** the current strings (e2e asserts them): header variant → `You have {lovesLeft} of {LOVE_LIMIT} loves left — oks are unlimited.`; chip variant → the text `Loves left` followed by `{lovesLeft} / {LOVE_LIMIT}` (keep the existing chip markup/classes from `backlog.tsx`). Animate the number with a keyed `motion.span` (`key={lovesLeft}`, scale 1.4→1 spring) so it ticks on change. Use it in `src/routes/vote/index.tsx` (replacing the header `<p>` text; keep the `round.ranked.length > 0` conditional in the route) and `src/routes/backlog.tsx` (replacing the chip). Do **not** touch `DashboardVoteCta.tsx` — its loves sentences are e2e-asserted and stay as-is.
- [ ] **Step 5: Verify.** Run: `pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e` — Expected: all PASS (e2e votes loves/oks/nopes and asserts the loves-left sentences).
- [ ] **Step 6: Commit.**

```bash
git add src/components/VotingVoteControls.tsx src/components/VotingNopeToggle.tsx src/components/VotingGameRow.tsx src/components/VotingScoreBar.tsx src/components/VotingLovesCounter.tsx src/routes/vote/index.tsx src/routes/backlog.tsx
git commit -m "Juice voting: love burst, ok pop, nope shake, animated score bars, ticking loves counter"
```

### Task 6: Pick confirm — "Accept Quest" button, "Quest accepted!" banner, playing-card entrance

**Files:**
- Modify: `src/components/NextPickPanel.tsx`, `src/components/DashboardPlayingCard.tsx`, `tests/e2e/smoke.spec.ts`

**Interfaces:**
- Consumes: `JUICE`, `confirmThenCelebrate`, `SparkleBurst` from Tasks 1–2.

- [ ] **Step 1: Update e2e** in `tests/e2e/smoke.spec.ts`: replace all five `"Pick & start playing"` button-name assertions (lines ~381, 384, 431, 457, 483) with `"Accept Quest"`.
- [ ] **Step 2: Run e2e to verify it fails.** Run: `pnpm build && pnpm test:e2e` — Expected: FAIL on the button name.
- [ ] **Step 3: Implement in `NextPickPanel.tsx`.** Keep the `pending` guard and error UI. Change the confirm button label to `pending ? "Accepting…" : "Accept Quest"` and make it a `motion.button` with `whileTap={{ scale: JUICE.pressScale }}`. Add local `accepted` state; rewrite `handleConfirm` to use `confirmThenCelebrate` with `mutate` = `confirmPick`, `onConfirmed` = `() => setAccepted(true)`, `refresh` = `router.invalidate()`, `settleMs: JUICE.pickBannerMs`. **Remove the `navigate({ to: "/" })` call** (no-op — the panel already lives on `/`) and the now-unused `useNavigate` import. When `accepted` is true, render a "Quest accepted!" banner with `<SparkleBurst show />` in place of the fieldset and button row (the delayed invalidate then swaps in the playing card).
- [ ] **Step 4: Implement in `DashboardPlayingCard.tsx`.** Wrap the `<article>` in a `motion.article` (or convert it) with `initial={{ opacity: 0, y: 12 }}` and `animate={{ opacity: 1, y: 0 }}` so the newly-playing game animates in after the pick.
- [ ] **Step 5: Verify.** Run: `pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e` — Expected: all PASS (e2e clicks Accept Quest and asserts the dashboard updates; Playwright auto-waits through the 800ms banner).
- [ ] **Step 6: Commit.**

```bash
git add src/components/NextPickPanel.tsx src/components/DashboardPlayingCard.tsx tests/e2e/smoke.spec.ts
git commit -m "Accept Quest flow: confirmation banner with sparkles and playing-card entrance"
```

### Task 7: Finish game — "GG!" stamp with delayed refresh

**Files:**
- Modify: `src/components/DashboardLifecyclePanel.tsx`, `src/components/DashboardPlayingCard.tsx`, `src/routes/index.tsx`

**Interfaces:**
- Consumes: `JUICE`, `confirmThenCelebrate`, `Stamp` from Tasks 1–2.
- Produces: `DashboardLifecyclePanelProps` gains `onFinished?: () => void`; `DashboardPlayingCardProps` gains `stamp?: string | null`.

- [ ] **Step 1: Wire state in `src/routes/index.tsx`.** Add `const [ggStamp, setGgStamp] = useState(false);` in `DashboardPage`; pass `onFinished={() => setGgStamp(true)}` to `<DashboardLifecyclePanel>` and `stamp={ggStamp ? "GG!" : null}` to `<DashboardPlayingCard>`.
- [ ] **Step 2: `DashboardLifecyclePanel.tsx`.** Add `onFinished?: () => void` to the props interface and thread it into `FinishGamePanel`. Keep the `pending` guard and error UI. Rewrite `finish()` to use `confirmThenCelebrate` with `mutate` = `finishGame`, `onConfirmed` = `onFinished` (shows the stamp), `refresh` = `router.invalidate()`, `settleMs: JUICE.finishStampMs`. Make the button a `motion.button` with `whileTap`. `PickNowPanel` is unchanged.
- [ ] **Step 3: `DashboardPlayingCard.tsx`.** Add `stamp?: string | null` to props; make the `<article>` `relative` and render `<Stamp text={stamp ?? ""} show={stamp != null} />` overlaid on the card (top-right area) when provided.
- [ ] **Step 4: Verify.** Run: `pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e` — Expected: all PASS (e2e finishes a game and asserts the dashboard swaps to the vote CTA).
- [ ] **Step 5: Commit.**

```bash
git add src/routes/index.tsx src/components/DashboardLifecyclePanel.tsx src/components/DashboardPlayingCard.tsx
git commit -m "Finish game with a GG! stamp before the dashboard refreshes"
```

### Task 8: Swipe stamp pop at threshold

**Files:**
- Modify: `src/components/SwipeCardStage.tsx`

**Interfaces:**
- Consumes: `SWIPE_THRESHOLD` from `./SwipeSession` (already imported), motion from Task 1.

- [ ] **Step 1: Implement.** Keep the existing drag/fly-out logic, visibility conditions (`drag > 20` / `drag < -20`), and stamp markup. Convert the two stamp `<span>`s to `motion.span` and add a scale/rotate spring that plays when `|drag|` crosses `SWIPE_THRESHOLD` (100) — e.g. `animate={{ scale: Math.abs(drag) >= SWIPE_THRESHOLD || flying ? 1.15 : 1 }}` with a spring transition — so the stamp "pops" at the commit point. Do not change `SwipeSession.ts` or the swipe server functions.
- [ ] **Step 2: Verify.** Run: `pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e` — Expected: all PASS (e2e includes a swipe-deck test).
- [ ] **Step 3: Commit.**

```bash
git add src/components/SwipeCardStage.tsx
git commit -m "Pop the swipe Like/Pass stamps when the drag crosses the threshold"
```

### Task 9: Wording pass — Hall of Fame

**Files:**
- Modify: `src/routes/backlog.tsx`, `src/routes/finished.tsx`

**Interfaces:**
- None new.

- [ ] **Step 1: Implement.**
  - `src/routes/backlog.tsx` (~line 96): link text `Finished games →` → `Hall of Fame →`.
  - `src/routes/finished.tsx`: add a visible page heading `<h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Hall of Fame</h1>` at the top of `FinishedPage`'s container (the page has no heading today).
  - **Preserve list — do not change any of these e2e-asserted strings:** nav labels `Dashboard`/`Vote`/`Settings`; `Loves left`; all `You have N of 2 loves left — oks are unlimited.` sentences; `Vote closed — waiting for the admin to confirm the next game.`; `aria-label="Finished stats"`; `Nothing finished yet`; `Ok`, `♥ Love` button names; `Tinder Mode`. Also leave `vote/how-it-works.tsx` copy untouched (mechanics docs stay clear, not whimsical).
- [ ] **Step 2: Verify.** Run: `pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e` — Expected: all PASS.
- [ ] **Step 3: Commit.**

```bash
git add src/routes/backlog.tsx src/routes/finished.tsx
git commit -m "Rename finished games to Hall of Fame"
```

### Task 10: Consistent button feedback on the remaining screens

**Files:**
- Modify: `src/components/GamesGameForm.tsx`, `src/components/GamesRawgAddForm.tsx`, `src/components/GamesRawgSearch.tsx`, `src/components/GamesDeleteGameButton.tsx`, `src/components/SettingsNameForm.tsx`, `src/components/SettingsLogoutButton.tsx`, `src/components/SettingsInviteManager.tsx`, `src/components/AuthJoinForm.tsx`, `src/routes/games/$id/index.tsx`, `src/routes/games/$id/edit.tsx`, `src/routes/games/new.tsx`

**Interfaces:**
- Consumes: `JUICE.pressScale` from Task 1.

- [ ] **Step 1: Implement.** In each listed file, convert action (mutation/submit) `<button>` elements to `motion.button` with `whileTap={{ scale: JUICE.pressScale }}` and add a subtle violet hover glow consistent with Task 3's nav glow. **Rule:** press-scale only on action buttons — never on `Link`/navigation elements (anti-friction constraint). Keep all existing classes, labels, disabled states, and `pending` guards exactly as they are; this task changes no copy.
- [ ] **Step 2: Verify.** Run: `pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e` — Expected: all PASS (e2e submits forms, joins, edits games).
- [ ] **Step 3: Commit.**

```bash
git add src/components/GamesGameForm.tsx src/components/GamesRawgAddForm.tsx src/components/GamesRawgSearch.tsx src/components/GamesDeleteGameButton.tsx src/components/SettingsNameForm.tsx src/components/SettingsLogoutButton.tsx src/components/SettingsInviteManager.tsx src/components/AuthJoinForm.tsx "src/routes/games/\$id/index.tsx" "src/routes/games/\$id/edit.tsx" src/routes/games/new.tsx
git commit -m "Consistent press-scale and hover glow on action buttons across all screens"
```

### Task 11: Final verification and polish pass

**Files:**
- Modify: whatever the verification turns up.

- [ ] **Step 1: Run the full gate.** Run: `pnpm typecheck && pnpm test && pnpm build && pnpm test:e2e` — Expected: all PASS.
- [ ] **Step 2: Manual visual pass.** Start the dev server (`pnpm dev`), walk the core loop at desktop and a mobile viewport (390px): cast a love (burst + counter tick), cast an ok, flag a nope (shake), swipe a card past the threshold (stamp pop), run Accept Quest as admin (banner → playing card entrance), finish a game (GG! stamp). Check the nav hover/equipped states.
- [ ] **Step 3: Reduced-motion pass.** Emulate `prefers-reduced-motion: reduce` (devtools) and repeat Step 2 — every celebration must collapse to an instant state change with no motion.
- [ ] **Step 4: Fix anything found, re-run Step 1, and commit.**

```bash
git add -A src tests
git commit -m "Polish game-feel pass after visual and reduced-motion review"
```

---

## Self-review notes (author)

- **Spec coverage:** every spec section maps to tasks — wording map → Tasks 3, 6, 9; feedback moments 1–4 → Task 5; moment 5 → Task 6; moment 6 → Task 7; moment 7 → Task 5 (score bar); moment 8 → Tasks 3–4; moment 9 → Task 8; moment 10 → Task 10; constraints → Global Constraints + Tasks 1–2; file map → per-task Files blocks; builder-check resolutions → Tasks 1 (timing rule), 6 (topology), 7 (stamp ordering), 3/6/9 (e2e scope), 9 (Hall of Fame target), 5 (scaleX).
- **Type consistency:** `JUICE`, `confirmThenCelebrate`, `burstParticles`, primitives, and the prop additions (`onFlagged`, `onFinished`, `stamp`) are defined once in Tasks 1–2/5/7 and consumed with the same names later.
- **Proportion:** code blocks appear only for tests and exact pinned strings/signatures; component bodies are left to the implementer.
