import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Integration tests read TEST_* connection strings from the monorepo .env locally;
// CI provides them as environment variables. They never use DATABASE_URL (Neon).
const rootEnv = resolve(import.meta.dirname, '../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    restoreMocks: true,
    globalSetup: ['src/__tests__/global-setup.ts'],
    // Integration files share one database; run files sequentially.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
