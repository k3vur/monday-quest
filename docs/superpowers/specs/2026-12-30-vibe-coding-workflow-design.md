# Design: Vibe-coding workflow — deploy tiers, Pi preview, prod backups

Date: 2026-12-30
Status: approved by the owner in conversation, 2026-12-30; builder-check round
and plan-review refinements incorporated 2026-12-30 (see "Builder check round"
and "Plan-review refinements" at the end)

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
`AGENTS.md`, `RUNBOOK.md`, `package.json` scripts, `scripts/`, a new backup
Worker, CI, and Tailscale config on the host Pi — not for app behavior itself.

## Goals

- Prod data (D1 + R2 media) is backed up automatically on a schedule, with a
  documented restore procedure that can honestly promise full recovery.
- Nothing genuinely new reaches the owner's friends without the owner seeing
  it first on his phone.
- Small, incremental changes deploy immediately without waiting for the owner.
- Any agent, in any session, follows the same flow by reading `AGENTS.md`.
- Domain-model-magnitude changes are designed *with* the owner before code
  is written.
- Backup machinery runs on Cloudflare, not on the host Pi: no production
  credentials on the Pi, and agents can trigger on-demand backups themselves.

## Non-goals

- No preview environment on Cloudflare (no second app Worker/D1/R2 stack for
  previews; the backup Worker is not a preview environment).
- No change to the app's runtime architecture, auth model, or domain rules.
- No requirement that the owner review every commit — only genuinely new
  flows and UI.
- No automatic merge/deploy of preview branches; the owner's explicit
  approval is always the gate.
- No `gh` CLI on the Pi and no draft-PR flow (owner decision: plain branches).

## Anti-goals

- An agent pushing a new user-facing flow to prod without the owner having
  seen it.
- An agent running any operation against the production D1 database or R2
  media bucket other than the backup Worker's export/copy and the CI-tracked
  migration path.
- Production account credentials (Cloudflare API tokens) stored on the Pi.
- Process overhead that makes small fixes slower than just doing them.

## Permanent invariant: data safety (applies to every change, always)

Data safety is not a tier and never gates anything — it is always true:

- Scheduled backups run on Cloudflare whether or not any change is in flight
  (backup Worker cron, see "Backups"), plus on-demand backups via the
  Worker's trigger endpoint before data-path changes, plus pre-migration
  snapshots in the deploy CI.
- Agents never run migrations, writes, or deletions against production D1/R2.
  Prod is only ever changed by CI deploy of `main` (schema migrations run via
  the existing tracked `pnpm d1:migrate:remote` path in CI, preceded by a
  pre-migration snapshot).
- Existing guarded-write and auth-gate invariants in `docs/SECURITY.md` and
  `docs/ARCHITECTURE.md` continue to apply unchanged.
- D1 additionally keeps Cloudflare-native point-in-time backups
  (`cf d1 time-travel restore`) at zero setup — documented in RUNBOOK as the
  first-line restore, with the Worker's R2 copies as the independent copy.

## The three categories

Every task an agent picks up falls into exactly one category. The category
determines what the agent does with the finished work.

| Category | What belongs here | What the agent does |
|---|---|---|
| **Incremental** | Changes to things that already exist: minor styling, button renames, copy tweaks, bug fixes, refactors, docs, dependency bumps | Implement → `pnpm typecheck && pnpm test` → commit in coherent units → **push to `main` itself** → CI deploys → report what shipped. No waiting for the owner. **Exception — data-path changes (below) require a fresh backup first.** |
| **See-it-first** | Genuinely *new* things: a new page, a new flow (swipe mode, the quest flow), a new interaction pattern | Implement on a dated branch → checks green (locally, and in CI on the branch push) → push the branch to origin → start a preview instance on the host Pi (below) → send the owner the URL + what to check → **wait, do not merge** |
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
engine may be pushed to `main` only after a fresh on-demand backup has just
completed successfully.** The agent triggers it itself against the backup
Worker (see "Backups" — a `curl` with the trigger secret; the Pi holds no
account credentials, only a trigger-only secret whose worst-case abuse is
"causes an extra backup"). No owner involvement needed.

### Talk-first trigger

"Talk-first" is about *domain model or core mechanics*, not about how big a
diff looks. Trigger examples: changing vote math or heat decay, the
backlog → chosen → playing → finished lifecycle, session/invite semantics,
what media may be stored or served. A large CSS refactor is not talk-first.
When an agent recognizes a talk-first task, its job is to start a design
conversation (brainstorming), not to implement and show.

## See-it-first branch mechanics (no PRs — owner decision)

- The agent works on a dated branch (`YYYY-MM-DD-<topic>`), runs the standard
  check locally, then **pushes the branch to origin**. No PR is opened
  (`gh` is not installed on the Pi; the owner chose plain branches over the
  draft-PR flow).
- The CI `check` job runs on **every push to any branch** (widened from
  main-only), so preview branches get CI verification without PRs. The
  `deploy` job still runs only on pushes to `main`.
- The owner reviews on his phone via the preview instance (below) and says
  "looks good" in chat — chat is the approval record.
- Only then does the agent merge the branch to `main` locally and push —
  CI deploys. "Change X" feedback: agent iterates on the same branch, pushes
  again (CI re-runs), restarts the preview, asks again.
- Overnight/async work is never stranded solely on the Pi's SD card: the
  branch exists on origin.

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
  the branch to `main`, pushes, watches CI, confirms the deploy.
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

## Backups (runs on Cloudflare — owner decision)

All backup machinery runs on Cloudflare. No backup script runs on the Pi and
no production credentials live on the Pi.

- **Backup Worker** (`mondayquest-backup`, a second, small Worker in this
  repo, e.g. `workers/backup/` with its own wrangler config):
  - **Weekly cron** (Sunday 03:00 UTC) runs a full backup.
  - **Secret-protected `POST /trigger?kind=on-demand` endpoint** runs a full
    backup on demand. Agents trigger it with
    `curl -X POST -H "Authorization: Bearer $BACKUP_TRIGGER_SECRET" https://mondayquest-backup.<subdomain>.workers.dev/trigger?kind=on-demand`.
    The Pi's `.env` holds only `BACKUP_TRIGGER_SECRET` — a trigger-only
    secret, not an account credential.
  - **What a full backup does:** (1) D1 export via Cloudflare's REST export
    endpoint (`POST /accounts/{account_id}/d1/database/{database_id}/export`,
    authenticated with a D1-read-scoped API token stored as a Worker secret;
    poll the job, download the SQL dump) → put to the `mondayquest-backups`
    R2 bucket at `<kind>/<timestamp>/d1.sql`; (2) copy **actual media bytes**
    from the `mondayquest-media` bucket to `mondayquest-backups` at
    `<kind>/<timestamp>/media/<key>` via R2 bindings, plus a
    `media-manifest.json` (keys + sizes + content types). A manifest alone is
    NOT sufficient — media rows store only a random filename, not the source
    URL, so bytes cannot be re-derived. (3) Count check: copied objects must
    equal listed objects; mismatch fails the backup loudly. (4) Retention:
    keep the newest 8 timestamped prefixes per kind, delete older.
  - Caveat: D1 exports block other queries on the database while running —
    acceptable at this app's scale; the weekly cron runs at low-traffic
    hours. Cloudflare publishes an official Workflows "backup D1 to R2"
    example if the simple Worker proves too flaky.
- **Pre-migration snapshot (stays in the deploy CI):** on every push to
  `main`, the deploy job takes a D1-only snapshot **before**
  `pnpm d1:migrate:remote` applies migrations — via `wrangler d1 export
  --remote` + `cf r2 objects put` directly in the workflow (the CLIs are
  already installed there; D1-only, so no media copy). The step fails the
  deploy on error: deploying without a snapshot violates the data-safety
  invariant. Rationale for not routing this through the Worker: it must be
  ordered and fail-fast inside the deploy pipeline, and the CLIs are already
  present in CI.
- **Restore** (documented in `docs/RUNBOOK.md`): (a) D1 first line —
  Cloudflare-native point-in-time recovery (`cf d1 time-travel restore`);
  (b) independent copy — a dump from `mondayquest-backups`, restorable via
  `wrangler d1 execute <database> --remote --file=<dump>` into a fresh
  database and re-pointing the binding; (c) media — re-upload from
  `mondayquest-backups` per `media-manifest.json`. The procedure must state
  honestly what each restores and what it cannot.

## Documentation changes (the agent-facing contract)

- **`AGENTS.md`**: new "Workflow" section — the three categories, the
  classification rule of thumb, the unsure-default, the data-path
  backup-first exception (with the exact trigger curl), push authority
  (incremental: agent pushes to `main` itself; see-it-first: push dated
  branch, merge only on owner approval in chat; this supersedes the old
  plan-era rule of "never push, owner pushes in the morning"), the preview
  procedure (`pnpm preview:start` / `pnpm preview:stop`), and the
  data-safety invariant (never touch prod D1/R2 except via the backup
  Worker and the CI migration path; no account credentials on the Pi).
- **`docs/RUNBOOK.md`**: ops details — tailscale serve/funnel configuration
  for the preview, the retired Docker deployment note, the backup Worker
  (cron, trigger endpoint, secrets, retention), pre-migration snapshots, and
  the restore procedure.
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
4. **Manual backup script run by the owner** — rejected in favor of
   scheduled backups; the owner should never have to remember backups.
5. **Manifest-only media backup** — rejected after the builder check showed
   media bytes cannot be re-derived from a dump + manifest (rows store only
   random filenames); the owner chose copying actual bytes.
6. **Draft-PR flow for see-it-first branches** — rejected by the owner in
   favor of plain pushed branches (no `gh` on the Pi); CI `check` widened to
   all branch pushes to keep CI verification.
7. **Backup script on the Pi + GitHub Actions cron** — rejected by the
   owner: no production credentials on the Pi, and backups should run on
   Cloudflare. Replaced by the backup Worker (cron + trigger endpoint);
   pre-migration snapshots stay in the deploy CI via CLI.

## What's left to the builder

- Exact implementation of `pnpm preview:start` / `pnpm preview:stop`
  (script shape; throwaway `DATA_DIR` location; dev server start/stop; how
  `tailscale serve` is configured and unset — may need sudo on the host;
  passwordless sudo exists on the host per the builder check).
- Whether the preview runs `pnpm dev` or the built server — builder's call,
  weighing startup time vs. prod fidelity.
- Backup Worker implementation details: REST export polling loop, R2 binding
  copy loop, retention deletion, trigger auth, wrangler config shape, how CI
  deploys it and uploads its secrets (`wrangler secret put` non-interactive
  via stdin, or equivalent), the workers.dev URL/subdomain.
- CI details: widening `check` to all branch pushes; the pre-migration
  snapshot step's exact commands; backup Worker deploy step ordering.
- Retention count (8 per kind, pinned as builder's call, owner-vetoable).
- Executing the host ops note (owner runs the commands; agent verifies
  afterwards: port 3000 free, `tailscale serve status` shows no `:8443`
  funnel, container renamed and stopped).

## Builder check round (2026-12-30)

A fresh subagent reviewed the original document against the repo and the
live host. Its questions and their resolutions:

1. **Live Docker deployment on the host, publicly exposed via Funnel, port
   3000 occupied** → owner: retire it. See "Host ops note". (Urgent; also
   flagged the separate Home Assistant Funnel exposure on `:443`.)
2. **Manifest-only media backup cannot restore bytes** → owner: copy actual
   bytes. Backups section updated.
3. **Weekly cadence vs. one-way migrations on every push to `main`** →
   settled by the builder: pre-migration D1 snapshot in the deploy CI before
   `d1:migrate:remote`; owner can veto.
4. **Local-only branches strand overnight work; no CI checks** → owner:
   push branches to origin; CI `check` widened to all pushes (no PRs — see
   plan-review refinements).
5. **Data-path bug fixes would push straight to prod under the
   new-vs-existing test** → owner: backup-first rule. See "Data-path
   exception".

Calls made by the builder (author) that the owner should check: the
pre-migration snapshot placement (item 3), pre-migration via CI CLI rather
than the Worker trigger (rationale in "Backups"), retention count 8, CI
`check` widened to all branch pushes, and preview port/mapping reuse
(:3000/:8443) now that the container is being retired.

## Plan-review refinements (2026-12-30, owner decisions during plan review)

1. **Branches instead of PRs**: no `gh` on the Pi, no draft-PR flow. See-it-
   first branches are pushed to origin; CI `check` runs on all branch
   pushes; the owner approves in chat; the agent merges to `main`.
2. **No backup script on the Pi**: no production credentials on the host.
3. **Backups run on Cloudflare**: a dedicated backup Worker (weekly cron +
   secret-protected trigger endpoint) replaces the planned Pi script +
   GitHub Actions cron. On-demand backups (backup-first rule) are triggered
   by agents via `curl` with a trigger-only secret. Pre-migration snapshots
   remain a deploy-CI step using the CLIs already present there.
