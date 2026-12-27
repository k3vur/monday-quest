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

export async function getUserById(db: DB, id: string): Promise<UserRow | null> {
  return (await db.select().from(users).where(eq(users.id, id)).get()) ?? null;
}

export async function findUserByName(db: DB, name: string): Promise<UserRow | null> {
  return (await db.select().from(users).where(sql`lower(${users.name}) = lower(${name})`).get()) ?? null;
}

export interface MemberSummary {
  id: string;
  name: string;
  isAdmin: boolean;
}

export async function listUserSummaries(db: DB): Promise<MemberSummary[]> {
  return await db
    .select({ id: users.id, name: users.name, isAdmin: users.isAdmin })
    .from(users)
    .orderBy(users.name)
    .all();
}

export async function updateUserName(db: DB, id: string, name: string): Promise<UserRow> {
  const trimmed = normalizeName(name);
  const duplicate = await findUserByName(db, trimmed);
  if (duplicate && duplicate.id !== id) {
    throw new BadRequestError("That name is already in the group.");
  }
  const updated = await db.update(users).set({ name: trimmed }).where(eq(users.id, id)).returning().get();
  if (!updated) throw new Error("User not found.");
  return updated;
}

export async function incrementSessionVersion(db: DB, userId: string): Promise<void> {
  // Guarded RETURNING instead of RunResult.changes: on the D1 driver the run
  // result carries its count in `meta.changes` (not `.changes`), so the old
  // check would have misbehaved in production. An empty RETURNING result means
  // zero rows were updated — the user does not exist — exactly the condition
  // the old check guarded, with the same error.
  const updated = await db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(eq(users.id, userId))
    .returning({ id: users.id })
    .all();
  if (updated.length !== 1) throw new Error("User not found.");
}

export async function computeUnspentPoints(db: DB, userId: string): Promise<number> {
  return await getUnspentPoints(db, userId);
}
