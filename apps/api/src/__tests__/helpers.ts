import { pino } from 'pino';
import { createApp } from '../app.js';
import { loadEnv } from '../config/env.js';
import { HealthService, type DependencyCheck } from '../modules/health/health.service.js';

export const testEnv = loadEnv({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/test',
  REDIS_URL: 'redis://localhost:6379',
  FRONTEND_URL: 'http://localhost:3000',
  CORS_ORIGINS: 'https://preview.zevora.test',
  APP_VERSION: '1.2.3',
});

export function buildTestApp(checks: DependencyCheck[] = []) {
  const health = new HealthService(checks, testEnv.APP_VERSION);
  const app = createApp({ env: testEnv, logger: pino({ level: 'silent' }), health });
  return { app, health };
}
