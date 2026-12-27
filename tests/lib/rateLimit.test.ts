import { describe, expect, it } from "vitest";
import { TokenBucketRateLimiter } from "../../src/lib/rateLimit";
import { RateLimitError } from "../../src/server/rateLimit";

describe("RateLimitError", () => {
  it("is an HTTP 429 response with Retry-After and a client-readable message", async () => {
    const error = new RateLimitError(7);
    expect(error).toBeInstanceOf(Response);
    expect(error.status).toBe(429);
    expect(error.retryAfterSeconds).toBe(7);
    expect(error.headers.get("Retry-After")).toBe("7");
    expect(error.headers.get("x-mondayquest-error")).toBe(
      encodeURIComponent("Too many attempts. Try again in 7 seconds."),
    );
    expect(await error.text()).toBe("Too many attempts. Try again in 7 seconds.");
  });
});

describe("TokenBucketRateLimiter", () => {
  it("allows a burst and rejects requests until the bucket refills", () => {
    let now = 0;
    const limiter = new TokenBucketRateLimiter(
      { capacity: 2, refillPerSecond: 1 },
      () => now,
    );

    expect(limiter.consume("ip").allowed).toBe(true);
    expect(limiter.consume("ip").allowed).toBe(true);
    const limited = limiter.consume("ip");
    expect(limited.allowed).toBe(false);
    expect(limited.retryAfterSeconds).toBe(1);

    now = 1000;
    expect(limiter.consume("ip").allowed).toBe(true);
    expect(limiter.consume("ip").allowed).toBe(false);
  });

  it("tracks keys independently and caps tokens at capacity", () => {
    let now = 0;
    const limiter = new TokenBucketRateLimiter(
      { capacity: 1, refillPerSecond: 1 },
      () => now,
    );

    expect(limiter.consume("a").allowed).toBe(true);
    expect(limiter.consume("b").allowed).toBe(true);
    expect(limiter.consume("a").allowed).toBe(false);

    now = 60_000;
    expect(limiter.consume("a").allowed).toBe(true);
    expect(limiter.consume("a").allowed).toBe(false);
  });

  it("bounds stored buckets and prunes fully refilled entries", () => {
    let now = 0;
    const limiter = new TokenBucketRateLimiter(
      { capacity: 1, refillPerSecond: 1 },
      () => now,
      2,
    );

    limiter.consume("a");
    limiter.consume("b");
    now = 1000;
    limiter.consume("c");
    now = 2000;
    limiter.consume("d");

    expect(limiter.bucketCount).toBeLessThanOrEqual(2);
    expect(limiter.consume("a").allowed).toBe(true);
    expect(limiter.bucketCount).toBeLessThanOrEqual(2);
  });

  it("rejects new keys at capacity without evicting and resetting existing keys", () => {
    let now = 0;
    const limiter = new TokenBucketRateLimiter(
      { capacity: 1, refillPerSecond: 1 },
      () => now,
      2,
    );
    expect(limiter.consume("a").allowed).toBe(true);
    expect(limiter.consume("b").allowed).toBe(true);
    expect(limiter.consume("a").allowed).toBe(false);

    now = 100;
    const saturated = limiter.consume("c");
    expect(saturated.allowed).toBe(false);
    expect(saturated.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(limiter.bucketCount).toBe(2);
    expect(limiter.consume("a").allowed).toBe(false);
    expect(limiter.consume("b").allowed).toBe(false);

    now = 1100;
    expect(limiter.consume("c").allowed).toBe(true);
    expect(limiter.bucketCount).toBeLessThanOrEqual(2);
  });

  it("rejects invalid configuration", () => {
    expect(() => new TokenBucketRateLimiter({ capacity: 0, refillPerSecond: 1 })).toThrow(
      /positive/,
    );
    expect(() => new TokenBucketRateLimiter({ capacity: 1, refillPerSecond: 0 })).toThrow(
      /positive/,
    );
  });
});

import { createTestDb } from "../helpers/db";
import { rateWindows } from "../../src/server/db/schema";
import {
  consumeFixedWindow,
} from "../../src/server/rateLimit";
import {
  fixedWindowConfigFrom,
  fixedWindowRetryAfterSeconds,
  fixedWindowStart,
} from "../../src/lib/rateLimit";

describe("fixed window math (d1 public limiter)", () => {
  it("derives the window length as one full bucket refill from config.ts limits", () => {
    expect(fixedWindowConfigFrom({ capacity: 10, refillPerSecond: 1 / 60 })).toEqual({
      capacity: 10,
      windowMs: 600_000,
    });
    expect(fixedWindowConfigFrom({ capacity: 60, refillPerSecond: 1 })).toEqual({
      capacity: 60,
      windowMs: 60_000,
    });
  });

  it("floors the window start to the window boundary", () => {
    expect(fixedWindowStart(0, 60_000)).toBe(0);
    expect(fixedWindowStart(59_999, 60_000)).toBe(0);
    expect(fixedWindowStart(60_000, 60_000)).toBe(60_000);
    expect(fixedWindowStart(175_000_123_456, 60_000)).toBe(175_000_080_000);
  });

  it("computes Retry-After from the window remainder, at least one second", () => {
    expect(fixedWindowRetryAfterSeconds(0, 60_000)).toBe(60);
    expect(fixedWindowRetryAfterSeconds(61_000, 60_000)).toBe(59);
    expect(fixedWindowRetryAfterSeconds(119_999, 60_000)).toBe(1);
    expect(fixedWindowRetryAfterSeconds(120_000, 60_000)).toBe(60);
  });
});

describe("consumeFixedWindow (durable rate_windows backend)", () => {
  const config = { capacity: 2, windowMs: 60_000 };
  const t0 = 1_767_000_000_000;

  it("allows up to capacity requests then rejects until the next window", async () => {
    const db = createTestDb();

    expect(await consumeFixedWindow(db, "join", "ip", config, t0)).toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
    expect(await consumeFixedWindow(db, "join", "ip", config, t0 + 1)).toEqual({
      allowed: true,
      retryAfterSeconds: 0,
    });
    const limited = await consumeFixedWindow(db, "join", "ip", config, t0 + 2);
    expect(limited.allowed).toBe(false);
    // 59,998 ms remain in the window -> ceil to 60 whole seconds.
    expect(limited.retryAfterSeconds).toBe(60);

    // A different key is tracked independently.
    expect((await consumeFixedWindow(db, "join", "other", config, t0)).allowed).toBe(true);
  });

  it("resets the count when the next window starts and prunes stale rows", async () => {
    const db = createTestDb();
    expect((await consumeFixedWindow(db, "join", "ip", config, t0)).allowed).toBe(true);

    // Same window, next day boundary not crossed: still limited after capacity.
    await consumeFixedWindow(db, "join", "ip", config, t0 + 1);
    expect((await consumeFixedWindow(db, "join", "ip", config, t0 + 2)).allowed).toBe(false);

    // New window: allowed again, and the previous window's rows are pruned.
    const nextWindow = t0 + 60_000;
    expect((await consumeFixedWindow(db, "join", "ip", config, nextWindow)).allowed).toBe(true);

    const rows = await db.select().from(rateWindows).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ bucket: "join", key: "ip", windowStart: nextWindow, count: 1 });
  });

  it("rejects capacity 0 configuration", () => {
    expect(() => fixedWindowConfigFrom({ capacity: 0, refillPerSecond: 1 })).toThrow(/positive/);
  });
});
