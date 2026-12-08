import { describe, expect, it } from 'vitest';
import { TEST_PRIVATE_KEY, TEST_PUBLIC_KEY } from '../__tests__/env.js';
import { allowedOrigins, loadEnv } from './env.js';

const base = {
  JWT_PRIVATE_KEY: TEST_PRIVATE_KEY,
  JWT_PUBLIC_KEY: TEST_PUBLIC_KEY,
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  FRONTEND_URL: 'http://localhost:3000/',
};

describe('loadEnv', () => {
  it('applies defaults', () => {
    const env = loadEnv(base);
    expect(env.PORT).toBe(4000);
    expect(env.RUN_WORKER_IN_PROCESS).toBe(false);
    expect(env.KEEPALIVE_URL).toBeUndefined();
  });

  it('parses booleans and comma lists', () => {
    const env = loadEnv({
      ...base,
      RUN_WORKER_IN_PROCESS: 'true',
      CORS_ORIGINS: 'https://a.test, https://b.test,',
    });
    expect(env.RUN_WORKER_IN_PROCESS).toBe(true);
    expect(env.CORS_ORIGINS).toEqual(['https://a.test', 'https://b.test']);
  });

  it('fails fast with a readable message when required values are missing', () => {
    expect(() => loadEnv({ FRONTEND_URL: 'http://localhost:3000' })).toThrow(/DATABASE_URL/);
  });

  it('rejects keep-alive intervals that would hammer the service', () => {
    expect(() => loadEnv({ ...base, KEEPALIVE_INTERVAL_MS: '1000' })).toThrow(
      /KEEPALIVE_INTERVAL_MS/,
    );
  });
});

describe('allowedOrigins', () => {
  it('normalises FRONTEND_URL to an origin and de-duplicates', () => {
    const env = loadEnv({ ...base, CORS_ORIGINS: 'http://localhost:3000,https://x.test' });
    expect(allowedOrigins(env)).toEqual(['http://localhost:3000', 'https://x.test']);
  });
});

describe('blank values from .env templates', () => {
  it('treats KEEPALIVE_URL= as unset instead of an invalid URL', () => {
    const env = loadEnv({ ...base, KEEPALIVE_URL: '' });
    expect(env.KEEPALIVE_URL).toBeUndefined();
  });
});

describe('PEM keys', () => {
  it('accepts keys stored on one line with escaped newlines', () => {
    const env = loadEnv({ ...base, JWT_PRIVATE_KEY: TEST_PRIVATE_KEY.replace(/\n/g, '\\n') });
    expect(env.JWT_PRIVATE_KEY).toBe(TEST_PRIVATE_KEY.trim());
  });
});
