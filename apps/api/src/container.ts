import { createPrismaClient, type PrismaClient } from '@zevora/db';
import type { Redis } from 'ioredis';
import { loadEnv, type Env } from './config/env.js';
import { createLogger, type Logger } from './infra/logger.js';
import { createRedis } from './infra/redis.js';
import { HealthService } from './modules/health/health.service.js';

export interface Container {
  env: Env;
  logger: Logger;
  prisma: PrismaClient;
  redis: Redis;
  health: HealthService;
  dispose: () => Promise<void>;
}

/**
 * Explicit dependency composition (no DI framework). Every long-lived resource is created
 * here exactly once and released by `dispose()`.
 */
export function createContainer(env: Env = loadEnv()): Container {
  const logger = createLogger(env);
  const prisma = createPrismaClient({
    connectionString: env.DATABASE_URL,
    maxConnections: env.DB_POOL_MAX,
  });
  const redis = createRedis(env.REDIS_URL, 'cache', logger);

  const health = new HealthService(
    [
      { name: 'database', check: () => prisma.$queryRaw`SELECT 1` },
      { name: 'redis', check: () => redis.ping() },
    ],
    env.APP_VERSION,
  );

  return {
    env,
    logger,
    prisma,
    redis,
    health,
    dispose: async () => {
      await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    },
  };
}
