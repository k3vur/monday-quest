import { getRequestHeader, getRequestIP } from "@tanstack/react-start/server";
import { sql } from "drizzle-orm";
import {
  GAME_CREATE_RATE_LIMIT,
  INVITE_CREATE_RATE_LIMIT,
  INVITE_LOOKUP_RATE_LIMIT,
  JOIN_RATE_LIMIT,
  RAWG_SEARCH_RATE_LIMIT,
} from "../lib/config.ts";
import {
  fixedWindowConfigFrom,
  fixedWindowRetryAfterSeconds,
  fixedWindowStart,
  TokenBucketRateLimiter,
} from "../lib/rateLimit.ts";
import type { FixedWindowConfig, RateLimitResult } from "../lib/rateLimit.ts";
import { dbDriver } from "./db/platform.ts";
import { getDb } from "./db/client.ts";
import type { DB } from "./db/client.ts";
import { rateWindows } from "./db/schema.ts";
import { BadRequestError } from "./errors.ts";
import { CLIENT_ERROR_HEADER } from "../lib/errors.ts";

export class RateLimitError extends Response {
  readonly retryAfterSeconds: number;
  readonly message: string;

  constructor(retryAfterSeconds: number) {
    const message = `Too many attempts. Try again in ${retryAfterSeconds} seconds.`;
    super(message, {
      status: 429,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Retry-After": String(retryAfterSeconds),
        [CLIENT_ERROR_HEADER]: encodeURIComponent(message),
      },
    });
    this.retryAfterSeconds = retryAfterSeconds;
    this.message = message;
  }
}

export const joinRateLimiter = new TokenBucketRateLimiter(JOIN_RATE_LIMIT);
export const inviteLookupRateLimiter = new TokenBucketRateLimiter(INVITE_LOOKUP_RATE_LIMIT);
export const inviteCreateRateLimiter = new TokenBucketRateLimiter(INVITE_CREATE_RATE_LIMIT);
export const rawgSearchRateLimiter = new TokenBucketRateLimiter(RAWG_SEARCH_RATE_LIMIT);
export const gameCreateRateLimiter = new TokenBucketRateLimiter(GAME_CREATE_RATE_LIMIT);

function enforce(limiter: TokenBucketRateLimiter, key: string): void {
  const result: RateLimitResult = limiter.consume(key);
  if (!result.allowed) throw new RateLimitError(result.retryAfterSeconds);
}

// Per-isolate client address resolution. On the sqlite driver the loopback-only
// TRUST_PROXY handling (via Nitro entry.ts) decides whether X-Forwarded-For is
// honored through getRequestIP(). On the d1 driver Cloudflare always sets
// CF-Connecting-IP on proxied requests while getRequestIP() has no Cloudflare
// support, so that header is preferred there.
function publicClientIp(): string {
  let ip: string | undefined;
  try {
    if (dbDriver() === "d1") {
      const cfIp = getRequestHeader("CF-Connecting-IP");
      if (cfIp) ip = cfIp.trim();
    }
    if (!ip) ip = getRequestIP() ?? undefined;
  } catch {
    throw new BadRequestError("Could not determine your client address.");
  }
  if (!ip) throw new BadRequestError("Could not determine your client address.");
  return ip;
}

// Durable fixed window backed by the rate_windows table (migration 0004). One
// atomic upsert per check: the RETURNING count is the post-increment value, so
// concurrent isolates serialize on the row's primary key and every caller sees
// its own increment applied exactly once. Exported for unit tests (the sqlite
// driver never selects this backend in enforcePublicRateLimit).
export async function consumeFixedWindow(
  db: DB,
  bucket: string,
  key: string,
  config: FixedWindowConfig,
  nowMs: number,
): Promise<RateLimitResult> {
  const windowStart = fixedWindowStart(nowMs, config.windowMs);
  const rows = await db
    .insert(rateWindows)
    .values({ bucket, key, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: [rateWindows.bucket, rateWindows.key, rateWindows.windowStart],
      set: { count: sql`${rateWindows.count} + 1` },
    })
    .returning({ count: rateWindows.count })
    .all();

  const count = rows[0]?.count ?? 0;

  // When this check opened a fresh window for the key, opportunistically drop
  // this bucket's rows from older windows so the table cannot grow without
  // bound. Rows of other keys/windows are never touched.
  if (count <= 1) {
    await db
      .delete(rateWindows)
      .where(sql`${rateWindows.bucket} = ${bucket} AND ${rateWindows.windowStart} < ${windowStart}`)
      .run();
  }

  if (count <= config.capacity) return { allowed: true, retryAfterSeconds: 0 };
  return { allowed: false, retryAfterSeconds: fixedWindowRetryAfterSeconds(nowMs, config.windowMs) };
}

// Public (Tier 1) limiter. On sqlite this stays the per-process token bucket
// (fast, deterministic tests; the deployment is one process). On d1 it is the
// durable fixed window in rate_windows, because per-isolate in-memory limits
// multiply across warm Workers isolates. Capacities always come from
// src/lib/config.ts via the shared limiter constants — never hardcoded here.
export async function enforcePublicRateLimit(
  limiter: TokenBucketRateLimiter,
  scope: string,
): Promise<void> {
  const ip = publicClientIp();
  if (dbDriver() === "d1") {
    const result = await consumeFixedWindow(
      getDb(),
      scope,
      ip,
      fixedWindowConfigFrom(limiter.limitConfig),
      Date.now(),
    );
    if (!result.allowed) throw new RateLimitError(result.retryAfterSeconds);
    return;
  }
  enforce(limiter, `${scope}:${ip}`);
}

// Member-facing (Tier 2) limiter: deliberately sync and in-memory. On Workers
// it is per-isolate — acceptable, because members are assumed benevolent and
// this is defense-in-depth, not the Tier-1 external boundary.
export function enforceUserRateLimit(
  limiter: TokenBucketRateLimiter,
  scope: string,
  userId: string,
): void {
  enforce(limiter, `${scope}:${userId}`);
}
