import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp } from '../../__tests__/helpers.js';

const up = { name: 'database', check: () => Promise.resolve() };
const down = { name: 'redis', check: () => Promise.reject(new Error('ECONNREFUSED')) };

describe('GET /health/live', () => {
  it('returns ok without touching dependencies', async () => {
    const { app } = buildTestApp([down]);
    const res = await request(app).get('/health/live').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', version: '1.2.3' });
    expect(res.headers['cache-control']).toBe('no-store');
  });
});

describe('GET /health/ready', () => {
  it('is 200 when every dependency is up', async () => {
    const { app } = buildTestApp([up]);
    const res = await request(app).get('/health/ready').expect(200);
    expect(res.body.status).toBe('ready');
    expect(res.body.checks.database.status).toBe('up');
  });

  it('is 503 and names the failing dependency', async () => {
    const { app } = buildTestApp([up, down]);
    const res = await request(app).get('/health/ready').expect(503);
    expect(res.body.checks.redis).toEqual({ status: 'down', error: 'ECONNREFUSED' });
  });

  it('is 503 once shutdown has started, so traffic drains', async () => {
    const { app, health } = buildTestApp([up]);
    health.markShuttingDown();
    const res = await request(app).get('/health/ready').expect(503);
    expect(res.body.checks.process.status).toBe('down');
  });
});
