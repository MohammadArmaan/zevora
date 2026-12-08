/**
 * Integration test against real Postgres + Redis (docker compose locally, service containers in CI).
 * Skipped when TEST_INTEGRATION is not set so `pnpm test` works without infrastructure.
 */
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadEnv } from '../config/env.js';
import { createContainer, type Container } from '../container.js';

describe.skipIf(!process.env.TEST_INTEGRATION)('readiness against real infrastructure', () => {
  let container: Container | undefined;

  afterAll(async () => {
    await container?.dispose();
  });

  it('reports database and redis as up', async () => {
    container = createContainer(loadEnv({ ...process.env, NODE_ENV: 'test', LOG_LEVEL: 'silent' }));
    const res = await request(createApp(container)).get('/health/ready').expect(200);
    expect(res.body.checks.database.status).toBe('up');
    expect(res.body.checks.redis.status).toBe('up');
  });

  it('has applied the identity migration', async () => {
    const tables = await container!.prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`;
    expect(tables.map((t) => t.table_name)).toEqual(
      expect.arrayContaining(['users', 'auth_sessions', 'devices', 'audit_logs']),
    );
  });
});
