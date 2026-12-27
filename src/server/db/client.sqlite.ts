import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "../../lib/config.ts";
import * as schema from "./schema.ts";
import { runMigrations } from "./migrate.ts";
import type { DB } from "./client.ts";

let sqliteInstance: Database.Database | null = null;

export function createSqliteDb(): DB {
  const dir = dataDir();
  mkdirSync(dir, { recursive: true });
  const sqlite = new Database(join(dir, "app.db"));
  try {
    sqlite.pragma("journal_mode = WAL");
    const instance: BetterSQLite3Database<typeof schema> = drizzle(sqlite, { schema });
    runMigrations(instance as unknown as DB);
    sqliteInstance = sqlite;
    return instance as unknown as DB;
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

export function closeSqliteDb(): void {
  if (sqliteInstance) {
    sqliteInstance.close();
    sqliteInstance = null;
  }
}
