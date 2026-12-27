import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type { DB } from "./client.ts";
import type * as schema from "./schema.ts";

export function migrationsFolder(): string {
  const fromCwd = resolve(process.cwd(), "drizzle");
  if (existsSync(join(fromCwd, "meta", "_journal.json"))) return fromCwd;
  const fromModule = fileURLToPath(new URL("../../../drizzle", import.meta.url));
  if (existsSync(join(fromModule, "meta", "_journal.json"))) return fromModule;
  return fromCwd;
}

export function runMigrations(db: DB, folder: string = migrationsFolder()): void {
  // Migrations are sqlite-only; this path is never taken on the D1 driver.
  migrate(db as unknown as BetterSQLite3Database<typeof schema>, { migrationsFolder: folder });
}
