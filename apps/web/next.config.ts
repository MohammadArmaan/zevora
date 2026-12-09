import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

// Local dev: the monorepo keeps one .env at the root. On Vercel, env comes from the dashboard.
const rootEnv = resolve(process.cwd(), '../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

// REST proxying to the backend lives in src/proxy.ts.

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // e2e uses its own build dir so it can run next to a dev server (Next locks one dir per server).
  distDir: process.env.NEXT_DIST_DIR ?? '.next',
  devIndicators: { position: 'top-right' },
  transpilePackages: ['@zevora/contracts'],
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
