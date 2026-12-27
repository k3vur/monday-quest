export interface RateLimitConfig {
  capacity: number;
  refillPerSecond: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

// Fixed-window parameters for the durable (D1) public limiter.
export interface FixedWindowConfig {
  capacity: number;
  windowMs: number;
}

// The fixed window grants `capacity` requests per window, with the window
// length equal to one full bucket refill (capacity / refillPerSecond). That
// matches the token bucket's steady-state rate exactly; the only difference is
// the classic fixed-window boundary effect (a burst can straddle two windows),
// which is the accepted trade-off for limits that are durable across isolates.
export function fixedWindowConfigFrom(config: RateLimitConfig): FixedWindowConfig {
  if (config.capacity <= 0 || config.refillPerSecond <= 0) {
    throw new Error("Rate limit configuration must be positive.");
  }
  return {
    capacity: config.capacity,
    windowMs: Math.max(1, Math.round((config.capacity / config.refillPerSecond) * 1000)),
  };
}

// Epoch-ms start of the fixed window containing nowMs.
export function fixedWindowStart(nowMs: number, windowMs: number): number {
  return Math.floor(nowMs / windowMs) * windowMs;
}

// Whole seconds until the current fixed window ends (at least 1), used for the
// Retry-After header.
export function fixedWindowRetryAfterSeconds(nowMs: number, windowMs: number): number {
  const windowEnd = fixedWindowStart(nowMs, windowMs) + windowMs;
  return Math.max(1, Math.ceil((windowEnd - nowMs) / 1000));
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

export class TokenBucketRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly config: RateLimitConfig,
    private readonly now: () => number = () => Date.now(),
    private readonly maxEntries = 10_000,
  ) {
    if (config.capacity <= 0 || config.refillPerSecond <= 0 || maxEntries <= 0) {
      throw new Error("Rate limit configuration must be positive.");
    }
  }

  get bucketCount(): number {
    return this.buckets.size;
  }

  // Read-only view of the limiter constants (used by the durable D1 limiter,
  // which reuses the same config.ts capacities).
  get limitConfig(): RateLimitConfig {
    return this.config;
  }

  consume(key: string): RateLimitResult {
    const now = this.now();
    this.prune(now);
    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= this.maxEntries) {
        return { allowed: false, retryAfterSeconds: this.capacityRetryAfter(now) };
      }
      bucket = { tokens: this.config.capacity, updatedAt: now };
    }
    const elapsedSeconds = Math.max(0, now - bucket.updatedAt) / 1000;
    bucket.tokens = Math.min(
      this.config.capacity,
      bucket.tokens + elapsedSeconds * this.config.refillPerSecond,
    );
    bucket.updatedAt = now;

    if (bucket.tokens < 1) {
      this.buckets.set(key, bucket);
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((1 - bucket.tokens) / this.config.refillPerSecond),
        ),
      };
    }

    bucket.tokens -= 1;
    this.buckets.set(key, bucket);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  private prune(now: number): void {
    if (this.buckets.size < this.maxEntries) return;
    const fullRefillMs = (this.config.capacity / this.config.refillPerSecond) * 1000;
    for (const [key, bucket] of this.buckets) {
      if (now - bucket.updatedAt >= fullRefillMs) this.buckets.delete(key);
    }
  }

  private capacityRetryAfter(now: number): number {
    const fullRefillMs = (this.config.capacity / this.config.refillPerSecond) * 1000;
    let earliest = Number.POSITIVE_INFINITY;
    for (const bucket of this.buckets.values()) {
      earliest = Math.min(earliest, bucket.updatedAt + fullRefillMs - now);
    }
    return Number.isFinite(earliest) ? Math.max(1, Math.ceil(earliest / 1000)) : 1;
  }
}
