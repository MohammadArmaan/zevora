import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp } from './__tests__/helpers.js';

describe('app', () => {
  const { app } = buildTestApp();

  it('returns the documented error envelope for unknown routes', async () => {
    const res = await request(app).get('/api/v1/nope').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
  });

  it('echoes a well-formed X-Request-Id and replaces a malformed one', async () => {
    const good = await request(app).get('/health/live').set('X-Request-Id', 'req-12345678');
    expect(good.headers['x-request-id']).toBe('req-12345678');
    const bad = await request(app).get('/health/live').set('X-Request-Id', '<script>');
    expect(bad.headers['x-request-id']).not.toBe('<script>');
  });

  it('rejects malformed JSON with VALIDATION_FAILED', async () => {
    const res = await request(app)
      .post('/api/v1/anything')
      .set('Content-Type', 'application/json')
      .send('{"broken":')
      .expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('allows configured origins and refuses others', async () => {
    const allowed = await request(app).get('/health/live').set('Origin', 'http://localhost:3000');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const preview = await request(app)
      .get('/health/live')
      .set('Origin', 'https://preview.zevora.test');
    expect(preview.headers['access-control-allow-origin']).toBe('https://preview.zevora.test');

    const evil = await request(app).get('/health/live').set('Origin', 'https://evil.test');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('sets security headers and hides the framework', async () => {
    const res = await request(app).get('/health/live');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
