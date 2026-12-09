import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Container } from './container.js';
import { requireAuth } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { chatRouter } from './modules/chat/chat.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { usersRouter } from './modules/users/users.routes.js';

export type AppDependencies = Pick<Container, 'env' | 'logger' | 'health' | 'allowedOrigins'> &
  Partial<
    Pick<
      Container,
      | 'auth'
      | 'google'
      | 'sessions'
      | 'tokens'
      | 'limiter'
      | 'users'
      | 'conversations'
      | 'messages'
      | 'media'
    >
  >;

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

/** Builds the Express app from explicit dependencies (no globals). Used by server.ts and tests. */
export function createApp(deps: AppDependencies): Express {
  const { env, logger, health } = deps;
  const app = express();
  const origins = deps.allowedOrigins;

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
      // Request bodies are never logged (passwords, tokens, message content).
      serializers: {
        req: (req: { id: unknown; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url.split('?')[0],
        }),
      },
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

  const v1 = express.Router();
  const { auth, google, sessions, tokens, limiter, users, conversations, messages, media } = deps;
  if (
    auth &&
    google &&
    sessions &&
    tokens &&
    limiter &&
    users &&
    conversations &&
    messages &&
    media
  ) {
    const authenticate = requireAuth(tokens, sessions);
    v1.use(
      '/auth',
      authRouter({
        env,
        auth,
        google,
        sessions,
        tokens,
        limiter,
        requireAuth: authenticate,
        allowedOrigins: origins,
      }),
    );
    v1.use(usersRouter({ env, users, limiter, requireAuth: authenticate }));
    v1.use(
      chatRouter({ conversations, messages, media, users, limiter, requireAuth: authenticate }),
    );
  }
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
