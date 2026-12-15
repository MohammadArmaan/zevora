import { generateKeyPairSync } from 'node:crypto';
import { loadEnv, type Env } from '../config/env.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
export const TEST_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
export const TEST_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'pem' }).toString();
export const TEST_PROXY_SECRET = 'test-proxy-secret-test-proxy-secret-0123';

export function makeTestEnv(overrides: Record<string, string> = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: 'postgresql://user:pass@localhost:5433/test',
    REDIS_URL: 'redis://localhost:6379/1',
    FRONTEND_URL: 'http://localhost:3000',
    CORS_ORIGINS: 'https://preview.zevora.test',
    APP_VERSION: '1.2.3',
    JWT_PRIVATE_KEY: TEST_PRIVATE_KEY,
    JWT_PUBLIC_KEY: TEST_PUBLIC_KEY,
    PROXY_SHARED_SECRET: TEST_PROXY_SECRET,
    // Tests run with encryption on, so every feature is exercised against encrypted rows.
    MESSAGE_ENCRYPTION_KEYS: `t1:${Buffer.alloc(32, 7).toString('base64')}`,
    ...overrides,
  });
}
