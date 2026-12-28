# Security guide

Read this before changing authentication, invites, media/import code, server
functions, HTTP handling, or deployment. It records the security invariants and
the limits that must not be accidentally described as stronger than they are.
`ARCHITECTURE.md` remains the domain spec; `DEPLOY.md` contains the operator
procedure; `RUNBOOK.md` contains the API and configuration reference.

## 1. Threat model

**Priority order:** the single most important invariant is that **every URL and
server function outside the explicit auth/join endpoints requires a valid
session**. The app is invite-only and members are assumed benevolent, so
member-to-member abuse is not a threat to design against. Defenses against
external non-member attackers (CSRF, proxy trust, public-endpoint rate limits,
secrets hygiene) remain high priority alongside the auth gate; controls whose
only adversary is an authenticated member are defense-in-depth and explicitly
lower priority.

- The join page may be Internet-reachable through Tailscale Funnel, or deployed
  on Cloudflare Workers where it is public by design. Anonymous clients can
  probe it and submit malformed requests.
- Group members are authenticated and assumed benevolent. The member-input
  controls below (membership must not grant arbitrary file access, outbound
  requests, admin actions, or unlimited resource consumption) are
  defense-in-depth, not the primary security boundary.
- Two intended deployment paths share the security posture: **one non-root
  Node process** with one SQLite database and local media on one Docker
  volume, or **Cloudflare Workers** with D1 and R2 bindings. The Workers path
  runs many isolates: per-isolate in-memory coordination is not distributed
  across them, which is why the public rate limits gain a durable backing
  there (§2, §3).
- RAWG and YouTube are the only external content integrations. The RAWG key and
  all import fetching stay on the server.

## 2. Invariants and controls

Tier legend, per the priority order in §1:

- **Tier 1 — nonnegotiable (break-in prevention).** Authentication, sessions,
  invites, secrets, the public join surface, and defenses against external
  (non-member) attackers such as CSRF. These must never regress.
- **Tier 2 — defense-in-depth (member-facing).** Controls whose only adversary
  is an authenticated member. With benevolent members these are lower priority
  and may be relaxed deliberately when they conflict with higher-priority work.
- **Feature/integrity decisions.** Rules that exist for product or correctness
  reasons, not security. They are specified in `ARCHITECTURE.md` and referenced
  here only where they touch security-adjacent code.

### Authentication, sessions, and invites (Tier 1)

- Every data server function uses `withSession` or `withAdmin`; only the explicit
  join/invite-lookup functions are public. Public lookups return generic invite
  errors and have rate limits.
- Sessions are 30-day HS256 JWTs in `gb_session`: `httpOnly`, `sameSite=lax`,
  path `/`, and `Secure` by default. `COOKIE_SECURE=false` is only a trusted LAN
  HTTP testing escape hatch.
- JWTs carry `sv`; resolution loads the current user and requires `sv` to equal
  `users.session_version`. Logout and successful reserved re-invites increment
  that version and revoke older cookies.
- Plain invites are single-use and expire after 7 days. Duplicate names are
  rejected case-insensitively. Reserved re-invites recover the existing account;
  they must not create a duplicate user. Consumption is a guarded single
  `UPDATE ... WHERE used_by IS NULL AND expires_at > now` (+ a setup-row
  guard), so concurrent joiners serialize on the row; a losing insert restores
  the consumed link so a rejected join never burns it. A crash between the
  claim and the user INSERT leaves the link used with no user — the safe
  direction (no account is created).
- Legacy JWTs without `sv` are rejected unless all three conditions hold: the
  explicit `LEGACY_SESSION_GRACE_UNTIL` ISO date-time with timezone is in the
  future, the user is still at version 0, and the token is otherwise valid. This
  is a short rollout mechanism, never a permanent compatibility path.
- Generated setup tokens are 48 characters, single-use, and valid for 24 hours.
  Env setup tokens require at least 32 random characters. Setup bootstrap runs
  at boot on the sqlite driver; on the d1 driver it runs lazily, once per
  isolate, from the public join/invite-lookup paths — there it may validate
  the env token and clean up stale rows only, never generating a token or
  writing files (`SETUP_INVITE_TOKEN` is the only d1 bootstrap path). A failed
  attempt clears the per-process guard so a later request can retry, and
  initialization errors fail the boot (sqlite) or the request (d1).
  `COOKIE_SECURE` is validated with the other auth configuration **before**
  setup initialization, so an invalid value cannot consume the first-admin
  invite. Once any user exists, setup-created rows cannot join; boot deletes
  stale unused setup rows, and the first successful join deletes the others
  atomically.
- If setting the session cookie fails after a successful join, the account is
  not rolled back. The server clears the cookie best-effort, logs no token, and
  **does not retry the consumed link**. Other members request a new admin
  re-invite. An admin join automatically creates a fresh single-use reserved
  recovery link for the same admin, returns it to that join client, and makes a
  best-effort protected-file copy; successful admin sign-in removes the file.
  Setup-file cleanup happens before cookie issuance, including failure.

Code: `src/server/auth/`, `src/server/db/schema.ts`, `src/lib/config.ts`.

### Invite files and secrets (Tier 1)

- Setup, admin-recovery, and demo links are written under `DATA_DIR`, never
  printed to server logs. Files are mode `0600`; write temporaries use
  `O_EXCL | O_NOFOLLOW`, are fsynced, and are atomically renamed in the same
  directory. Destination symlinks are replaced, not followed. All of this is
  sqlite-driver-only: the d1 path has no writable persistent disk and writes
  no invite files at all.
- Successful first join removes `setup-invite.txt`. Configuring an env setup
  token removes a stale generated file. Admin cookie-failure recovery uses the
  separate `admin-recovery-invite.txt`, which boot does not treat as stale setup
  state; successful admin sign-in removes it. Delete `demo-invite.txt` after
  local demo use.
- `SESSION_SECRET` requires at least 32 UTF-8 bytes; use `openssl rand -hex 32`.
  Keep `.env` and backups containing secrets at mode `0600` and out of Git,
  Docker build contexts, logs, screenshots, and bug reports.
- Invite files and backups with unclaimed links are bearer credentials. Restoring
  an older database can also restore older session-version state and make
  previously revoked, unexpired cookies valid again.

Code: `src/server/auth/inviteFile.ts`, `setup.ts`, `src/server/db/seed.ts`.

### Lifecycle and deletion atomicity (data integrity, not a security boundary)

These rules exist for correctness under concurrency, not break-in prevention;
they are specified in `ARCHITECTURE.md` §3/§6.2.

- Starting a game is a guarded single statement — `UPDATE games SET
  status='playing' ... WHERE status='chosen' AND NOT EXISTS (a playing game)`
  — backed by the `games_single_playing_idx` partial unique index
  (migration 0006); a concurrent second start is rejected rather than relying
  on UI state. Finishing commits the guarded game finish and the rating batch
  **then** calls the idempotent round close: a crash between them leaves a
  finished game with the round still open (recoverable by the next finish or
  forced close). This is a deliberate trade-off for the dual-driver port —
  there is no all-or-nothing transaction spanning finish + rating + close
  anymore (`ARCHITECTURE.md` §3.5 states it plainly).
- Game deletion includes dependent pitches. Storage objects are removed
  before the database rows, and the rows plus the media-byte counter
  decrement go in one atomic `runBatch`; a storage failure leaves the rows
  intact and the operation retryable. Per-game import caps are re-checked
  inside a guarded INSERT, so a concurrent import/delete cannot orphan a row
  (the old `runMediaExclusive` same-process queue is gone).
- Media serving also requires a matching screenshot row, so an orphaned
  object is not publicly reachable through the authenticated media route.

Code: `src/server/games/service.ts`, `src/server/media/service.ts`,
`src/server/voting/rounds.ts`, `src/routes/media/`.

### Media imports and serving

The import pipeline's shape — no manual uploads, no multipart screenshot RPCs,
no browser-supplied `screenshotUrls`, `rawgId`-only browser input, fixed RAWG
endpoints, the `media.rawg.io` image allowlist, redirect/timeout/byte limits,
original-bytes storage, image caps, best-effort failure — is a **feature
decision set specified in `ARCHITECTURE.md` §6.2 and §14, not a security
invariant**. Do not reintroduce client-selected URL fetching or manual
uploads; that rule lives in `ARCHITECTURE.md`. From a security perspective
only two things matter here:

- **Tier 1:** media stays outside public static files and
  `GET /media/$gameId/$file` requires a valid session — it is part of the auth
  gate. The matching-row check and traversal guards are feature/integrity
  decisions (`ARCHITECTURE.md` §6.2), lower priority under benevolent members.
- **Tier 1 (secrets hygiene):** import logs contain only game/RAWG ids, never
  URLs, API keys, sensitive paths, or the original error.

Code: `src/server/rawg/`, `src/server/media/`, `src/server/games/`,
`src/routes/media/`.

### HTTP and abuse controls

Tier 1 (external attackers and the public surface):

- Nitro applies a 1 MiB request-body cap on the node/sqlite deployment. On
  the Workers deployment the preset does not enforce Nitro's
  `maxRequestBodySize` (measured: a >1 MiB same-origin RPC body reaches the
  parser and fails on payload limits instead of 413). Cross-origin bodies are
  still rejected at 403 by the CSRF check before parsing, and every
  member-supplied field is length-capped by its Zod schema, so the residual
  exposure is an authenticated member sending a large body — Tier 2 by the
  §1 priority order. Route rules add CSP, HSTS, nosniff, frame denial, referrer
  policy, and permissions policy on both deployments.
- Framework CSRF checks reject cross-origin RPC requests. This defends against
  external attackers (a malicious site riding a member's cookie), not members,
  so it stays Tier 1.
- Public join/invite-lookup endpoints use bounded limits from
  `src/lib/config.ts`. On the sqlite driver these are per-process token
  buckets: at bucket-map capacity, new keys are rejected rather than evicting
  an existing key and resetting its budget. On the d1 driver they are durable
  fixed windows in the `rate_windows` table (migration 0004): one atomic
  upsert-count statement, keyed by `CF-Connecting-IP`, window = one full
  bucket refill, with stale rows pruned opportunistically.
- The d1 driver's client address comes from `CF-Connecting-IP` (Cloudflare
  always sets it on proxied requests); the sqlite driver keeps the
  loopback-only `TRUST_PROXY` handling.
- `TRUST_PROXY=false` ignores forwarded-IP headers. `TRUST_PROXY=true` trusts
  them only from loopback (sqlite driver). Any other nonempty value refuses
  the boot. Never enable proxy trust for direct untrusted clients or an
  unsanitizing proxy.

Tier 2 (member-facing, defense-in-depth — lower priority under benevolent
members):

- Invite creation, RAWG search, and game creation also use bounded token
  buckets; these limits exist against authenticated members and may be relaxed
  deliberately. They remain in-memory and per-isolate on Workers — a known,
  accepted Tier-2 limitation, not a claim of durable enforcement.
- The CSP allowlists only required app/RAWG/YouTube content. It still allows
  `'unsafe-inline'` for scripts and styles; **do not call it a strict
  nonce-based CSP**. Adding a host or relaxing the CSP is a deliberate but
  lower-priority decision — XSS injection requires member-supplied content.

Behavior notes (tier-independent):

- `RateLimitError` extends `Response`, preserving real HTTP 429 and
  `Retry-After`. Ordinary handler-thrown application errors are otherwise
  serialized by TanStack Start, normally with HTTP 200; do not assume they use
  HTTP 400. Rate-limited UI reads the encoded same-origin header through
  `clientErrorMessage`.

Code: `src/server/entry.ts`, `src/server/rateLimit.ts`, `src/lib/rateLimit.ts`,
`src/lib/errors.ts`, `vite.config.ts`.

## 3. Known limits and accepted risks

| Limit | Required operational interpretation |
|---|---|
| Rate limiters are in-memory and per-process (per-isolate on Workers) | Restarts reset buckets. Member-facing (Tier 2) limits multiply across warm Workers isolates and are deliberately not durable — they are defense-in-depth, not a boundary. The public join/invite-lookup limits are durable only on the d1 driver. |
| Public d1 rate limits are fixed windows, not token buckets | A burst at a window boundary can pass up to 2× the nominal capacity (capacity in the closing window + capacity in the fresh window). The window is one full bucket refill; `Retry-After` is the window remainder. |
| The media quota is a transactional counter (`app_counters.media_bytes`) | A guarded reservation runs before the object save, so a crash drifts the counter HIGH — it only makes the quota stricter, never lets stored media exceed it. Legacy rows with `bytes NULL` are not backfilled, so the counter may read lower than true legacy disk usage. |
| Media objects live in R2 (d1) or `DATA_DIR/media` (sqlite), keyed `<gameId>/<filename>` | Serving requires a matching screenshot row, but storage is not scanned for orphans; deleted-row objects (or dump-migrated files) are inert unless a matching row exists. |
| Setup bootstrap is lazy on the d1 driver | Public join/invite-lookup requests may trigger env-token validation and stale-row cleanup per isolate — never token generation, never file writes. `SETUP_INVITE_TOKEN` is the only d1 bootstrap path; there is no generated-token/file fallback like sqlite's `setup-invite.txt`. |
| Nitro's 1 MiB request-body cap is not enforced on the Workers preset | Only same-origin (CSRF-passing) bodies reach parsing, so the exposed actor is an authenticated member (Tier 2). Zod length caps bound every field. Cross-origin large bodies still fail at the 403 CSRF check. |
| Join links are consumed before the user INSERT (guarded statements, no interactive transaction) | A crash between the claim and the insert leaves the link marked used with no account; the joiner needs a new link. This is the safe direction — no partial user can be signed into. |
| Game finish and round close are separate commits | A crash after the finish commits leaves a finished game with the round still open; the next finish or an admin forced close recovers it (`ARCHITECTURE.md` §3.5). |
| Generated setup tokens expire after 24 hours and bootstrap runs at boot (sqlite) | If setup sits idle past expiry, restart before any user joins to replace the token/file. On d1 there is no expiry concern for the env token, but losing it means re-creating the secret and redeploying. |
| CSP permits inline scripts/styles | XSS injection requires member-supplied content, so with benevolent members this is Tier 2 (lower priority than the auth gate). Preserve output encoding as cheap hygiene; CSP relaxation is a deliberate, lower-priority decision. Nonce-based CSP is future work, not current protection. |
| RAWG imports are best-effort | A game can exist without images. Check the sanitized operational log and RAWG connectivity/key rather than assuming import success. |
| RAWG DNS validation does not exist in the Workers port | The node-side DNS/private-address check was removed (Workers `fetch` cannot reach private ranges; no DNS API). Remaining guardrails: HTTPS-only, `media.rawg.io` host allowlist, credential/port checks, redirect rejection, timeouts, streaming byte caps. `ARCHITECTURE.md` §6.2 owns the no-arbitrary-URL-fetching rule. |
| Cookie issuance can fail after join is committed | The consumed link is not reusable and the join is not rolled back. Admin joins receive a new reserved recovery link plus a best-effort protected-file copy (sqlite only); other members need an admin re-invite. If both the admin response and file copy are unavailable, operator intervention is required. |
| Legacy-cookie grace is explicit and temporary | Remove it after all users verify new cookies. Never leave it as an indefinite compatibility setting. |
| Old-image rollback removes session-version enforcement | Rolling back can make old unexpired cookies valid again. After a security incident, rotate `SESSION_SECRET` and re-invite everyone. |
| Web recovery requires an admin session or reserved link | Keep an offline reserved admin re-invite. If none remains, the web UI has no account-recovery path. A Telegram self-service re-login is designed, not implemented (`docs/TELEGRAM-RELOGIN.md`). |

## 4. Change checklist for agents

1. Read this file, `AGENTS.md`, and the relevant sections of
   `ARCHITECTURE.md` before editing.
2. Keep domain constants in `src/lib/config.ts`; do not hardcode new limits in
   handlers or components.
3. Preserve server-function middleware (`withSession`/`withAdmin`) and Zod
   validation — the auth gate is Tier 1 and must never regress. Add bounded
   rate limits to new **public** endpoints (Tier 1) and test their real HTTP
   behavior; rate limits on authenticated endpoints are Tier 2, lower priority.
4. Media import restrictions (no browser-selected import URLs, no multipart
   files, fixed RAWG endpoints, `rawgId`-only input) are **feature decisions
   specified in `ARCHITECTURE.md` §6.2/§14** — preserve them there; they are
   not security invariants.
5. Preserve media-route authentication (Tier 1, part of the auth gate) and
   sanitized logs (secrets hygiene). Matching-row checks, traversal guards,
   importer/admin deletion, files-first deletion, and import/delete race
   handling are feature/integrity decisions in `ARCHITECTURE.md` §6.2.
6. Keep secrets and invite tokens out of source, tests, logs, and unrelated
   client DTOs. Return invite/recovery links only to their authorized admin or
   join recipient, and use the protected invite-file helper for file copies.
7. Treat proxy headers, cookie settings, and session changes as
   security-sensitive (Tier 1). CSP changes are Tier 2. Migrations are
   append-only, generated with Drizzle, and a data-integrity concern.
8. Update this guide and the affected architecture/deployment docs when behavior
   or a known limit changes.
9. Run the verification gate below and add regression tests for the threat you
   changed, not only the happy path — prioritize tests proving unauthenticated
   access is rejected (Tier 1) over member-facing hardening tests (Tier 2).

## 5. Deployment and recovery hazards

- Production Docker must publish only `127.0.0.1:3000:3000`, run as the non-root
  user, use `COOKIE_SECURE=true`, and keep `.env` at mode `0600`.
- Verify `tailscale serve status` targets `http://127.0.0.1:3000` before enabling
  Funnel. Production uses `TRUST_PROXY=true` only for that sanitizing loopback
  proxy. A manual Node process listens on all interfaces and needs firewall or
  proxy restrictions.
- For the session-version rollout, back up securely, set a **short** explicit
  `LEGACY_SESSION_GRACE_UNTIL`, deploy, re-invite and verify the **admin first**,
  then every member, and remove the variable. Do not let it expire before the
  admin has a verified new cookie or offline reserved link.
- Back up while stopped. Protect backups as secrets and remove unclaimed invite
  files before sharing them. Production keeps a single `games-backlog:latest`
  image; rollback is a rebuild from a committed git ref, so commit before
  deploying if that state must be rollback-able.
- To stop public exposure, disable Funnel. To invalidate all sessions after an
  incident, rotate `SESSION_SECRET` and use reserved re-invites; do not rely on
  rolling back to an older image for revocation.
- On the Workers path, GitHub Actions secrets (`CLOUDFLARE_API_TOKEN`,
  `CLOUDFLARE_ACCOUNT_ID`, `SESSION_SECRET`, optional `SETUP_INVITE_TOKEN` and
  `RAWG_API_KEY`) are bearer credentials: keep them only in GitHub Actions
  secrets, never in the workflow file, `wrangler.jsonc`, logs, or the repo. The
  deploy step writes a mode-`0600` secrets file in `$RUNNER_TEMP` and removes it
  (`if: always()`); rotate the API token from the Cloudflare dashboard if it
  leaks.
- `SETUP_INVITE_TOKEN` is the only bootstrap path on d1 and a bearer bootstrap
  secret: delete the GitHub Actions secret once the first admin has joined and
  push to `main` so the next deploy drops it from the Worker. Never paste it
  into chats or tickets.
- CI deploys (`.github/workflows/ci.yml` on push to `main`) are the only
  sanctioned remote deploy path; see `docs/CF-DEPLOY.md`. D1 and R2 persist
  across deploys, migrations are one-way, and rollback is `git revert` on
  `main` (not manual state edits); rotate `SESSION_SECRET` plus reserved
  re-invites to invalidate sessions after an incident.

The full procedure is in `DEPLOY.md` sections 8–11.

## 6. Verification gate

Run after every relevant change:

```bash
pnpm typecheck && pnpm test
pnpm build && pnpm test:e2e
pnpm audit --prod
```

E2E requires the build first, uses fixed port 4173 and a throwaway `DATA_DIR`,
and reads the setup file rather than logs. Security changes also need targeted
built-server checks for their specific threat, weighted toward Tier 1: first
prove that unauthenticated access to every non-join URL and server function is
rejected, then 413 body limiting, real 429 plus `Retry-After` on public
endpoints, cross-origin 403 (CSRF), security headers and hydration,
forwarded-IP behavior with proxy trust on/off, setup-token log absence/file
mode, invalid-cookie boot refusal before setup-file creation, admin recovery
link reservation/single-use behavior, and legacy JWT acceptance/rejection
boundaries. Build and smoke the Docker image when packaging changes.

The hardening baseline passed typecheck, 266 unit tests in 30 files, 12 E2E
tests, production and Docker builds, the production dependency audit, container
runtime checks, and the targeted legacy/proxy probes above. These counts are
evidence for that change only; **rerun the gate rather than relying on them**.
