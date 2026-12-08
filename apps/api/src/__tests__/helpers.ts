import { pino } from 'pino';
import { createApp } from '../app.js';
import { allowedOrigins } from '../config/env.js';
import { HealthService, type DependencyCheck } from '../modules/health/health.service.js';
import { makeTestEnv } from './env.js';

export const testEnv = makeTestEnv();

/** App without database-backed modules: for middleware / health tests. */
export function buildTestApp(checks: DependencyCheck[] = []) {
  const health = new HealthService(checks, testEnv.APP_VERSION);
  const app = createApp({
    env: testEnv,
    logger: pino({ level: 'silent' }),
    health,
    allowedOrigins: allowedOrigins(testEnv),
  });
  return { app, health };
}
