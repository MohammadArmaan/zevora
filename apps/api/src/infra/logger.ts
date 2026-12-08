import { pino, type Logger } from 'pino';
import type { Env } from '../config/env.js';

export type { Logger };

/** Never log credentials or message content. Redaction is a safety net, not a licence. */
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-zevora-proxy-secret"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.refreshToken',
  '*.accessToken',
];

export function createLogger(env: Pick<Env, 'LOG_LEVEL' | 'NODE_ENV' | 'APP_VERSION'>): Logger {
  return pino({
    level: env.LOG_LEVEL,
    base: { service: 'zevora-api', version: env.APP_VERSION },
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    ...(env.NODE_ENV === 'development'
      ? { transport: { target: 'pino-pretty', options: { colorize: true, singleLine: true } } }
      : {}),
  });
}
