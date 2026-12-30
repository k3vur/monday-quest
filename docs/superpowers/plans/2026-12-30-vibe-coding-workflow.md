# Vibe-Coding Workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give agents a documented deploy flow (incremental / see-it-first / talk-first) backed by a Pi-hosted preview instance, and put production backups (D1 + media bytes) on a dedicated Cloudflare backup Worker with a pre-migration snapshot in the deploy CI.

**Architecture:** Three parts. (A) Host tooling on the Pi: verify the owner-executed Docker retirement, then `scripts/preview.mjs` bringing up a throwaway sqlite instance behind tailnet-only `tailscale serve`. (B) Backups on Cloudflare: a small second Worker (`mondayquest-backup`, in `workers/backup/`) with a weekly cron and a secret-protected trigger endpoint — D1 export via the REST export API, media copied R2→R2 via bindings into `mondayquest-backups` — plus a pre-migration D1 snapshot step in the deploy CI using the CLIs already present there. (C) Agent-facing docs: Workflow section in `AGENTS.md`, ops sections in `docs/RUNBOOK.md`.

**Tech Stack:** Node 26 + pnpm 12.31.0 on the host Pi; plain `.mjs` scripts spawning CLIs (match `scripts/d1-migrate.mjs`); a module Worker (TypeScript) with R2 bindings and cron triggers, deployed via `wrangler deploy` from CI; GitHub Actions; Tailscale serve on the host.

**Spec:** `docs/superpowers/specs/2026-12-30-vibe-coding-workflow-design.md` (read it first; this plan argues from it — the spec's "Plan-review refinements" section is authoritative where they differ from older text)

## Global Constraints

- Standard check `pnpm typecheck && pnpm test` green before every commit; each commit is one coherent unit; never commit secrets (`.env` stays untracked, review `git diff --staged`). Resource ids (D1 database id) are not credentials and may be committed, as in the existing `wrangler.jsonc`.
- Scripts in `scripts/` are plain `.mjs` run with `node`, spawning `cf`/`wrangler` via `spawnSync` with `stdio: "inherit"`, reading resource ids/names from `wrangler.jsonc` — match `scripts/d1-migrate.mjs` exactly. Host-ops scripts have **no unit tests** (no existing `scripts/*.mjs` has any); verification is empirical: exact command + expected output. Say so in the script header comment.
- No production account credentials on the Pi. The Pi holds only `BACKUP_TRIGGER_SECRET` (trigger-only) in its gitignored `.env`. Agents never run writes, deletes, or migrations against production D1/R2 outside the backup Worker and the CI-tracked migration path.
- The preview instance uses the sqlite driver with a throwaway `DATA_DIR` and never touches prod or the developer's real `data/app.db`.
- Only one preview instance at a time; a second start fails loudly with a clear message.
- `tailscale serve` for the preview must be **tailnet-only** — never pass funnel flags; verify via `tailscale serve status --json` that `AllowFunnel` has no `:8443` entry.
- Node on the host is via nvm: prepend `$HOME/.local/share/nvm/v26.15.1/bin` to PATH for all pnpm/node commands (non-fish shells have no node otherwise).
- See-it-first uses plain pushed branches, **no PRs** (no `gh` on the Pi). The owner approves in chat; the agent merges to `main` only after that.

## Owner Prerequisites (decisions/ops pending)

- **OP-3 (blocks Task 1):** owner executes the Docker retirement commands (handed over in chat on 2026-12-30): archive both volumes to `/home/kevin/backups/`, `sudo tailscale funnel 8443 off`, `docker update --restart=no` + `docker stop` + `docker rename` to `games-backlog-retired-2026-12-30`.
- **OP-4 (blocks Task 4's deploy/trigger verification; Task 3 code writing is unblocked):** owner creates two GitHub Actions secrets — `BACKUP_CF_API_TOKEN` (a Cloudflare API token scoped to Account → D1 → Read, for the REST export call; see the token-permission gotcha in `docs/CF-DEPLOY.md`) and `BACKUP_TRIGGER_SECRET` (random, e.g. `openssl rand -hex 32`) — and adds `BACKUP_TRIGGER_SECRET=<same value>` to the Pi's gitignored `.env` so agents can curl the trigger endpoint.

**Execution order note:** Task 3 is unblocked and comes first. Task 4 waits for OP-4. Task 5 is unblocked. Tasks 1–2 wait for OP-3. Tasks 6–7 come last (they document the commands produced by all other tasks).

## Review Focus

Failure modes this plan must pin down (most likely to bite first):

1. **Preview instance pointed at real data** (`DATA_DIR` leaking from `.env`) → `preview.mjs` always sets `DATA_DIR` to its own throwaway dir, overriding `.env`; pinned by Task 2 verification (real `data/app.db` mtime unchanged across a preview start/stop cycle).
2. **Funnel accidentally re-enabled on `:8443`** (public exposure of the preview) → start configures serve tailnet-only; pinned by Task 2 verification (`tailscale serve status --json` shows no `AllowFunnel` entry for `:8443`).
3. **Second `preview:start` clobbering a running instance** → state-file guard; pinned by Task 2 verification (second start exits non-zero with a clear message; first instance still healthy).
4. **Backup silently incomplete or written to the wrong place** → Worker count check (copied == listed) and bucket/prefix constants; pinned by Task 4 verification (trigger response summary cross-checked via `GET /status`).
5. **Deploy proceeding without a pre-migration snapshot** (one-way migrations on every push to `main`) → snapshot step ordered before `Apply D1 migrations` and fails the job on error; pinned by Task 5 verification (workflow YAML ordering + `set -euo pipefail`).
6. **Trigger endpoint abuse** (anyone on the internet starting backups or reading status) → both `/trigger` and `/status` require the bearer secret; pinned by Task 4 verification (unauthenticated curl returns 401).

---

## Part A — Host tooling: retirement verification + preview instance

### Task 1: Verify the owner-executed Docker retirement

**Files:** none (verification only; findings feed Task 7's RUNBOOK note)

- [ ] **Step 1: Confirm the container is retired.** Run: `docker ps -a --format '{{.Names}}\t{{.Status}}' | grep games-backlog`. Expected: `games-backlog-retired-2026-12-30` with status `Exited`, and no container publishing port 3000 (`docker ps --format '{{.Ports}}' | grep 3000` returns nothing).
- [ ] **Step 2: Confirm the public exposure is gone.** Run: `tailscale serve status --json`. Expected: no `Web` entry for `midgar2.tail68625b.ts.net:8443` (or an entry without `AllowFunnel` for `:8443` — record which, since it determines Task 2's starting point). The `:443 → 127.0.0.1:8123` (Home Assistant) mapping must be untouched.
- [ ] **Step 3: Confirm the archives exist.** Run: `ls -la /home/kevin/backups/`. Expected: `games-backlog-prod-data-v2-2026-12-30.tar.gz` and `games-backlog-prod-data-2026-12-30.tar.gz`, non-zero size.
- [ ] **Step 4: Record findings** (exact `tailscale serve status --json` output for `:8443`, archive file sizes) for Tasks 2 and 7. If any check fails, stop and report to the owner — do not proceed to Task 2.

### Task 2: Preview instance script (`pnpm preview:start` / `pnpm preview:stop` / `pnpm preview:status`)

**Files:**
- Create: `scripts/preview.mjs`
- Modify: `package.json` (add `preview:start`, `preview:stop`, `preview:status` scripts)

**Interfaces:**
- Consumes: post-retirement host state from Task 1; `src/server/db/seed.ts` (demo data + `demo-invite.txt` in `DATA_DIR`); `PUBLIC_URL` env (base URL written into invite files).
- Produces: `pnpm preview:start|stop|status` commands used by agents per the spec's see-it-first flow and documented in Tasks 6/7.

- [ ] **Step 1: Write `scripts/preview.mjs` with three subcommands** (`start`, `stop`, `status`), spawned-CLI style matching `scripts/d1-migrate.mjs` (header comment stating: host-ops script, no unit tests, empirical verification). Exact behavior:
  - Constants: `PREVIEW_DIR = <repo>/data/preview` (the throwaway `DATA_DIR`), `STATE_FILE = <repo>/data/preview-state.json` (outside `PREVIEW_DIR` so a wipe doesn't lose it), `PORT = 3000`, `PREVIEW_URL = "https://midgar2.tail68625b.ts.net:8443"`, log file `<repo>/data/preview-server.log`.
  - `start`: (1) if `STATE_FILE` exists and its recorded pid is alive → print `preview already running (pid <pid>); run pnpm preview:stop first` and exit 1. (2) `rm -rf PREVIEW_DIR`, recreate it. (3) Run the seed with an explicit environment that **overrides** `.env`: `DATA_DIR=<PREVIEW_DIR> PUBLIC_URL=<PREVIEW_URL> node --env-file-if-exists=.env src/server/db/seed.ts` (Node's `--env-file` does not override existing env vars, so the prefix wins). (4) Start the dev server detached: `DATA_DIR=<PREVIEW_DIR> PORT=3000 PUBLIC_URL=<PREVIEW_URL> pnpm dev`, stdio to the log file, record the pid (kill the whole process group on stop). (5) Configure tailscale serve tailnet-only (see Step 2). (6) Write `STATE_FILE` `{ pid, startedAt, previewDir }`. (7) Print: the URL, the path to `PREVIEW_DIR/demo-invite.txt` (the agent reads it and sends the link to the owner — never commit it), and a short "what to check" hint.
  - `stop`: read `STATE_FILE`; kill the recorded process group; remove the tailscale serve mapping for `:8443` (exact command from Step 2); `rm -rf PREVIEW_DIR`; delete `STATE_FILE`; print `preview stopped`.
  - `status`: print state file contents + `tailscale serve status` output.
- [ ] **Step 2: Configure tailscale serve with the verified new-CLI syntax (tailscale 1.106.6 on this host).** The preview needs the `:8443 → http://127.0.0.1:3000` mapping **tailnet-only**. Verified on this host 2026-12-30 (owner ran the funnel-off variant successfully): create with `sudo tailscale serve --bg --https=8443 3000` (`serve` = tailnet-only, `--https=8443` = listen port, `3000` = local target port); remove with `sudo tailscale serve --https=8443 off`. **Never use `tailscale serve reset` / `tailscale funnel reset`** (would wipe the Home Assistant `:443 → 8123` Funnel mapping, which is intentional and untouchable) and note `tailscale serve clear` requires `svc:` names and does not see this legacy config. Passwordless sudo exists on the host; if `sudo -n` fails, exit with a clear message telling the owner to run the command themselves. Verify after configuring: `tailscale serve status --json` shows a `Web` entry for `:8443` proxying to `127.0.0.1:3000` **and `AllowFunnel` contains no `:8443` key**, and the `:443 → 127.0.0.1:8123` mapping is untouched. Verify after removal that the `:8443` entry is gone and `:443` remains. Record both exact commands in the script as constants.
- [ ] **Step 3: Add package.json scripts:** `"preview:start": "node scripts/preview.mjs start"`, `"preview:stop": "node scripts/preview.mjs stop"`, `"preview:status": "node scripts/preview.mjs status"`.
- [ ] **Step 4: Empirical verification (all must pass):**
  1. Record `stat -c %Y data/app.db` (real dev database mtime). Run `pnpm preview:start`. Expected: seed output, server log grows, URL printed.
  2. `tailscale serve status --json` → `:8443` mapping present, no `AllowFunnel` for `:8443` (Review Focus #2).
  3. `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/` → `200` (local check; the full check is the owner opening the URL on his phone and joining with the demo invite — ask the owner to do that and confirm seeded games are visible).
  4. Run `pnpm preview:start` again → exits 1 with `preview already running` (Review Focus #3); first instance still responds on 3000.
  5. `stat -c %Y data/app.db` unchanged (Review Focus #1); `data/preview/app.db` exists.
  6. Run `pnpm preview:stop` → port 3000 free (`curl` fails), `:8443` mapping gone from `tailscale serve status --json`, `data/preview/` and `data/preview-state.json` removed.
- [ ] **Step 5: Run the standard check** (`pnpm typecheck && pnpm test`) — expected: green.
- [ ] **Step 6: Commit.**

```bash
git add scripts/preview.mjs package.json
git commit -m "Add preview instance scripts (preview:start/stop/status) for see-it-first review"
```

---

## Part B — Backups on Cloudflare: backup Worker + pre-migration snapshot

### Task 3: Backup Worker (`mondayquest-backup`)

**Files:**
- Create: `workers/backup/wrangler.jsonc`
- Create: `workers/backup/index.ts`

**Interfaces:**
- Consumes: env bindings/vars/secrets defined in its wrangler config (below); Cloudflare REST export API `POST /accounts/{account_id}/d1/database/{database_id}/export` (verify exact request/response shape against the Cloudflare API docs at implementation time — it returns an export job that is polled until a download URL is available).
- Produces: `POST /trigger?kind=weekly|on-demand` and `GET /status` endpoints (both bearer-authenticated) used by agents (backup-first rule, Task 6) and the weekly cron; backups land in the `mondayquest-backups` R2 bucket under `<kind>/<YYYY-MM-DD>T<HHMMSS>Z/` with keys `d1.sql`, `media/<original-key>`, `media-manifest.json`.

- [ ] **Step 1: Write `workers/backup/wrangler.jsonc`:** name `mondayquest-backup`, `main = "index.ts"`, a `compatibility_date`, `crons = ["0 3 * * 0"]` (Sunday 03:00 UTC), R2 bindings `MEDIA` → bucket `mondayquest-media` and `BACKUPS` → bucket `mondayquest-backups`, vars `CLOUDFLARE_ACCOUNT_ID` and `D1_DATABASE_ID` (copy the id from the root `wrangler.jsonc` — a resource id, not a credential), and a comment documenting the two secrets (`CF_API_TOKEN`, `TRIGGER_SECRET`) that CI uploads at deploy time (Task 4). Check whether the repo `tsconfig.json` covers `workers/**`; if not, add the include so `pnpm typecheck` covers the Worker.
- [ ] **Step 2: Write `workers/backup/index.ts`** (module Worker, TypeScript). Exact behavior:
  - Auth: every request to `/trigger` and `/status` requires `Authorization: Bearer <env.TRIGGER_SECRET>`; otherwise 401. `/trigger` accepts POST only; `kind` query param must be `weekly` or `on-demand` (default `on-demand`), otherwise 400.
  - Backup routine (shared by the scheduled handler with `kind = "weekly"` and `/trigger`): (1) D1 export — POST the REST export endpoint with `Authorization: Bearer <env.CF_API_TOKEN>`, poll the job until a download URL is available, fetch the SQL dump; (2) put the dump to `env.BACKUPS` at `<kind>/<ts>/d1.sql`; (3) media copy — `env.MEDIA.list()` (paginate with the cursor), for each object `env.MEDIA.get(key)` → `env.BACKUPS.put(<kind>/<ts>/media/<key>, body, { httpMetadata })`; write `media-manifest.json` (`[{key, size, contentType}]`) to `<kind>/<ts>/media-manifest.json`; (4) **count check** — copied objects must equal listed objects, else throw (Review Focus #4); (5) retention — list top-level prefixes in `env.BACKUPS` (all kinds, including `pre-migration/` written by CI), keep the newest 8 timestamped prefixes per kind, delete the rest; (6) return a JSON summary `{ kind, prefix, d1Bytes, mediaObjects, mediaBytes }`.
  - `GET /status` (auth as above): list recent prefixes per kind from `env.BACKUPS` (newest first, limit ~10 per kind) and return them as JSON — this is how agents verify backups landed without holding account credentials.
  - Caveat to note in a comment: D1 exports block other queries on the database while running; acceptable at this app's scale, cron runs at low-traffic hours.
- [ ] **Step 3: Run the standard check** (`pnpm typecheck && pnpm test`) — expected: green, with the Worker covered by typecheck per Step 1.
- [ ] **Step 4: Commit.**

```bash
git add workers/backup/wrangler.jsonc workers/backup/index.ts tsconfig.json
git commit -m "Add mondayquest-backup Worker: weekly cron + trigger endpoint, D1 export and media copy to backups bucket"
```

### Task 4: Deploy the backup Worker from CI + first trigger verification

**Files:**
- Modify: `.github/workflows/ci.yml` (deploy job)

**Interfaces:**
- Consumes: `workers/backup/` from Task 3; GitHub Actions secrets `BACKUP_CF_API_TOKEN` and `BACKUP_TRIGGER_SECRET` (OP-4); existing `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID`.
- Produces: a live `mondayquest-backup` Worker whose `/trigger` and `/status` endpoints agents call with `BACKUP_TRIGGER_SECRET` from the Pi's `.env`.

- [ ] **Step 1: Edit `.github/workflows/ci.yml` deploy job** — after the main Worker deploy, add steps: (a) ensure the `mondayquest-backups` bucket exists (mirror the existing media-bucket ensure: `cf r2 buckets list` + `cf r2 buckets create --name mondayquest-backups`); (b) upload the Worker secrets non-interactively: `printf '%s' "$BACKUP_CF_API_TOKEN" | pnpm exec wrangler secret put CF_API_TOKEN -c workers/backup/wrangler.jsonc` and the same for `TRIGGER_SECRET` with `$BACKUP_TRIGGER_SECRET` (both from GitHub Actions secrets; add a presence check like the existing SESSION_SECRET check); (c) deploy: `pnpm exec wrangler deploy -c workers/backup/wrangler.jsonc`.
- [ ] **Step 2: Commit and let CI run** (owner pushes, or agent per the flow once Task 6 exists — at this point the owner pushes). Expected: green deploy job including the backup Worker deploy.
- [ ] **Step 3: First trigger verification (owner-supervised).** From the Pi: `curl -s -X POST -H "Authorization: Bearer $BACKUP_TRIGGER_SECRET" "https://mondayquest-backup.<subdomain>.workers.dev/trigger?kind=on-demand"` (subdomain from the deploy output; `BACKUP_TRIGGER_SECRET` loaded from the Pi's `.env`). Expected: JSON summary with `mediaObjects` > 0. Then `curl -s -H "Authorization: Bearer $BACKUP_TRIGGER_SECRET" "https://mondayquest-backup.<subdomain>.workers.dev/status"` → the new `on-demand/<ts>/` prefix listed (Review Focus #4). Then unauthenticated: `curl -s -o /dev/null -w '%{http_code}' -X POST "https://mondayquest-backup.<subdomain>.workers.dev/trigger"` → `401` (Review Focus #6). The owner can additionally confirm in the Cloudflare dashboard that `mondayquest-backups` contains the dump and media objects.
- [ ] **Step 4: Commit** any fixes discovered during verification.

### Task 5: Pre-migration snapshot + CI check on all branches (`.github/workflows/ci.yml`)

**Files:**
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: the `mondayquest-backups` bucket (ensured in Task 4; this task also ensures it independently so the step is self-contained); CLIs already in the deploy job.
- Produces: a D1-only snapshot at `pre-migration/<ts>/d1.sql` in `mondayquest-backups` before every migration apply; CI `check` on every branch push (supports the branches-not-PRs flow).

- [ ] **Step 1: Widen the `check` job to all pushes.** Change the workflow trigger from `on: push: branches: [main]` to `on: push` (all branches) — keep `pull_request` as-is. The `deploy` job's `if: github.event_name == 'push' && github.ref == 'refs/heads/main'` stays unchanged, so only `main` deploys. (Builder's call, owner-vetoable per spec.)
- [ ] **Step 2: Add the pre-migration snapshot step** in the deploy job, **immediately before** `Apply D1 migrations`, with the backups-bucket ensure self-contained:
  ```yaml
  - name: Snapshot D1 before migrations
    run: |
      set -euo pipefail
      pnpm exec cf r2 buckets list | jq -e 'any(.. | objects; .name? == "mondayquest-backups")' >/dev/null \
        || pnpm exec cf r2 buckets create --name mondayquest-backups
      ts=$(date -u +%Y-%m-%dT%H%M%SZ)
      pnpm exec wrangler d1 export mondayquest --remote --output "$RUNNER_TEMP/pre-migration-$ts.sql"
      pnpm exec cf r2 objects put "pre-migration/$ts/d1.sql" --bucket-name mondayquest-backups --file "$RUNNER_TEMP/pre-migration-$ts.sql"
  ```
  `set -euo pipefail` makes a snapshot failure **fail the deploy** (Review Focus #5). `wrangler d1 export` reads the database name from the root `wrangler.jsonc` (cwd = repo root) and authenticates via the job's existing `CLOUDFLARE_API_TOKEN`. Retention of `pre-migration/` prefixes is handled by the backup Worker's retention pass (Task 3), which covers all kinds.
- [ ] **Step 3: Verify ordering and failure semantics.** Read the final YAML: snapshot step immediately before `Apply D1 migrations`, both in the deploy job; `check` now triggers on any branch push while `deploy` still requires `refs/heads/main`. (A deliberate failing CI run is not safe to stage on prod — verification is YAML review plus observing the next real deploy's log.)
- [ ] **Step 4: Commit.**

```bash
git add .github/workflows/ci.yml
git commit -m "Run CI check on all branches; snapshot D1 to backups bucket before migrations"
```

---

## Part C — Agent-facing docs

### Task 6: `AGENTS.md` Workflow section

**Files:**
- Modify: `AGENTS.md` (insert a new `## Workflow` section after `## Working rules`)

**Interfaces:**
- Consumes: command names from Tasks 2–5 (`pnpm preview:start/stop/status`; the backup Worker trigger/status curls); the spec's category definitions.
- Produces: the agent-facing contract for every future session.

- [ ] **Step 1: Write the section** covering, in this order: (1) the three categories table (Incremental / See-it-first / Talk-first) with the spec's exact examples; (2) the classification rule of thumb ("existing → deploy, new → preview") and the unsure-default (see-it-first); (3) the **data-path backup-first exception**: any change touching `schema.ts`/migrations, `src/server/auth/**`, media deletion/pipeline, or the voting engine may be pushed to `main` only after a fresh on-demand backup completed successfully — the agent triggers it itself: `curl -X POST -H "Authorization: Bearer $BACKUP_TRIGGER_SECRET" "https://mondayquest-backup.<subdomain>.workers.dev/trigger?kind=on-demand"` (secret from the Pi's `.env`; verify via `GET /status`); (4) push authority: incremental → agent pushes to `main` itself; see-it-first → push the dated branch to origin (CI `check` runs on it), start the preview, wait for the owner's "looks good" **in chat** (chat is the approval record; no PRs), then merge to `main` and push; this supersedes the old plan-era "never push" rules; (5) the preview procedure: `pnpm preview:start`, send the owner `https://midgar2.tail68625b.ts.net:8443` + the demo invite from `data/preview/demo-invite.txt` + what to check, wait; on approval `pnpm preview:stop`, merge, push, watch CI; (6) the data-safety invariant: never run writes/deletes/migrations against prod D1/R2 outside the backup Worker and the CI migration path; **no Cloudflare account credentials on the Pi** — only `BACKUP_TRIGGER_SECRET`; (7) talk-first: stop and start a design conversation (brainstorming skill) before implementing domain-model changes.
- [ ] **Step 2: Verify** the section names only commands/endpoints that exist (grep package.json; curl `/status` with the secret) and matches the spec's category definitions where the spec fixes wording.
- [ ] **Step 3: Commit.**

```bash
git add AGENTS.md
git commit -m "Document the vibe-coding workflow: deploy categories, preview flow, backup-first rule"
```

### Task 7: `docs/RUNBOOK.md` ops sections

**Files:**
- Modify: `docs/RUNBOOK.md` (append new sections after section 8)

- [ ] **Step 1: Add "## 9. Preview instances (host Pi)"**: when previews are used (see-it-first flow, pointer to AGENTS.md); `pnpm preview:start/stop/status`; the URL and tailnet-only requirement (Funnel must stay off on `:8443`; how to check with `tailscale serve status --json`); the throwaway `DATA_DIR` (`data/preview/`, wiped on start and stop); demo invite location; the retired Docker deployment note (container `games-backlog-retired-2026-12-30`, volumes archived to `/home/kevin/backups/` on 2026-12-30, kept not deleted) using Task 1's recorded findings.
- [ ] **Step 2: Add "## 10. Backups and restore"**: the backup Worker (`mondayquest-backup`) — weekly cron Sundays 03:00 UTC, `POST /trigger?kind=on-demand` and `GET /status` with the bearer secret, what a full backup contains (D1 SQL dump + actual media bytes + manifest under `<kind>/<timestamp>/` in bucket `mondayquest-backups`), retention (newest 8 prefixes per kind, all kinds incl. `pre-migration/`), the D1-export-blocks-queries caveat; pre-migration snapshots on every deploy (CI step, D1-only); **restore procedure**: (a) D1 first line — Cloudflare-native point-in-time recovery (`cf d1 time-travel restore <database-id>`; check exact flags via `--help` at writing time; bookmark via `cf d1 time-travel get-bookmark`); (b) independent copy — a dump from `mondayquest-backups` via `wrangler d1 execute <database> --remote --file=<dump>` into a fresh database and re-pointing the binding; (c) media — re-upload from `mondayquest-backups` per `media-manifest.json`. State honestly what each restores and what it cannot. Also document where the secrets live (GitHub Actions secrets `BACKUP_CF_API_TOKEN`/`BACKUP_TRIGGER_SECRET`; Pi `.env` holds only `BACKUP_TRIGGER_SECRET`).
- [ ] **Step 3: Verify** every command and endpoint in the new sections exists (run `--help` on each `cf`/`wrangler` subcommand named; curl `/status`) and matches Tasks 2–5 behavior.
- [ ] **Step 4: Commit.**

```bash
git add docs/RUNBOOK.md
git commit -m "Document preview instances and backup/restore procedures in RUNBOOK"
```

---

## Self-Review (done before handoff)

- **Spec coverage:** three categories + rule of thumb + unsure-default → Task 6; data-path backup-first → Tasks 3/4 + 6; talk-first → Task 6; preview mechanics incl. single-instance guard, tailnet-only, dummy data → Task 2; branches-not-PRs + CI check on all pushes → Tasks 5 + 6; backup Worker (cron + trigger + status, D1 REST export, media bytes, count check, retention) → Tasks 3–4; pre-migration snapshot → Task 5; restore procedure incl. time-travel first line → Task 7; host ops retirement → Task 1 (+OP-3); no credentials on Pi → Global Constraints + Tasks 4/6/7; RUNBOOK/AGENTS.md documentation → Tasks 6–7. No spec section lacks a task.
- **Open items deliberately left to implementers:** exact `tailscale serve` invocation (Task 2 Step 2, empirical), REST export API exact shape/polling (Task 3 Step 2, verified against Cloudflare docs at implementation time), backup Worker subdomain (from deploy output), wrangler secret-upload mechanics (Task 4), retention count 8 (pinned, owner-vetoable).
- **Consistency check:** bucket `mondayquest-backups` and key layout `<kind>/<ts>/` consistent across Tasks 3–5 and 7; trigger/status auth identical in Tasks 3, 4, 6, 7; `BACKUP_TRIGGER_SECRET` naming consistent everywhere; no task references the removed backup script or draft-PR flow.
