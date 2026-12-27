import { and, count, desc, eq, isNull, lte } from "drizzle-orm";
import { INVITE_TTL_DAYS } from "../../lib/config.ts";
import { newId } from "../../lib/ids.ts";
import { inviteTokens, users } from "../db/schema.ts";
import type { DB } from "../db/client.ts";
import { normalizeName } from "./users.ts";
import type { UserRow } from "./users.ts";

export type InviteTokenRow = typeof inviteTokens.$inferSelect;
export type InviteTokenStatus = "active" | "used" | "expired";
export type SetupTokenSource = "env" | "generated";

export interface InviteValidation {
  valid: boolean;
  message: string | null;
}

export interface InviteTokenDTO {
  token: string;
  createdBy: string;
  usedBy: string | null;
  usedByName: string | null;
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

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function setupTokenFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.SETUP_INVITE_TOKEN;
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export function countUsers(db: DB): number {
  return db.select({ total: count() }).from(users).get()?.total ?? 0;
}

export function hasUsers(db: DB): boolean {
  return countUsers(db) > 0;
}

export function hasSetupEnvToken(env: NodeJS.ProcessEnv = process.env): boolean {
  return setupTokenFromEnv(env) !== null;
}

export function inviteTokenStatus(row: InviteTokenRow, now: Date = new Date()): InviteTokenStatus {
  if (row.usedBy) return "used";
  if (row.expiresAt.getTime() <= now.getTime()) return "expired";
  return "active";
}

export function validateInviteToken(
  db: DB,
  token: string,
  now: Date = new Date(),
  env: NodeJS.ProcessEnv = process.env,
): InviteValidation {
  const trimmed = token.trim();
  if (trimmed.length === 0) return { valid: false, message: "This invite link is not valid." };

  const envToken = setupTokenFromEnv(env);
  if (envToken && trimmed === envToken) {
    if (countUsers(db) === 0) return { valid: true, message: null };
    return { valid: false, message: "This invite link has already been used." };
  }

  const row = db.select().from(inviteTokens).where(eq(inviteTokens.id, trimmed)).get();
  if (!row) return { valid: false, message: "This invite link is not valid." };
  if (row.usedBy) return { valid: false, message: "This invite link has already been used." };
  if (row.expiresAt.getTime() <= now.getTime()) {
    return { valid: false, message: "This invite link has expired. Ask the group for a new one." };
  }
  return { valid: true, message: null };
}

export function createInvite(
  db: DB,
  createdBy: string,
  options: { ttlDays?: number; now?: Date } = {},
): InviteTokenRow {
  const now = options.now ?? new Date();
  const ttlDays = options.ttlDays ?? INVITE_TTL_DAYS;
  const row: InviteTokenRow = {
    id: newId(),
    createdBy,
    usedBy: null,
    expiresAt: new Date(now.getTime() + ttlDays * DAY_MS),
    createdAt: now,
  };
  db.insert(inviteTokens).values(row).run();
  return row;
}

export function ensureSetupInviteToken(
  db: DB,
  options: { env?: NodeJS.ProcessEnv; now?: Date } = {},
): SetupBootstrapResult | null {
  if (countUsers(db) > 0) return null;
  const env = options.env ?? process.env;
  const now = options.now ?? new Date();

  const envToken = setupTokenFromEnv(env);
  if (envToken) return { token: envToken, source: "env", created: false };

  const candidates = db
    .select()
    .from(inviteTokens)
    .where(and(eq(inviteTokens.createdBy, SETUP_CREATOR), isNull(inviteTokens.usedBy)))
    .all();
  const active = candidates.find((row) => row.expiresAt.getTime() > now.getTime());
  if (active) return { token: active.id, source: "generated", created: false };

  const row: InviteTokenRow = {
    id: newId(),
    createdBy: SETUP_CREATOR,
    usedBy: null,
    expiresAt: new Date(now.getTime() + SETUP_INVITE_TTL_HOURS * HOUR_MS),
    createdAt: now,
  };
  db.insert(inviteTokens).values(row).run();
  return { token: row.id, source: "generated", created: true };
}

export function joinWithInviteToken(
  db: DB,
  token: string,
  name: string,
  options: { env?: NodeJS.ProcessEnv; now?: Date } = {},
): UserRow {
  const cleanedName = normalizeName(name);
  const trimmedToken = token.trim();
  const now = options.now ?? new Date();
  const env = options.env ?? process.env;

  if (trimmedToken.length === 0) throw new Error("This invite link is not valid.");

  return db.transaction((tx) => {
    const existing = tx.select().from(inviteTokens).where(eq(inviteTokens.id, trimmedToken)).get();
    const envToken = setupTokenFromEnv(env);
    const userCount = tx.select({ total: count() }).from(users).get()?.total ?? 0;

    let tokenId: string | null = null;
    if (existing) {
      if (existing.usedBy) throw new Error("This invite link has already been used.");
      if (existing.expiresAt.getTime() <= now.getTime()) {
        throw new Error("This invite link has expired. Ask the group for a new one.");
      }
      tokenId = existing.id;
    } else if (envToken && trimmedToken === envToken) {
      if (userCount > 0) throw new Error("This invite link has already been used.");
      tokenId = trimmedToken;
      tx.insert(inviteTokens)
        .values({
          id: trimmedToken,
          createdBy: SETUP_CREATOR,
          usedBy: null,
          expiresAt: new Date(now.getTime() + INVITE_TTL_DAYS * DAY_MS),
          createdAt: now,
        })
        .run();
    } else {
      throw new Error("This invite link is not valid.");
    }

    const user: UserRow = {
      id: newId(),
      name: cleanedName,
      isAdmin: userCount === 0,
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
      if (updated.changes !== 1) throw new Error("This invite link has already been used.");
    }

    return user;
  });
}

export function listInviteTokenDTOs(db: DB, now: Date = new Date()): InviteTokenDTO[] {
  const rows = db
    .select({ token: inviteTokens, usedByName: users.name })
    .from(inviteTokens)
    .leftJoin(users, eq(users.id, inviteTokens.usedBy))
    .orderBy(desc(inviteTokens.createdAt))
    .all();

  return rows.map(({ token, usedByName }) => ({
    token: token.id,
    createdBy: token.createdBy,
    usedBy: token.usedBy,
    usedByName: usedByName ?? null,
    createdAt: token.createdAt.toISOString(),
    expiresAt: token.expiresAt.toISOString(),
    status: inviteTokenStatus(token, now),
  }));
}

export function clearExpiredInviteTokens(db: DB, now: Date = new Date()): number {
  const result = db.delete(inviteTokens).where(lte(inviteTokens.expiresAt, now)).run();
  return result.changes;
}
