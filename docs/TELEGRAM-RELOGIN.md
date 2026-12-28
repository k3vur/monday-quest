# Telegram re-login (proposed design — NOT implemented)

> **Status: design notes only.** No code, schema, secrets, or CI changes exist
> for this. It is recorded here so it can be picked up later if real-world
> usage shows members locking themselves out often enough to justify it.
> Decision deferred (see "Open decisions" below). Until then, recovery is the
> status quo: admin-minted reserved re-invites (`ARCHITECTURE.md` §5.1), an
> offline reserved admin link, and the operator D1 break-glass (below).

## Problem

- Session cookies are domain-scoped: a domain move, cleared cookies, or a new
  device logs a member out. (This actually happened: a domain move locked out
  the admin.)
- Current recovery is an admin-minted reserved re-invite
  (`ARCHITECTURE.md` §5.1). If the **admin** is locked out, the web UI has no
  recovery path at all (`SECURITY.md` §3 hazard table) — only operator
  intervention (D1 insert, below) helps.
- The group already coordinates in Telegram — invite links are shared there
  today (`ARCHITECTURE.md` §5.1 step 1).

## Why Telegram instead of email

- The Bot API is plain HTTPS — a `fetch` from the Worker, same shape as the
  existing RAWG client. No provider account, no DNS/SPF/DKIM verification, no
  per-message cost (vs. Resend / Cloudflare Email Service / MailChannels).
- No `email` column, no PII migration; at most a Telegram user id (integer)
  per user.
- Telegram identity is **domain-independent** — it survives the exact failure
  mode (domain move) that causes the lockout. Cookies do not.
- Trade-off: Telegram account compromise = app account compromise (same as
  email compromise would be). Mitigation: 2FA on members' Telegram accounts.

## Hard constraints (Bot API, verified Dec 2026)

1. **Bots cannot message first.** A user must DM the bot before the bot can
   reply. Therefore "click forgot-password on the site → we message you" is
   impossible; the flow must be **user-initiated**: the user DMs the bot and
   the bot replies with the link.
2. **Bots are publicly reachable by @username** — there is no unlisted mode.
   Security must come from sender verification, never from obscurity. An
   unguessable username is hygiene, not a control.
3. **Re-login links are bearer credentials** — DM only, never post them to
   the shared channel (anyone seeing the channel could consume the link
   first).

## Recommended design (full self-service)

### Data model (one drizzle migration)

- `users.telegram_user_id` — text, nullable, unique index. Optionally
  `users.telegram_username` for display in settings.
- A small `telegram_link_codes` table: `code` (PK), `user_id`, `expires_at`,
  `used_at`. Short TTL (~10 min), single-use. Created only from an
  authenticated settings request.

### Linking flow (user UX — non-technical friendly)

1. Logged-in user opens `/settings` → "Link Telegram for re-login".
2. App mints a single-use code and shows a deep link
   `https://t.me/<BotUsername>?start=<code>`.
3. User taps it → Telegram opens the bot chat with `/start <code>`
   pre-filled → user presses **Start**. That is the entire user job (~3 taps).
   The user never sees, types, or copies their numeric Telegram id — the bot
   captures `from.id` automatically.
4. Webhook handles `/start <code>`: validates the code (exists, unused,
   unexpired) → sets `users.telegram_user_id = from.id`, marks the code used
   → bot replies "Linked to <name>".
5. Settings then displays "Re-login via Telegram: @username" (the webhook
   receives `from.username`) so the user can verify it is the right account.

Fallback linking UX if deep links prove problematic: settings shows the code
plus the bot @username; the user searches the bot, presses Start, and types
`/link <code>`. Same backend, more fumble-prone.

### Recovery flow

1. Locked-out user opens Telegram (the bot chat is already in their chat list
   from linking) and sends `/relogin`.
2. Webhook verifies the request (below), looks up the user by `from.id`.
   No match → generic reply, mint nothing, reveal nothing.
3. Match → `createReInvite(db, userId, userId)` (the **existing** service) →
   `sendMessage` DM containing `https://<host>/join/<token>`.
4. User taps the link → the **existing** join flow: read-only "welcome back"
   form → fresh cookie, `session_version` bump (old cookies revoked),
   single-use expiring link.

No changes to `joinWithInviteToken`, session issuance, or revocation — only
the delivery channel is new.

### Webhook endpoint (the one new public surface)

A Nitro server route (e.g. `/telegram-webhook`), registered with `setWebhook`
including a `secret_token`. It must sit **outside** the `withSession`
middleware like the `/join/*` routes. On each POST:

1. Check the `X-Telegram-Bot-Api-Secret-Token` header against env
   `TELEGRAM_WEBHOOK_SECRET` — proves the request genuinely came from
   Telegram, not a forged POST. Mismatch → reject, no processing.
2. Parse the update; handle only `message` texts `/start <code>` and
   `/relogin`; ignore everything else. Always answer `200` quickly —
   Telegram retries on non-200/timeout.
3. `/relogin`: look up user by `from.id` → mint + DM the link, or generic
   refusal. `/start <code>`: consume code → link account.

The endpoint's entire gate is two checks: the secret-token header (origin =
Telegram) and the `from.id` match (which account). Both must pass before
anything is minted.

### Secrets and config (when implemented)

- `TELEGRAM_BOT_TOKEN` — from @BotFather. Worker secret via the CI secrets
  file: the "Write deploy secrets file" step in `.github/workflows/ci.yml`
  would need these names added (same mechanism as `SESSION_SECRET`).
- `TELEGRAM_WEBHOOK_SECRET` — random; Bot API allows `A-Z a-z 0-9 _ -`.
- Bot username — non-secret config (wrangler.jsonc var / env).
- New domain constants (code TTL, etc.) go in `src/lib/config.ts` per repo
  convention.
- **Domain moves require re-running `setWebhook`** (the webhook URL contains
  the domain). The bot token and members' Telegram identities survive domain
  moves — that is the point of the feature.

### Security notes (maps to `SECURITY.md` tiers)

- This is a new public endpoint outside the auth gate that can mint
  session-capable links — the highest-priority surface class in this repo.
  Its whole gate is the two checks above; review it against `SECURITY.md`
  §1–2 when implementing.
- An external attacker with neither the webhook secret nor a linked Telegram
  account gets nothing. A compromised Telegram account yields **that user's
  own** re-login only (admin only if the admin's Telegram is compromised).
- Never log tokens or links (existing invariant: invite/recovery links go
  only to their authorized recipient).
- Rate limiting is lower-criticality than on an email endpoint (only
  verified senders ever get a response; Telegram also rate-limits bots), but
  apply the public-endpoint rules from `SECURITY.md` anyway.
- Linking codes: single-use, short TTL, shown only to the logged-in session
  that created them.
- Include an **unlink** flow in settings (clears the column) so members can
  rotate Telegram accounts.

### Effort sketch (full variant)

- 1 drizzle migration (column + link-codes table).
- Settings UI card (link / show linked @username / unlink).
- One webhook route + handler module (`src/server/telegram/`) with pure,
  unit-tested parse/verify functions (repo convention: logic in non-React
  `.ts` modules).
- CI secrets-file additions; docs updates (`ARCHITECTURE.md` §5,
  `SECURITY.md` §3 hazard table, `CF-DEPLOY.md` secrets list).

## Simpler variants (if the full design is overkill)

- **Variant B — copy-code linking.** Same backend as above, worse UX (user
  copies a code instead of tapping a deep link).
- **Variant C — operator-only, smallest.** No schema, no settings UI. Env
  `TELEGRAM_ADMIN_IDS` (comma-separated Telegram user ids) as a Worker
  secret; the webhook honors `/relogin` only from those ids and mints a
  reserved re-invite for the admin user (a single-admin assumption is
  acceptable — no multi-group is a stated non-goal). Members keep the
  current "ask an admin for a re-invite" path. The operator obtains their
  Telegram user id once (e.g. via @userinfobot) and stores it in the secret.
- **Status quo — zero code.** Keep an offline reserved admin link, and use
  the D1 break-glass below when none remains.

## Operator break-glass (works today, no feature needed)

You hold the Cloudflare API token, so a reserved re-invite can be minted
directly in D1 — no app changes. Run from the repo root with
`CLOUDFLARE_API_TOKEN` exported (the `<db-uuid>` is the `database_id` in
`wrangler.jsonc`):

```bash
# 1. Find the admin user id
pnpm exec cf d1 query <db-uuid> --sql "SELECT id, name, is_admin FROM users"

# 2. Insert a reserved re-invite row (timestamps are integer ms)
TOKEN=$(openssl rand -hex 24)
pnpm exec cf d1 query <db-uuid> --sql "
  INSERT INTO invite_tokens (id, created_by, used_by, reserved_for, expires_at, created_at)
  VALUES ('$TOKEN', '<user-id>', NULL, '<user-id>',
          (CAST(strftime('%s','now') AS INTEGER) + 7*86400) * 1000,
          CAST(strftime('%s','now') AS INTEGER) * 1000)"

# 3. Open https://<host>/join/$TOKEN — signs that user in, bumps
#    session_version (revoking older cookies)
```

The reserved-path consumption in `joinWithInviteToken` only special-cases
`created_by = 'setup'`; any other creator value is accepted.

## Open decisions (when picking this up)

- Full self-service (recommended design) vs. operator-only (Variant C) —
  decide based on observed lockout frequency; that data does not exist yet.
- Whether non-admin members get self-service at all.
- Code TTL, bot username, unlink UX, whether to store `telegram_username`
  for display.
- Webhook route shape (Nitro server route vs. other) — must remain outside
  the session middleware.

## Alternatives considered and deferred

- **Email re-login** (Resend / Cloudflare Email Service / MailChannels):
  provider account, DNS verification, cost, and an email PII column. The
  auth machinery reuse would be identical (email an existing reserved
  re-invite link).
- **Secret-gated web recovery endpoint** (`ADMIN_RECOVERY_TOKEN` bearer
  secret, setup-token pattern): smallest web-only change, but adds a
  long-lived bearer secret to manage and does not solve member self-service.
