import { eq } from "drizzle-orm";
import { users } from "../db/schema.ts";
import type { DB } from "../db/client.ts";
import { getUnspentPoints } from "../voting/rounds.ts";

export type UserRow = typeof users.$inferSelect;

export function normalizeName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new Error("Please pick a name.");
  if (trimmed.length > 40) throw new Error("Name must be 40 characters or fewer.");
  return trimmed;
}

export function getUserById(db: DB, id: string): UserRow | null {
  return db.select().from(users).where(eq(users.id, id)).get() ?? null;
}

export function updateUserName(db: DB, id: string, name: string): UserRow {
  const trimmed = normalizeName(name);
  const updated = db.update(users).set({ name: trimmed }).where(eq(users.id, id)).returning().get();
  if (!updated) throw new Error("User not found.");
  return updated;
}

export function computeUnspentPoints(db: DB, userId: string): number {
  return getUnspentPoints(db, userId);
}
