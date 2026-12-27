import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema.ts";
import type { DB } from "./client.ts";
import { getWorkersEnv } from "./platform.ts";

// D1 migrations are applied via wrangler at deploy time; there are no pragmas
// and no auto-migrations on this path.
export function createD1Db(): DB {
  return drizzle(getWorkersEnv().DB, { schema }) as DB;
}
