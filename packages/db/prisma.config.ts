import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';

// Load the monorepo root .env for local development (no-op in CI/containers).
loadEnv({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true });

// Migrations must use a DIRECT (non-pooled) connection on Neon.
const url = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // `prisma generate` does not need a database; only migrate/studio do.
  ...(url ? { datasource: { url } } : {}),
});
