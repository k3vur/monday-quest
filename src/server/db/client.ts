import type { DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "./schema.ts";
import { createD1Db } from "./client.d1.ts";
import { createSqliteDb, closeSqliteDb } from "./client.sqlite.ts";

export type DB = DrizzleD1Database<typeof schema>;

// Vite `define` will inline `process.env.DB_DRIVER` in the workers build so
// Rollup dead-code-eliminates the unused driver module (and its
// better-sqlite3 native import). Keep this check a plain top-level literal
// comparison — do not hide it behind a helper.
const isD1 = process.env.DB_DRIVER === "d1";

let dbInstance: DB | null = null;

export function getDb(): DB {
  if (dbInstance) return dbInstance;
  return (dbInstance = isD1 ? createD1Db() : createSqliteDb());
}

export function closeDb(): void {
  closeSqliteDb();
  dbInstance = null;
}
