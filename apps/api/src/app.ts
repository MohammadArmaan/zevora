import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Env } from './config/env.js';
import { allowedOrigins } from './config/env.js';
import type { Logger } from './infra/logger.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { healthRouter } from './modules/health/health.routes.js';
import type { HealthService } from './modules/health/health.service.js';

export interface AppDependencies {
  env: Env;
  logger: Logger;
  health: HealthService;
}

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

/** Builds the Express app from explicit dependencies (no globals). Used by server.ts and tests. */
export function createApp({ env, logger, health }: AppDependencies): Express {
  const app = express();
  const origins = allowedOrigins(env);

  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  app.use(
    pinoHttp({
      logger,
      // Accept a caller's request id only if it is well-formed; otherwise mint one.
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      // Health probes run every few seconds; keep them out of the logs unless they fail.
      autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    }),
  );

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        // Non-browser clients (curl, health checks, server-to-server) send no Origin.
        callback(null, !origin || origins.includes(origin));
      },
      credentials: true,
      exposedHeaders: ['X-Request-Id', 'Retry-After'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '256kb' }));

  app.use('/health', healthRouter(health));

  // Feature modules mount under /api/v1 from Stage 2 onwards.
  const v1 = express.Router();
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
