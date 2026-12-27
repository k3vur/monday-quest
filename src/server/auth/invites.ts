import { and, count, desc, eq, isNull, lte, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import {
  INVITE_TTL_DAYS,
  MIN_SETUP_TOKEN_CHARS,
  SETUP_TOKEN_LENGTH,
} from "../../lib/config.ts";
import { newId, newSetupToken } from "../../lib/ids.ts";
import { inviteTokens, users } from "../db/schema.ts";
import type { DB } from "../db/client.ts";
import type * as schema from "../db/schema.ts";
import { getUserById, normalizeName } from "./users.ts";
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

function deleteUnusedSetupTokens(db: DB | BetterSQLite3Database<typeof schema>): void {
  db.delete(inviteTokens)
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
    deleteUnusedSetupTokens(db);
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

  return await (db as unknown as BetterSQLite3Database<typeof schema>).transaction((tx) => {
    const existing = tx.select().from(inviteTokens).where(eq(inviteTokens.id, trimmedToken)).get();
    const envToken = setupTokenFromEnv(env);
    const userCount = tx.select({ total: count() }).from(users).get()?.total ?? 0;

    let tokenId: string | null = null;
    if (existing) {
      if (existing.createdBy === SETUP_CREATOR && userCount > 0) {
        throw new BadRequestError(INVALID_INVITE_MESSAGE);
      }
      if (existing.usedBy) throw new BadRequestError(INVALID_INVITE_MESSAGE);
      if (existing.expiresAt.getTime() <= now.getTime()) {
        throw new BadRequestError(INVALID_INVITE_MESSAGE);
      }
      tokenId = existing.id;

      if (existing.reservedFor) {
        const reservedUser = tx.select().from(users).where(eq(users.id, existing.reservedFor)).get();
        if (!reservedUser) throw new BadRequestError(INVALID_INVITE_MESSAGE);
        const claimed = tx
          .update(inviteTokens)
          .set({ usedBy: reservedUser.id })
          .where(and(eq(inviteTokens.id, existing.id), isNull(inviteTokens.usedBy)))
          .run();
        if (claimed.changes !== 1) throw new BadRequestError(INVALID_INVITE_MESSAGE);
        tx.update(users)
          .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
          .where(eq(users.id, reservedUser.id))
          .run();
        const refreshed = tx.select().from(users).where(eq(users.id, reservedUser.id)).get();
        if (!refreshed) throw new BadRequestError(INVALID_INVITE_MESSAGE);
        return refreshed;
      }
    } else if (envToken && trimmedToken === envToken) {
      if (userCount > 0) throw new BadRequestError(INVALID_INVITE_MESSAGE);
      tokenId = trimmedToken;
      tx.insert(inviteTokens)
        .values({
          id: trimmedToken,
          createdBy: SETUP_CREATOR,
          usedBy: null,
          reservedFor: null,
          expiresAt: new Date(now.getTime() + INVITE_TTL_DAYS * DAY_MS),
          createdAt: now,
        })
        .run();
    } else {
      throw new BadRequestError(INVALID_INVITE_MESSAGE);
    }

    const duplicate = tx
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.name}) = lower(${cleanedName})`)
      .get();
    if (duplicate) {
      throw new BadRequestError(
        "That name is already in the group. If it is you, ask an admin for a re-invite link.",
      );
    }

    const user: UserRow = {
      id: newId(),
      name: cleanedName,
      isAdmin: userCount === 0,
      sessionVersion: 0,
      inviteTokenId: tokenId,
      createdAt: now,
    };
    tx.insert(users).values(user).run();

    if (tokenId) {
      const updated = tx
        .update(inviteTokens)
        .set({ usedBy: user.id })
        .where(and(eq(inviteTokens.id, tokenId), isNull(inviteTokens.usedBy)))
        .run();
      if (updated.changes !== 1) throw new BadRequestError(INVALID_INVITE_MESSAGE);
    }

    deleteUnusedSetupTokens(tx);
    return user;
  }, { behavior: "immediate" });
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
