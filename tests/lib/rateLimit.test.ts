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
    expect(error.headers.get("x-games-backlog-error")).toBe(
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
