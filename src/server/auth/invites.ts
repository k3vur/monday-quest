import { and, count, desc, eq, gt, isNull, lte, ne, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
  INVITE_TTL_DAYS,
  MIN_SETUP_TOKEN_CHARS,
  SETUP_TOKEN_LENGTH,
} from "../../lib/config.ts";
import { newId, newSetupToken } from "../../lib/ids.ts";
import { inviteTokens, users } from "../db/schema.ts";
import type { DB } from "../db/client.ts";
import { findUserByName, getUserById, normalizeName } from "./users.ts";
import type { UserRow } from "./users.ts";
import { BadRequestError } from "../errors.ts";

export type InviteTokenRow = typeof inviteTokens.$inferSelect;
export type InviteTokenStatus = "active" | "used" | "expired";
export type SetupTokenSource = "env" | "generated";

export interface InviteValidation {
  valid: boolean;
  message: string | null;
  reservedName: string | null;
}

export interface InviteTokenDTO {
  token: string;
  createdBy: string;
  usedBy: string | null;
  usedByName: string | null;
  reservedFor: string | null;
  reservedForName: string | null;
  createdAt: string;
  expiresAt: string;
  status: InviteTokenStatus;
}

export interface SetupBootstrapResult {
  token: string;
  source: SetupTokenSource;
  created: boolean;
}

export const SETUP_INVITE_TTL_HOURS = 24;
export const SETUP_CREATOR = "setup";
export const INVALID_INVITE_MESSAGE = "This invite link is not valid or is no longer available.";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function setupTokenFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.SETUP_INVITE_TOKEN;
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (trimmed.length < MIN_SETUP_TOKEN_CHARS) {
    throw new Error(`SETUP_INVITE_TOKEN must be at least ${MIN_SETUP_TOKEN_CHARS} characters.`);
  }
  return trimmed;
}

export async function countUsers(db: DB): Promise<number> {
  return (await db.select({ total: count() }).from(users).get())?.total ?? 0;
}

export async function hasUsers(db: DB): Promise<boolean> {
  return (await countUsers(db)) > 0;
}

// The duplicate-name message is intentionally distinct from the generic
// invite error: it tells the joiner their name is taken without revealing
// anything about the invite itself.
export const DUPLICATE_NAME_MESSAGE =
  "That name is already in the group. If it is you, ask an admin for a re-invite link.";

// A setup-created invite row must never be consumed once any user exists. This
// guard is checked inside the consumption UPDATE so a stale read of the user
// count cannot race a concurrent first join into consuming a setup row.
function notSetupRowWithUsers(): SQL {
  return sql`(${inviteTokens.createdBy} <> ${SETUP_CREATOR} OR NOT EXISTS (SELECT 1 FROM ${users}))`;
}

export async function deleteUnusedSetupTokens(db: DB): Promise<void> {
  await db.delete(inviteTokens)
    .where(and(eq(inviteTokens.createdBy, SETUP_CREATOR), isNull(inviteTokens.usedBy)))
    .run();
}

export function hasSetupEnvToken(env: NodeJS.ProcessEnv = process.env): boolean {
  return setupTokenFromEnv(env) !== null;
}

export function inviteTokenStatus(row: InviteTokenRow, now: Date = new Date()): InviteTokenStatus {
  if (row.usedBy) return "used";
  if (row.expiresAt.getTime() <= now.getTime()) return "expired";
  return "active";
}

export async function validateInviteToken(
  db: DB,
  token: string,
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<InviteValidation> {
  const trimmed = token.trim();
  if (trimmed.length === 0) {
    return { valid: false, message: INVALID_INVITE_MESSAGE, reservedName: null };
  }

  const row = await db.select().from(inviteTokens).where(eq(inviteTokens.id, trimmed)).get();
  if (row) {
    if (row.createdBy === SETUP_CREATOR && (await countUsers(db)) > 0) {
      return { valid: false, message: INVALID_INVITE_MESSAGE, reservedName: null };
    }
    if (row.usedBy || row.expiresAt.getTime() <= now.getTime()) {
      return { valid: false, message: INVALID_INVITE_MESSAGE, reservedName: null };
    }
    if (row.reservedFor) {
      const reserved = await getUserById(db, row.reservedFor);
      if (!reserved) {
        return { valid: false, message: INVALID_INVITE_MESSAGE, reservedName: null };
      }
      return { valid: true, message: null, reservedName: reserved.name };
    }
    return { valid: true, message: null, reservedName: null };
  }

  const envToken = setupTokenFromEnv(env);
  if (envToken && trimmed === envToken && (await countUsers(db)) === 0) {
    return { valid: true, message: null, reservedName: null };
  }
  return { valid: false, message: INVALID_INVITE_MESSAGE, reservedName: null };
}

export async function createInvite(
  db: DB,
  createdBy: string,
  options: { ttlDays?: number; reservedFor?: string | null; now?: Date } = {},
): Promise<InviteTokenRow> {
  const now = options.now ?? new Date();
  const ttlDays = options.ttlDays ?? INVITE_TTL_DAYS;
  const row: InviteTokenRow = {
    id: newId(),
    createdBy,
    usedBy: null,
    reservedFor: options.reservedFor ?? null,
    expiresAt: new Date(now.getTime() + ttlDays * DAY_MS),
    createdAt: now,
  };
  await db.insert(inviteTokens).values(row).run();
  return row;
}

export async function createReInvite(
  db: DB,
  createdBy: string,
  userId: string,
  options: { ttlDays?: number; now?: Date } = {},
): Promise<InviteTokenRow> {
  const target = await getUserById(db, userId);
  if (!target) throw new BadRequestError("That member does not exist.");
  return await createInvite(db, createdBy, { ...options, reservedFor: target.id });
}

export async function ensureSetupInviteToken(
  db: DB,
  options: { env?: NodeJS.ProcessEnv; now?: Date } = {},
): Promise<SetupBootstrapResult | null> {
  if ((await countUsers(db)) > 0) {
    await deleteUnusedSetupTokens(db);
    return null;
  }
  const env = options.env ?? process.env;
  const now = options.now ?? new Date();

  const envToken = setupTokenFromEnv(env);
  if (envToken) {
    await db.delete(inviteTokens)
      .where(and(eq(inviteTokens.createdBy, SETUP_CREATOR), isNull(inviteTokens.usedBy)))
      .run();
    return { token: envToken, source: "env", created: false };
  }

  const candidates = await db
    .select()
    .from(inviteTokens)
    .where(and(eq(inviteTokens.createdBy, SETUP_CREATOR), isNull(inviteTokens.usedBy)))
    .all();
  const active = candidates.find(
    (row) =>
      row.expiresAt.getTime() > now.getTime() && row.id.length >= SETUP_TOKEN_LENGTH,
  );
  if (active) {
    await db.delete(inviteTokens)
      .where(
        and(
          eq(inviteTokens.createdBy, SETUP_CREATOR),
          isNull(inviteTokens.usedBy),
          ne(inviteTokens.id, active.id),
        ),
      )
      .run();
    return { token: active.id, source: "generated", created: false };
  }

  await db.delete(inviteTokens)
    .where(and(eq(inviteTokens.createdBy, SETUP_CREATOR), isNull(inviteTokens.usedBy)))
    .run();
  const row: InviteTokenRow = {
    id: newSetupToken(),
    createdBy: SETUP_CREATOR,
    usedBy: null,
    reservedFor: null,
    expiresAt: new Date(now.getTime() + SETUP_INVITE_TTL_HOURS * HOUR_MS),
    createdAt: now,
  };
  await db.insert(inviteTokens).values(row).run();
  return { token: row.id, source: "generated", created: true };
}

// Join flow without interactive transactions (D1 rejects them; the sqlite path
// keeps identical observable behavior). Every mutation is a single guarded
// statement, so concurrent joins serialize on the guarded consumption UPDATE:
//
//   1. the token is claimed with `used_by IS NULL AND expires_at > now` (+ the
//      setup-row guard), so exactly one joiner wins a single-use token;
//   2. the user INSERT is guarded by `NOT EXISTS (a user with that name,
//      case-insensitively)` and computes is_admin from `NOT EXISTS (users)` in
//      the same statement, so two concurrent first joins cannot both become
//      admin.
//
// Trade-off: a crash between the claim (step 1) and the user INSERT (step 2)
// leaves the link marked used with no user row — the link becomes unusable and
// the joiner must ask for a new one. That is the safe direction: no account is
// created, nobody gains access, and no partially-created user can be signed
// into. (The old transactional code rolled both statements back together.)
export async function joinWithInviteToken(
  db: DB,
  token: string,
  name: string,
  options: { env?: NodeJS.ProcessEnv; now?: Date } = {},
): Promise<UserRow> {
  const cleanedName = normalizeName(name);
  const trimmedToken = token.trim();
  const now = options.now ?? new Date();
  const env = options.env ?? process.env;

  if (trimmedToken.length === 0) throw new BadRequestError(INVALID_INVITE_MESSAGE);

  const existing = await db.select().from(inviteTokens).where(eq(inviteTokens.id, trimmedToken)).get();
  const userCount = await countUsers(db);
  const envToken = setupTokenFromEnv(env);

  // Reserved re-invite: sign an existing member back in; no user row is
  // created and the member's session version is bumped to revoke older cookies.
  if (existing && existing.reservedFor) {
    if (existing.createdBy === SETUP_CREATOR && userCount > 0) {
      throw new BadRequestError(INVALID_INVITE_MESSAGE);
    }
    if (existing.usedBy) throw new BadRequestError(INVALID_INVITE_MESSAGE);
    if (existing.expiresAt.getTime() <= now.getTime()) {
      throw new BadRequestError(INVALID_INVITE_MESSAGE);
    }
    const reservedUser = await getUserById(db, existing.reservedFor);
    if (!reservedUser) throw new BadRequestError(INVALID_INVITE_MESSAGE);

    // Guarded consumption: serializes concurrent uses of the reserved link.
    const claimed = await db
      .update(inviteTokens)
      .set({ usedBy: reservedUser.id })
      .where(
        and(
          eq(inviteTokens.id, existing.id),
          isNull(inviteTokens.usedBy),
          eq(inviteTokens.reservedFor, existing.reservedFor),
          gt(inviteTokens.expiresAt, now),
        ),
      )
      .returning({ id: inviteTokens.id })
      .all();
    if (claimed.length !== 1) throw new BadRequestError(INVALID_INVITE_MESSAGE);

    // Second guarded update. The claim above already serialized consumption,
    // so exactly one caller reaches this point per link. A crash between the
    // claim and this bump leaves the link consumed with the version not
    // bumped — the safe direction: old cookies stay valid until the member
    // signs in again via a new re-invite, so nothing is revoked early.
    const refreshed = await db
      .update(users)
      .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
      .where(eq(users.id, reservedUser.id))
      .returning()
      .all();
    if (refreshed.length !== 1) throw new BadRequestError(INVALID_INVITE_MESSAGE);
    return refreshed[0]!;
  }

  let tokenId: string;
  if (existing) {
    if (existing.createdBy === SETUP_CREATOR && userCount > 0) {
      throw new BadRequestError(INVALID_INVITE_MESSAGE);
    }
    if (existing.usedBy) throw new BadRequestError(INVALID_INVITE_MESSAGE);
    if (existing.expiresAt.getTime() <= now.getTime()) {
      throw new BadRequestError(INVALID_INVITE_MESSAGE);
    }
    tokenId = existing.id;
  } else if (envToken && trimmedToken === envToken) {
    if (userCount > 0) throw new BadRequestError(INVALID_INVITE_MESSAGE);
    // Create the audit row for the env setup token in one guarded statement:
    // it only applies while no user exists, and `DO NOTHING` collapses a
    // concurrent env-token join into the generic error (the row already
    // exists, so the claim below fails for the loser).
    const auditRows = await db.all<{ id: string }>(sql`
      INSERT INTO ${inviteTokens} (id, created_by, used_by, reserved_for, expires_at, created_at)
      SELECT ${trimmedToken}, ${SETUP_CREATOR}, NULL, NULL, ${now.getTime() + INVITE_TTL_DAYS * DAY_MS}, ${now.getTime()}
      WHERE NOT EXISTS (SELECT 1 FROM ${users})
      ON CONFLICT (id) DO NOTHING
      RETURNING id
    `);
    if (auditRows.length !== 1) throw new BadRequestError(INVALID_INVITE_MESSAGE);
    tokenId = trimmedToken;
  } else {
    throw new BadRequestError(INVALID_INVITE_MESSAGE);
  }

  // Setup-created rows (including the env token) may only ever create the
  // first user, so their guarded user INSERT must additionally require that
  // the users table is still empty at insert time — a stale userCount read
  // must not let a second setup-row join slip in behind a concurrent first
  // join. Plain invites may join at any time and skip this guard.
  const isSetupRow = existing
    ? existing.createdBy === SETUP_CREATOR
    : Boolean(envToken && trimmedToken === envToken);

  const duplicate = await findUserByName(db, cleanedName);
  if (duplicate) {
    throw new BadRequestError(DUPLICATE_NAME_MESSAGE);
  }

  // Guarded consumption of a plain/setup token. The claim sets used_by before
  // the user INSERT so exactly one concurrent joiner can proceed; the setup
  // guard rejects a stale setup row once any user exists.
  const userId = newId();
  const claimed = await db
    .update(inviteTokens)
    .set({ usedBy: userId })
    .where(
      and(
        eq(inviteTokens.id, tokenId),
        isNull(inviteTokens.usedBy),
        gt(inviteTokens.expiresAt, now),
        notSetupRowWithUsers(),
      ),
    )
    .returning({ id: inviteTokens.id })
    .all();
  if (claimed.length !== 1) throw new BadRequestError(INVALID_INVITE_MESSAGE);

  // Guarded user INSERT: is_admin is computed from the user count inside the
  // same statement, and the name guard is re-checked so two concurrent joins
  // with the same name (case-insensitively) cannot both create a row. If a
  // guard loses the race, the claim is rolled back first so the link stays
  // available (matching the transactional behavior where a rejected join did
  // not consume the token), then the failure is classified: a name collision
  // reports the duplicate-name message, anything else (a setup row losing the
  // first-user race) reports the generic invite error.
  const firstUserGuard = isSetupRow
    ? sql` AND NOT EXISTS (SELECT 1 FROM ${users})`
    : sql``;
  const insertedRows = await db.all<{ id: string; is_admin: number }>(sql`
    INSERT INTO ${users} (id, name, is_admin, session_version, invite_token_id, created_at)
    SELECT ${userId}, ${cleanedName}, NOT EXISTS (SELECT 1 FROM ${users}), 0, ${tokenId}, ${now.getTime()}
    WHERE NOT EXISTS (SELECT 1 FROM ${users} WHERE lower(${users.name}) = lower(${cleanedName}))${firstUserGuard}
    RETURNING id, is_admin
  `);
  if (insertedRows.length !== 1) {
    await db
      .update(inviteTokens)
      .set({ usedBy: null })
      .where(and(eq(inviteTokens.id, tokenId), eq(inviteTokens.usedBy, userId)))
      .run();
    if (await findUserByName(db, cleanedName)) {
      throw new BadRequestError(DUPLICATE_NAME_MESSAGE);
    }
    throw new BadRequestError(INVALID_INVITE_MESSAGE);
  }

  await deleteUnusedSetupTokens(db);

  return {
    id: insertedRows[0]!.id,
    name: cleanedName,
    isAdmin: Number(insertedRows[0]!.is_admin) === 1,
    sessionVersion: 0,
    inviteTokenId: tokenId,
    createdAt: now,
  };
}

export async function listInviteTokenDTOs(db: DB, now: Date = new Date()): Promise<InviteTokenDTO[]> {
  const reservedUsers = alias(users, "reserved_users");
  const rows = await db
    .select({ token: inviteTokens, usedByName: users.name, reservedForName: reservedUsers.name })
    .from(inviteTokens)
    .leftJoin(users, eq(users.id, inviteTokens.usedBy))
    .leftJoin(reservedUsers, eq(reservedUsers.id, inviteTokens.reservedFor))
    .orderBy(desc(inviteTokens.createdAt))
    .all();

  return rows.map(({ token, usedByName, reservedForName }) => ({
    token: token.id,
    createdBy: token.createdBy,
    usedBy: token.usedBy,
    usedByName: usedByName ?? null,
    reservedFor: token.reservedFor,
    reservedForName: reservedForName ?? null,
    createdAt: token.createdAt.toISOString(),
    expiresAt: token.expiresAt.toISOString(),
    status: inviteTokenStatus(token, now),
  }));
}

export async function clearExpiredInviteTokens(db: DB, now: Date = new Date()): Promise<number> {
  const result = await db.delete(inviteTokens).where(lte(inviteTokens.expiresAt, now)).run();
  return result.changes;
}
