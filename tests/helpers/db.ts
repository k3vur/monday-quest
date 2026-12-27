import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { runMigrations } from "../../src/server/db/migrate.ts";
import type { DB } from "../../src/server/db/client.ts";
import * as schema from "../../src/server/db/schema.ts";

export function createTestDb(): DB {
  const sqlite = new Database(":memory:");
  const db = drizzle(sqlite, { schema });
  runMigrations(db as unknown as DB);
  return db as unknown as DB;
}
