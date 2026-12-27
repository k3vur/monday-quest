import type { D1Database, R2Bucket } from "@cloudflare/workers-types";

export type DbDriver = "sqlite" | "d1";

export function dbDriver(): DbDriver {
  return process.env.DB_DRIVER === "d1" ? "d1" : "sqlite";
}

export interface WorkersEnv {
  DB: D1Database;
  MEDIA?: R2Bucket;
}

export function getWorkersEnv(): WorkersEnv {
  const env = (globalThis as { __env__?: WorkersEnv }).__env__;
  if (!env) {
    throw new Error("D1 binding unavailable: no request context / __env__ not set");
  }
  return env;
}
