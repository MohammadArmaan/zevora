/**
 * Readiness against real Postgres + Redis (docker compose locally, service containers
 * in CI). Uses the integration context, which refuses non-local hosts.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

describe.skipIf(!integrationEnabled)('readiness against real infrastructure', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  afterAll(async () => {
    await ctx?.close();
  });

  it('reports database and redis as up', async () => {
    const res = await request(ctx.app).get('/health/ready').expect(200);
    expect(res.body.checks.database.status).toBe('up');
    expect(res.body.checks.redis.status).toBe('up');
  });

  it('has applied every migration', async () => {
    const tables = await ctx.container.prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`;
    expect(tables.map((t) => t.table_name)).toEqual(
      expect.arrayContaining([
        'users',
        'user_profiles',
        'auth_sessions',
        'devices',
        'oauth_accounts',
        'verification_tokens',
        'audit_logs',
        'media_assets',
      ]),
    );
  });
});
