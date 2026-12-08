import type { Redis } from 'ioredis';
import type { Logger } from './logger.js';

// Sliding-window log in a sorted set: drop expired entries, count, add if under the limit.
// One atomic round trip per check (important on Upstash, which bills per command).
const SLIDING_WINDOW = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  return {0, tonumber(oldest[2]) + window - now}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, 0}
`;

export interface RateLimitRule {
  /** Stable name, part of the Redis key. */
  name: string;
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterMs: number;
}

export class RateLimiter {
  private sequence = 0;

  constructor(
    private readonly redis: Redis,
    private readonly logger: Logger,
  ) {}

  async consume(rule: RateLimitRule, subject: string): Promise<RateLimitResult> {
    const now = Date.now();
    const member = `${now}:${process.pid}:${this.sequence++}`;
    try {
      const [allowed, retryAfterMs] = (await this.redis.eval(
        SLIDING_WINDOW,
        1,
        `rl:${rule.name}:${subject}`,
        now,
        rule.windowMs,
        rule.limit,
        member,
      )) as [number, number];
      return { allowed: allowed === 1, retryAfterMs: Math.max(0, retryAfterMs) };
    } catch (error) {
      // Fail open: a Redis outage must not lock every user out. Hashing cost and
      // per-account checks still slow brute force down.
      this.logger.warn(
        { err: error, rule: rule.name },
        'rate limiter unavailable; allowing request',
      );
      return { allowed: true, retryAfterMs: 0 };
    }
  }
}
