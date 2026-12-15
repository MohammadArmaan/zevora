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
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(blankAsUndefined, schema.optional());

/** PEM keys are stored on one line in .env / dashboards with literal "\n" sequences. */
const pem = z
  .string()
  .min(1)
  .transform((value) => value.replace(/\\n/g, '\n').trim());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_VERSION: z.string().default('0.0.0-dev'),

  /** Number of reverse-proxy hops in front of the API (Render/Ingress = 1). */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  /**
   * Shared with the Next.js proxy. Requests carrying it are known to come through our
   * web app, so its `x-zevora-client-ip` header is trusted for rate limiting.
   */
  PROXY_SHARED_SECRET: optional(z.string().min(32)),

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
  KEEPALIVE_URL: optional(z.url()),
  KEEPALIVE_INTERVAL_MS: z.coerce.number().int().min(30_000).default(240_000),

  /** Run BullMQ workers inside the API process (free tier: no separate worker service). */
  RUN_WORKER_IN_PROCESS: z.stringbool().default(false),

  /**
   * Fan Socket.IO events out through Redis so several API instances behave as one.
   * Not needed for a single instance (the free tier) and it costs Upstash commands, so it
   * is off by default. Turn it on when running more than one instance.
   */
  SOCKET_REDIS_ADAPTER: z.stringbool().default(false),

  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(25_000),

  // ── Calls (WebRTC) ────────────────────────────────────────────────────────
  /** Comma-separated STUN servers. Works for most home and office networks. */
  STUN_URLS: z.string().default('stun:stun.l.google.com:19302'),
  /** Comma-separated TURN URLs (relay for strict networks). Needs TURN_SHARED_SECRET. */
  TURN_URLS: optional(z.string().min(1)),
  /** coturn `static-auth-secret`; used to mint short-lived per-call credentials. */
  TURN_SHARED_SECRET: optional(z.string().min(8)),

  // ── Group calls (LiveKit SFU) ─────────────────────────────────────────────
  /** WebSocket URL of the LiveKit server, e.g. wss://your-project.livekit.cloud. */
  LIVEKIT_URL: optional(z.string().min(1)),
  LIVEKIT_API_KEY: optional(z.string().min(1)),
  LIVEKIT_API_SECRET: optional(z.string().min(1)),

  // ── Billing (Razorpay; unset = plans are shown but cannot be bought) ──────
  RAZORPAY_KEY_ID: optional(z.string().min(1)),
  RAZORPAY_KEY_SECRET: optional(z.string().min(1)),
  RAZORPAY_WEBHOOK_SECRET: optional(z.string().min(1)),

  /** Encrypts sellers' Razorpay secrets. Changing it disconnects every seller. */
  SELLER_SECRETS_KEY: optional(z.string().min(32)),

  // ── AI (Groq free tier; unset = AI features off) ──────────────────────────
  GROQ_API_KEY: optional(z.string().min(1)),
  AI_MODEL_DEFAULT: z.preprocess(blankAsUndefined, z.string().default('openai/gpt-oss-120b')),
  AI_MODEL_FAST: z.preprocess(blankAsUndefined, z.string().default('openai/gpt-oss-20b')),
  /** Speech-to-text, used for call notes. */
  /** Reads pictures people send to Zevora AI. Only Groq's Llama 4 models accept images. */
  AI_MODEL_VISION: z.preprocess(
    blankAsUndefined,
    z.string().default('meta-llama/llama-4-scout-17b-16e-instruct'),
  ),
  AI_MODEL_STT: z.preprocess(blankAsUndefined, z.string().default('whisper-large-v3-turbo')),

  /** Free key from developers.giphy.com; unset = no GIF search. */
  GIPHY_API_KEY: optional(z.string().min(1)),

  // ── Auth ──────────────────────────────────────────────────────────────────
  /** Ed25519 key pair (PEM). Generate with `pnpm --filter @zevora/api keys:generate`. */
  JWT_PRIVATE_KEY: pem,
  JWT_PUBLIC_KEY: pem,
  JWT_KID: z.string().min(1).default('zv-1'),
  JWT_ISSUER: z.string().default('zevora-api'),
  JWT_AUDIENCE: z.string().default('zevora'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

  GOOGLE_CLIENT_ID: optional(z.string().min(1)),
  GOOGLE_CLIENT_SECRET: optional(z.string().min(1)),
  GOOGLE_REDIRECT_URI: optional(z.url()),

  // ── Message encryption at rest (docs/END-TO-END-ENCRYTED-MESSAGES.md) ──
  /** `id:<base64 of 32 random bytes>`, comma separated; the first key encrypts. Unset = off. */
  MESSAGE_ENCRYPTION_KEYS: optional(z.string().min(1)),

  // ── Email (SMTP) ──────────────────────────────────────────────────────────
  SMTP_HOST: optional(z.string().min(1)),
  SMTP_PORT: z.coerce.number().int().default(587),
  /** true = implicit TLS (port 465). false = STARTTLS upgrade, which we require (port 587). */
  SMTP_SECURE: z.stringbool().default(false),
  /** Refuse to send unless STARTTLS succeeds. Only disable for local catch-all servers (Mailpit). */
  SMTP_REQUIRE_TLS: z.stringbool().default(true),
  SMTP_USER: optional(z.string()),
  SMTP_PASSWORD: optional(z.string()),
  MAIL_FROM: z.string().default('Zevora <no-reply@zevora.local>'),

  // ── Web push (unset = no background notifications) ───────────────────────
  /** Generate once with `pnpm --filter @zevora/api exec web-push generate-vapid-keys`. */
  VAPID_PUBLIC_KEY: optional(z.string().min(1)),
  VAPID_PRIVATE_KEY: optional(z.string().min(1)),
  /** A `mailto:` or `https:` address the push services can use to reach you. */
  VAPID_SUBJECT: z.preprocess(blankAsUndefined, z.string().default('mailto:admin@example.com')),

  // ── Object storage (S3-compatible) ────────────────────────────────────────
  /** Credentials/region use the AWS SDK's standard variable names. */
  AWS_REGION: optional(z.string().min(1)),
  AWS_ENDPOINT_URL_S3: optional(z.url()),
  AWS_ACCESS_KEY_ID: optional(z.string().min(1)),
  AWS_SECRET_ACCESS_KEY: optional(z.string().min(1)),
  S3_BUCKET_MEDIA: optional(z.string().min(3)),
  S3_FORCE_PATH_STYLE: z.stringbool().default(true),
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

export const isProduction = (env: Env) => env.NODE_ENV === 'production';
