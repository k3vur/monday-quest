import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "../../lib/config.ts";
import * as schema from "./schema.ts";
import { runMigrations } from "./migrate.ts";

export type DB = BetterSQLite3Database<typeof schema>;

let dbInstance: DB | null = null;
let sqliteInstance: Database.Database | null = null;

export function getDb(): DB {
  if (dbInstance) return dbInstance;
  const dir = dataDir();
  mkdirSync(dir, { recursive: true });
  const sqlite = new Database(join(dir, "app.db"));
  try {
    sqlite.pragma("journal_mode = WAL");
    const instance = drizzle(sqlite, { schema });
    runMigrations(instance);
    sqliteInstance = sqlite;
    dbInstance = instance;
    return instance;
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

export function closeDb(): void {
  if (sqliteInstance) {
    sqliteInstance.close();
    sqliteInstance = null;
  }
  dbInstance = null;
}
