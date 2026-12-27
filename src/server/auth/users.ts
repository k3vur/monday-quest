import { eq, sql } from "drizzle-orm";
import { users } from "../db/schema.ts";
import type { DB } from "../db/client.ts";
import { getUnspentPoints } from "../voting/rounds.ts";
import { BadRequestError } from "../errors.ts";

export type UserRow = typeof users.$inferSelect;

export function normalizeName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new BadRequestError("Please pick a name.");
  if (trimmed.length > 40) throw new BadRequestError("Name must be 40 characters or fewer.");
  return trimmed;
}

export function getUserById(db: DB, id: string): UserRow | null {
  return db.select().from(users).where(eq(users.id, id)).get() ?? null;
}

export function findUserByName(db: DB, name: string): UserRow | null {
  return db.select().from(users).where(sql`lower(${users.name}) = lower(${name})`).get() ?? null;
}

export interface MemberSummary {
  id: string;
  name: string;
  isAdmin: boolean;
}

export function listUserSummaries(db: DB): MemberSummary[] {
  return db
    .select({ id: users.id, name: users.name, isAdmin: users.isAdmin })
    .from(users)
    .orderBy(users.name)
    .all();
}

export function updateUserName(db: DB, id: string, name: string): UserRow {
  const trimmed = normalizeName(name);
  const duplicate = findUserByName(db, trimmed);
  if (duplicate && duplicate.id !== id) {
    throw new BadRequestError("That name is already in the group.");
  }
  const updated = db.update(users).set({ name: trimmed }).where(eq(users.id, id)).returning().get();
  if (!updated) throw new Error("User not found.");
  return updated;
}

export function incrementSessionVersion(db: DB, userId: string): void {
  const result = db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, userId))
    .run();
  if (result.changes !== 1) throw new Error("User not found.");
}

export function computeUnspentPoints(db: DB, userId: string): number {
  return getUnspentPoints(db, userId);
}
