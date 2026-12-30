# Design: Vibe-coding workflow — deploy tiers, Pi preview, prod backups

Date: 2026-12-30
Status: approved by the owner in conversation, 2026-12-30

## Intent and why

This app is vibe coded: the owner directs agents (often asynchronously,
sometimes overnight) that plan, implement, and commit. Until now every push
to `main` deployed straight to production with no preview step, and prod held
no real data. That is changing: prod now has real data (real members, real
votes, real media), and the owner wants a flow where (a) prod data is always
safe, (b) new flows and UI are verified by the owner on his phone before
anyone else sees them, and (c) agents know the flow without being told each
time.

This document defines that flow. It is the design for changes to
`AGENTS.md`, `RUNBOOK.md`, `package.json` scripts, `scripts/`, Tailscale
config on the host Pi, and CI — not for app behavior itself.

## Goals

- Prod data (D1 + R2 media) is backed up automatically on a schedule, with a
  documented restore procedure.
- Nothing genuinely new reaches the owner's friends without the owner seeing
  it first on his phone.
- Small, incremental changes deploy immediately without waiting for the owner.
- Any agent, in any session, follows the same flow by reading `AGENTS.md`.
- Domain-model-magnitude changes are designed *with* the owner before code
  is written.

## Non-goals

- No preview environment on Cloudflare (no second Worker/D1/R2 stack).
- No change to the app's runtime architecture, auth model, or domain rules.
- No requirement that the owner review every commit — only genuinely new
  flows and UI.
- No automatic merge/deploy of preview branches; the owner's explicit
  approval is always the gate.

## Anti-goals

- An agent pushing a new user-facing flow to prod without the owner having
  seen it.
- An agent running any operation against the production D1 database or R2
  media bucket other than the scheduled backup export.
- Process overhead that makes small fixes slower than just doing them.

## Permanent invariant: data safety (applies to every change, always)

Data safety is not a tier and never gates anything — it is always true:

- Scheduled backups of prod D1 + R2 media manifest run whether or not any
  change is in flight (see "Backups" below).
- Agents never run migrations, writes, or deletions against production D1/R2.
  Prod is only ever changed by CI deploy of `main` (schema migrations run via
  the existing tracked `pnpm d1:migrate:remote` path in CI).
- Existing guarded-write and auth-gate invariants in `docs/SECURITY.md` and
  `docs/ARCHITECTURE.md` continue to apply unchanged.

## The three categories

Every task an agent picks up falls into exactly one category. The category
determines what the agent does with the finished work.

| Category | What belongs here | What the agent does |
|---|---|---|
| **Incremental** | Changes to things that already exist: minor styling, button renames, copy tweaks, bug fixes, refactors, docs, dependency bumps | Implement → `pnpm typecheck && pnpm test` → commit in coherent units → **push to `main` itself** → CI deploys → report what shipped. No waiting for the owner. |
| **See-it-first** | Genuinely *new* things: a new page, a new flow (swipe mode, the quest flow), a new interaction pattern | Implement on a dated branch → checks green → start a preview instance on the host Pi (below) → send the owner the URL + what to check → **wait, do not push** |
| **Talk-first** | Domain-model magnitude: voting math, game lifecycle, auth/invite model, media pipeline semantics | **Stop and design it with the owner before writing code** (a design spec in `docs/superpowers/specs/`, like the ok/love vote design). After the design is approved, implement — normally also via see-it-first preview, since these are user-visible. |

### Rule of thumb for incremental vs. see-it-first

Agents must be able to classify without asking. The documented test:

> Does this change how an existing screen or flow works, or does it add
> something that did not exist before? Existing → incremental, deploy.
> New → see-it-first, preview.

When genuinely unsure, default to **see-it-first** (preview). The cost is one
look on the owner's phone; the owner can always reply "yeah, fine, ship it".
Non-harmful annoyances in incremental changes are explicitly acceptable —
nobody will complain about a slightly off button label.

### Talk-first trigger

"Talk-first" is about *domain model or core mechanics*, not about how big a
diff looks. Trigger examples: changing vote math or heat decay, the
backlog → chosen → playing → finished lifecycle, session/invite semantics,
what media may be stored or served. A large CSS refactor is not talk-first.
When an agent recognizes a talk-first task, its job is to start a design
conversation (brainstorming), not to implement and show.

## Preview instance (see-it-first mechanics)

The preview runs on the host machine — a Raspberry Pi 4 (`midgar2`) on the
owner's tailnet — using the sqlite driver with throwaway data. Production
(Cloudflare Workers, D1, R2) is never involved.

- **Start** (`pnpm preview:start`, to be implemented): fresh throwaway
  `DATA_DIR` (e.g. `data/preview/`), `pnpm db:seed` for dummy data (demo
  games, votes, and a demo invite file), dev server on port 3000, exposed via
  `tailscale serve` on the existing `:8443` → `localhost:3000` mapping.
- **Reachability**: tailnet only. The existing Funnel (public internet)
  on `:8443` must be turned **off** (one-time ops step); the owner's iPhone
  is on the tailnet (`iphone-14-pro`). URL:
  `https://midgar2.tail68625b.ts.net:8443`.
- **Review**: the owner opens the URL on his phone (Tailscale running),
  joins with the demo invite, clicks through the new flow.
- **Approval**: owner says "looks good" → agent runs `pnpm preview:stop`
  (kill server, wipe throwaway `DATA_DIR`, unset the serve mapping), merges
  the branch to `main`, pushes, watches CI, confirms the deploy.
- **Change requests**: owner says "change X" → agent iterates on the branch,
  restarts the preview, asks again. The branch is never pushed to `main`
  without explicit approval.
- Only one preview instance runs at a time; a second `preview:start` while
  one is running should fail with a clear message rather than silently
  reusing or clobbering the first one's data.

## Backups

- **What**: weekly export of the production D1 database as a timestamped SQL
  dump, plus a media manifest (object keys + sizes) of the R2 `MEDIA`
  bucket, both written to a dedicated `backups` R2 bucket.
- **How**: a new `scripts/backup-prod.mjs` (run via `pnpm backup:prod`),
  executed by a new GitHub Actions scheduled workflow (weekly, Sunday night)
  using the same secrets as the deploy workflow. The workflow should also
  ensure the backups bucket exists, like the deploy workflow ensures the
  media bucket.
- **Restore**: procedure documented in `docs/RUNBOOK.md` (restore a D1 dump
  via cf/wrangler, re-upload media from the manifest if ever needed).
- Backups run on a schedule regardless of any change in flight; they are
  part of the permanent data-safety invariant, not of any category.

## Documentation changes (the agent-facing contract)

- **`AGENTS.md`**: new "Workflow" section — the three categories, the
  classification rule of thumb, the unsure-default, push authority
  (incremental: agent pushes to `main` itself; this supersedes the old
  plan-era rule of "never push, owner pushes in the morning"), the preview
  procedure (`pnpm preview:start` / `pnpm preview:stop`), and the
  data-safety invariant (never touch prod D1/R2 except via CI).
- **`docs/RUNBOOK.md`**: ops details — tailscale serve/funnel configuration
  for the preview, backup schedule and restore procedure.
- Old standalone plan files (`OVERNIGHT-PLAN.md`, `UI-CLEANUP-PLAN.md`) keep
  their own ground rules; where they conflict with the new `AGENTS.md`
  workflow, `AGENTS.md` wins and the plans are historical.

## Approaches considered

1. **Risk-tier framing ("risky = data/auth changes need preview")** —
   rejected by the owner. Data safety turned out to be a permanent
   invariant, not a gate; what actually needs preview is *new flows and UI*,
   which is mostly orthogonal to which files a diff touches.
2. **Second Cloudflare Worker + D1 + R2 as the preview environment** —
   rejected by the owner. A preview on the host Pi via Tailscale is cheaper,
   reuses the sqlite driver and `pnpm db:seed` dummy data, and is reachable
   from his phone without new Cloudflare resources.
3. **Preview everything user-visible** — rejected by the owner: minor
   styling and renames should just deploy; only genuinely new flows/UI need
   his eyes first.
4. **Manual backup script run by the owner** — rejected in favor of a
   scheduled CI cron; the owner should never have to remember backups.

## What's left to the builder

- Exact implementation of `pnpm preview:start` / `pnpm preview:stop`
  (script shape: shell script vs. node; where the throwaway `DATA_DIR`
  lives; how the dev server is started/stopped; how `tailscale serve` is
  configured and unset — may need sudo on the host).
- Whether the preview runs `pnpm dev` or the built server (`pnpm build &&
  pnpm start`) — builder's call, weighing startup time vs. prod fidelity.
- Backup script mechanics: exact cf/wrangler commands for D1 export and R2
  listing, bucket naming, retention (how many weekly dumps to keep).
- CI workflow details: cron expression, secret reuse from the deploy
  workflow.
- The one-time ops step of turning Funnel off on `:8443` (owner or
  operator executes; needs host access).
