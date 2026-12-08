import { z } from 'zod';

const commaList = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

/** `.env` templates leave unused keys blank (`KEY=`); treat blank as "not set". */
const blankAsUndefined = (value: unknown) => (value === '' ? undefined : value);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_VERSION: z.string().default('0.0.0-dev'),

  /** Number of reverse-proxy hops in front of the API (Render/Ingress = 1). */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),

  DATABASE_URL: z.url(),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  REDIS_URL: z.url(),

  FRONTEND_URL: z.url(),
  /** Extra allowed browser origins, comma separated. FRONTEND_URL is always allowed. */
  CORS_ORIGINS: commaList,

  /**
   * Public URL of this service's /health/live endpoint. When set, the API pings itself
   * on an interval so free-tier hosts that sleep on inactivity (Render) stay awake.
   * Pair with the GitHub Actions keep-alive workflow, which can also wake a sleeping instance.
   */
  KEEPALIVE_URL: z.preprocess(blankAsUndefined, z.url().optional()),
  KEEPALIVE_INTERVAL_MS: z.coerce.number().int().min(30_000).default(240_000),

  /** Run BullMQ workers inside the API process (free tier: no separate worker service). */
  RUN_WORKER_IN_PROCESS: z.stringbool().default(false),

  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(25_000),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

export function allowedOrigins(env: Env): string[] {
  return [...new Set([new URL(env.FRONTEND_URL).origin, ...env.CORS_ORIGINS])];
}
