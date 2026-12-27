import { getRequestIP } from "@tanstack/react-start/server";
import {
  GAME_CREATE_RATE_LIMIT,
  INVITE_CREATE_RATE_LIMIT,
  INVITE_LOOKUP_RATE_LIMIT,
  JOIN_RATE_LIMIT,
  RAWG_SEARCH_RATE_LIMIT,
} from "../lib/config.ts";
import { TokenBucketRateLimiter } from "../lib/rateLimit.ts";
import type { RateLimitResult } from "../lib/rateLimit.ts";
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

export function enforcePublicRateLimit(
  limiter: TokenBucketRateLimiter,
  scope: string,
): void {
  let ip: string | undefined;
  try {
    ip = getRequestIP() ?? undefined;
  } catch {
    throw new BadRequestError("Could not determine your client address.");
  }
  if (!ip) throw new BadRequestError("Could not determine your client address.");
  enforce(limiter, `${scope}:${ip}`);
}

export function enforceUserRateLimit(
  limiter: TokenBucketRateLimiter,
  scope: string,
  userId: string,
): void {
  enforce(limiter, `${scope}:${userId}`);
}
