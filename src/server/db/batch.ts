import type { BatchItem } from "drizzle-orm/batch";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "./schema.ts";
import type { DB } from "./client.ts";
import { dbDriver } from "./platform.ts";

interface SqliteBatchPreparedQuery {
  executeMethod: "run" | "all" | "get";
  run: () => unknown;
  all: () => unknown;
  get: () => unknown;
}

// Raw SQL fragments are intentionally not supported as batch items: on sqlite
// `db.run(sql`...`)` executes eagerly and returns a driver RunResult (not a
// lazy Drizzle query builder), while on D1 it returns a SQLiteRaw whose
// parameterized form does not carry the `.stmt` D1's batch() expects. Use
// table builders (insert/update/delete) in batches instead.

export async function runBatch(
  db: DB,
  statements: BatchItem<"sqlite">[],
): Promise<void> {
  if (dbDriver() === "d1") {
    await (db as unknown as DrizzleD1Database<typeof schema>).batch(
      statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]],
    );
    return;
  }

  const sqliteDb = db as unknown as BetterSQLite3Database<typeof schema>;
  sqliteDb.transaction(
    () => {
      for (const statement of statements) {
        const prepared = (
          statement as unknown as {
            _prepare: () => SqliteBatchPreparedQuery;
          }
        )._prepare();
        switch (prepared.executeMethod) {
          case "run":
            prepared.run();
            break;
          case "all":
            prepared.all();
            break;
          case "get":
            prepared.get();
            break;
        }
      }
    },
    { behavior: "immediate" },
  );
}
