import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run the real web app + API against LOCAL services only
 * (docker compose: Postgres db `zevora_e2e`, Redis db 2, Mailpit, RustFS (S3-compatible)).
 * They never touch Neon, Upstash, the real bucket or real email.
 *
 *   pnpm infra:up && pnpm --filter @zevora/web e2e
 */
const WEB = 'http://localhost:3200';
const API = 'http://localhost:4100';

export const e2eEnv = {
  NODE_ENV: 'development',
  LOG_LEVEL: 'warn',
  PORT: '4100',
  DATABASE_URL: 'postgresql://zevora:zevora@localhost:5433/zevora_e2e',
  DIRECT_DATABASE_URL: 'postgresql://zevora:zevora@localhost:5433/zevora_e2e',
  REDIS_URL: 'redis://localhost:6379/2',
  FRONTEND_URL: WEB,
  CORS_ORIGINS: '',
  KEEPALIVE_URL: '',
  RUN_WORKER_IN_PROCESS: 'true',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  SMTP_SECURE: 'false',
  SMTP_REQUIRE_TLS: 'false',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
  MAIL_FROM: 'Zevora <no-reply@zevora.local>',
  AWS_ENDPOINT_URL_S3: 'http://localhost:9000',
  AWS_REGION: 'us-east-1',
  AWS_ACCESS_KEY_ID: 'zevora',
  AWS_SECRET_ACCESS_KEY: 'zevora-secret',
  S3_BUCKET_MEDIA: 'zevora-media',
  GOOGLE_REDIRECT_URI: `${WEB}/api/v1/auth/google/callback`,
  API_ORIGIN: API,
  NEXT_PUBLIC_SOCKET_URL: API,
  LIVEKIT_URL: 'ws://localhost:7880',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'devsecret-devsecret-devsecret-0123',
  NEXT_DIST_DIR: '.next-e2e',
  // Never talk to the payment provider from tests.
  RAZORPAY_KEY_ID: '',
  SELLER_SECRETS_KEY: 'e2e-only-seller-secrets-key-0123456789',
};

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  globalSetup: './e2e/global-setup.ts',
  timeout: 60_000,
  use: {
    baseURL: WEB,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        permissions: ['camera', 'microphone'],
        launchOptions: {
          // Synthetic camera, microphone and screen so call flows run without hardware or prompts.
          args: [
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
            '--auto-select-desktop-capture-source=Entire screen',
          ],
        },
      },
    },
  ],
  webServer: [
    {
      // Real env values (JWT keys, proxy secret) come from the root .env; the
      // overrides above win because Node never replaces variables already set.
      command: 'pnpm exec tsx --env-file-if-exists=../../.env src/server.ts',
      cwd: '../api',
      url: `${API}/health/ready`,
      env: e2eEnv,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: 'pnpm exec next dev -p 3200',
      url: WEB,
      env: e2eEnv,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
