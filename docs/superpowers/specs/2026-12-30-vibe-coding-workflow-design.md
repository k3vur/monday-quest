# Design: Vibe-coding workflow — deploy tiers, Pi preview, prod backups

Date: 2026-12-30
Status: approved by the owner in conversation, 2026-12-30; builder-check round
incorporated 2026-12-30 (see "Builder check round" at the end)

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
  documented restore procedure that can honestly promise full recovery.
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
  media bucket other than the scheduled/on-demand backup export and the
  CI-tracked migration path.
- Process overhead that makes small fixes slower than just doing them.

## Permanent invariant: data safety (applies to every change, always)

Data safety is not a tier and never gates anything — it is always true:

- Scheduled backups of prod D1 + R2 media run whether or not any change is
  in flight (see "Backups" below), plus on-demand backups before data-path
  changes and pre-migration snapshots in CI.
- Agents never run migrations, writes, or deletions against production D1/R2.
  Prod is only ever changed by CI deploy of `main` (schema migrations run via
  the existing tracked `pnpm d1:migrate:remote` path in CI, preceded by a
  pre-migration snapshot).
- Existing guarded-write and auth-gate invariants in `docs/SECURITY.md` and
  `docs/ARCHITECTURE.md` continue to apply unchanged.

## The three categories

Every task an agent picks up falls into exactly one category. The category
determines what the agent does with the finished work.

| Category | What belongs here | What the agent does |
|---|---|---|
| **Incremental** | Changes to things that already exist: minor styling, button renames, copy tweaks, bug fixes, refactors, docs, dependency bumps | Implement → `pnpm typecheck && pnpm test` → commit in coherent units → **push to `main` itself** → CI deploys → report what shipped. No waiting for the owner. **Exception — data-path changes (below) require a fresh backup first.** |
| **See-it-first** | Genuinely *new* things: a new page, a new flow (swipe mode, the quest flow), a new interaction pattern | Implement on a dated branch → checks green → push the branch and open a **draft PR** (CI checks run on it; the owner's approval is recorded there) → start a preview instance on the host Pi (below) → send the owner the URL + what to check → **wait, do not merge** |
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

### Data-path exception (backup-first rule)

The new-vs-existing test alone does not clear changes that touch prod data
paths. A bug fix to media-deletion ordering, guarded writes, session/auth
handling, or the voting engine counts as "incremental" by the test above but
lands directly on prod data. Rule: **any change touching `schema.ts` /
migrations, `src/server/auth/**`, media deletion/pipeline, or the voting
engine may be pushed to `main` only after a fresh on-demand backup
(`pnpm backup:prod`) has just completed successfully.** The agent runs the
backup itself before pushing; no owner involvement needed. This keeps the
incremental flow fast while bounding the loss window for data-path mistakes
to "since the last backup" instead of "since last Sunday".

### Talk-first trigger

"Talk-first" is about *domain model or core mechanics*, not about how big a
diff looks. Trigger examples: changing vote math or heat decay, the
backlog → chosen → playing → finished lifecycle, session/invite semantics,
what media may be stored or served. A large CSS refactor is not talk-first.
When an agent recognizes a talk-first task, its job is to start a design
conversation (brainstorming), not to implement and show.

## See-it-first branch and PR mechanics

- The agent works on a dated branch (`YYYY-MM-DD-<topic>`), runs the standard
  check locally, then **pushes the branch to origin and opens a draft PR**
  (`gh pr create --draft`). Nothing deploys from a branch push; CI's `check`
  job runs on the PR so checks are verified in CI, not just locally, and the
  owner's approval is recorded in the PR rather than only in chat.
- Overnight/async work is therefore never stranded solely on the Pi's SD
  card: the branch and PR exist on origin.
- The owner reviews on his phone via the preview instance (below), then
  comments/approves in the PR or says "looks good" in chat. Only then does
  the agent mark the PR ready, merge to `main`, and push — CI deploys.
- "Change X" feedback: agent iterates on the same branch, pushes (PR
  updates, CI re-runs), restarts the preview, asks again.

## Preview instance (see-it-first mechanics)

The preview runs on the host machine — a Raspberry Pi 4 (`midgar2`) on the
owner's tailnet — using the sqlite driver with throwaway data. Production
(Cloudflare Workers, D1, R2) is never involved.

- **Start** (`pnpm preview:start`, to be implemented): fresh throwaway
  `DATA_DIR` (e.g. `data/preview/`), `pnpm db:seed` for dummy data (demo
  games, votes, and a demo invite file), dev server on port 3000, exposed via
  `tailscale serve` on the `:8443` → `localhost:3000` mapping.
- **Reachability**: tailnet only. Funnel (public internet) on `:8443` is
  turned **off** (see "Host ops note" — approved 2026-12-30, execution
  pending owner confirmation); the owner's iPhone is on the tailnet
  (`iphone-14-pro`). URL: `https://midgar2.tail68625b.ts.net:8443`.
- **Review**: the owner opens the URL on his phone (Tailscale running),
  joins with the demo invite, clicks through the new flow.
- **Approval**: owner says "looks good" → agent runs `pnpm preview:stop`
  (kill server, wipe throwaway `DATA_DIR`, unset the serve mapping), merges
  the PR to `main`, pushes, watches CI, confirms the deploy.
- Only one preview instance runs at a time; a second `preview:start` while
  one is running should fail with a clear message rather than silently
  reusing or clobbering the first one's data.

### Host ops note (2026-12-30): retiring the old Docker deployment

The host was still running the pre-Workers self-hosted deployment, which
AGENTS.md describes as removed: Docker container `games-backlog`
(`games-backlog:latest`, created 2026-12-27, `unless-stopped`, healthy),
published to `127.0.0.1:3000`, `DATA_DIR=/data` on volume
`games-backlog-prod-data-v2`, `PUBLIC_URL=https://midgar2.tail68625b.ts.net:8443`
— i.e. **publicly exposed via Tailscale Funnel**. An older volume
`games-backlog-prod-data` also exists. The owner confirmed on 2026-12-30
that this is a stale leftover from the Workers migration and approved
retiring it:

1. Archive both volumes to `/home/kevin/backups/` (tar.gz, dated) — the
   volume survives a container stop, but archive first anyway.
2. `sudo tailscale funnel 8443 off` — removes the public exposure; the
   separate `:443` → `127.0.0.1:8123` (Home Assistant) Funnel mapping is
   out of scope and left untouched (flagged to the owner separately).
3. `docker update --restart=no`, `docker stop`, and `docker rename` to
   `games-backlog-retired-2026-12-30`. The container and volumes are kept,
   not deleted.

After step 3, port 3000 and the `:8443` mapping are free for the preview
instance. Status at doc-update time: approved by the owner; commands handed
to the owner to execute (tool-approval filter blocked agent execution).

## Backups

- **Scheduled (weekly)**: a GitHub Actions cron workflow (Sunday night) runs
  `scripts/backup-prod.mjs` (`pnpm backup:prod`):
  - D1 export → timestamped SQL dump in a dedicated `backups` R2 bucket.
  - **Actual media bytes**: copy all objects from the R2 `MEDIA` bucket into
    the backups bucket (timestamped prefix), plus a manifest (keys + sizes +
    content types). A manifest alone is NOT sufficient — media rows store
    only a random filename, not the source URL, so bytes cannot be
    re-derived; the owner chose full byte copies (media volume is
    quota-capped via `app_counters.media_bytes`, so cost is bounded).
  - The workflow ensures the backups bucket exists, like the deploy
    workflow ensures the media bucket.
- **On-demand mode**: `pnpm backup:prod` runs the same export immediately;
  used by the backup-first rule for data-path changes.
- **Pre-migration snapshot (builder's call, owner vetoable)**: CI takes a D1
  snapshot into the backups bucket *before* `pnpm d1:migrate:remote` applies
  migrations on any push to `main`. Migrations are one-way and run on every
  push — including incremental pushes an agent makes at any hour — so
  without this, a bad migration on a Tuesday means a Sunday backup loses up
  to 7 days of real member data. With it, the loss window is "since the last
  deploy". Retention: keep the last N snapshots/dumps (N decided by the
  builder, documented in RUNBOOK).
- **Restore**: procedure documented in `docs/RUNBOOK.md` — restore a D1 dump
  via cf/wrangler, re-upload media bytes from the backups bucket per the
  manifest. The restore procedure must be written against what the backup
  actually contains (full bytes), not against a manifest-only design.

## Documentation changes (the agent-facing contract)

- **`AGENTS.md`**: new "Workflow" section — the three categories, the
  classification rule of thumb, the unsure-default, the data-path
  backup-first exception, push authority (incremental: agent pushes to
  `main` itself; see-it-first: push branch + draft PR, merge only on owner
  approval; this supersedes the old plan-era rule of "never push, owner
  pushes in the morning"), the preview procedure (`pnpm preview:start` /
  `pnpm preview:stop`), and the data-safety invariant (never touch prod
  D1/R2 except via CI and the backup script).
- **`docs/RUNBOOK.md`**: ops details — tailscale serve/funnel configuration
  for the preview, the retired Docker deployment note, backup schedule,
  on-demand backup, pre-migration snapshots, and the restore procedure.
- Old standalone plan files (`OVERNIGHT-PLAN.md`, `UI-CLEANUP-PLAN.md`) keep
  their own ground rules; where they conflict with the new `AGENTS.md`
  workflow, `AGENTS.md` wins and the plans are historical.

## Approaches considered

1. **Risk-tier framing ("risky = data/auth changes need preview")** —
   rejected by the owner. Data safety turned out to be a permanent
   invariant, not a gate; what actually needs preview is *new flows and UI*,
   which is mostly orthogonal to which files a diff touches. (The data-path
   backup-first exception is the narrow residue of this idea the owner
   kept.)
2. **Second Cloudflare Worker + D1 + R2 as the preview environment** —
   rejected by the owner. A preview on the host Pi via Tailscale is cheaper,
   reuses the sqlite driver and `pnpm db:seed` dummy data, and is reachable
   from his phone without new Cloudflare resources.
3. **Preview everything user-visible** — rejected by the owner: minor
   styling and renames should just deploy; only genuinely new flows/UI need
   his eyes first.
4. **Manual backup script run by the owner** — rejected in favor of a
   scheduled CI cron; the owner should never have to remember backups.
5. **Manifest-only media backup** — rejected after the builder check showed
   media bytes cannot be re-derived from a dump + manifest (rows store only
   random filenames); the owner chose copying actual bytes weekly.
6. **Local-only preview branches** — rejected by the owner in favor of
   pushing the branch + draft PR, so CI checks run and approval is recorded
   durably.

## What's left to the builder

- Exact implementation of `pnpm preview:start` / `pnpm preview:stop`
  (script shape: shell script vs. node; where the throwaway `DATA_DIR`
  lives; how the dev server is started/stopped; how `tailscale serve` is
  configured and unset — may need sudo on the host; passwordless sudo
  exists on the host per the builder check).
- Whether the preview runs `pnpm dev` or the built server (`pnpm build &&
  pnpm start`) — builder's call, weighing startup time vs. prod fidelity.
- Backup script mechanics: exact cf/wrangler commands for D1 export and R2
  copy/listing, bucket naming, retention count N, timestamp format.
- CI workflow details: cron expression, secret reuse from the deploy
  workflow, the pre-migration snapshot step, and confirming the `check` job
  triggers on draft PRs from dated branches.
- Draft-PR mechanics for agents: `gh` availability/auth on the host.
- Executing the host ops note (owner runs the commands; agent verifies
  afterwards: port 3000 free, `tailscale serve status` shows no `:8443`
  funnel, container renamed and stopped).

## Builder check round (2026-12-30)

A fresh subagent reviewed this document against the repo and the live host.
Its questions and their resolutions:

1. **Live Docker deployment on the host, publicly exposed via Funnel, port
   3000 occupied** → owner: retire it. See "Host ops note". (Urgent; also
   flagged the separate Home Assistant Funnel exposure on `:443`.)
2. **Manifest-only media backup cannot restore bytes** → owner: copy actual
   bytes weekly. Backups section updated.
3. **Weekly cadence vs. one-way migrations on every push to `main`** →
   settled by the builder (this doc's author): CI pre-migration D1 snapshot
   before `d1:migrate:remote`; owner can veto.
4. **Local-only branches strand overnight work; no CI checks** → owner:
   push branch + draft PR. See "See-it-first branch and PR mechanics".
5. **Data-path bug fixes would push straight to prod under the
   new-vs-existing test** → owner: backup-first rule. See "Data-path
   exception".

Calls made by the builder (author) that the owner should check: the
pre-migration snapshot (item 3), retention count left to the implementer,
and preview port/mapping reuse (:3000/:8443) now that the container is
being retired.
