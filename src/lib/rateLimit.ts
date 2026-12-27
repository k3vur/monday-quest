export interface RateLimitConfig {
  capacity: number;
  refillPerSecond: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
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
