import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/** Applies migrations to the integration-test database before any test file runs. */
export default function setup() {
  if (!process.env.TEST_INTEGRATION) return;
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is required for integration tests');
  execFileSync('pnpm', ['-s', 'prisma', 'migrate', 'deploy'], {
    cwd: resolve(import.meta.dirname, '../../../../packages/db'),
    env: { ...process.env, DIRECT_DATABASE_URL: url, DATABASE_URL: url },
    stdio: 'inherit',
  });
}
