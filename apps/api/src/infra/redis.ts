import { Redis, type RedisOptions } from 'ioredis';
import type { Logger } from './logger.js';

export type RedisPurpose = 'cache' | 'queue' | 'pubsub';

/**
 * Creates an ioredis connection. Upstash requires TLS (`rediss://`), which ioredis
 * derives from the URL scheme.
 *
 * - `queue` connections must use `maxRetriesPerRequest: null` (BullMQ requirement).
 * - `cache` connections fail fast so a Redis outage degrades features instead of hanging requests.
 */
export function createRedis(url: string, purpose: RedisPurpose, logger: Logger): Redis {
  const options: RedisOptions = {
    connectionName: `zevora-${purpose}`,
    maxRetriesPerRequest: purpose === 'cache' ? 2 : null,
    enableReadyCheck: true,
    lazyConnect: false,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
  };
  const client = new Redis(url, options);
  const log = logger.child({ component: 'redis', purpose });
  client.on('error', (error: Error) => log.warn({ err: error }, 'redis connection error'));
  client.on('ready', () => log.info('redis ready'));
  return client;
}
