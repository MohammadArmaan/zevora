import { randomUUID } from 'node:crypto';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Container } from './container.js';
import { requireAuth } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';
import { aiRouter } from './modules/ai/ai.routes.js';
import { callNotesRouter } from './modules/ai/call-notes.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { billingRouter, billingWebhook } from './modules/billing/billing.routes.js';
import { botsRouter } from './modules/bots/bots.routes.js';
import { chatRouter } from './modules/chat/chat.routes.js';
import { controlsRouter } from './modules/chat/controls.routes.js';
import { groupsRouter } from './modules/chat/groups.routes.js';
import { funRouter } from './modules/fun/fun.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { organizationsRouter } from './modules/organizations/organizations.routes.js';
import { pushRouter } from './modules/push/push.routes.js';
import { safetyRouter } from './modules/safety/safety.routes.js';
import { shopRouter } from './modules/shop/shop.routes.js';
import { storiesRouter } from './modules/stories/stories.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { workspacesRouter } from './modules/workspaces/workspaces.routes.js';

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
      | 'ai'
      | 'callNotes'
      | 'groups'
      | 'controls'
      | 'bots'
      | 'stickers'
      | 'stories'
      | 'safety'
      | 'push'
      | 'billing'
      | 'organizations'
      | 'workspaces'
      | 'shop'
      | 'orders'
      | 'sales'
      | 'content'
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
  // Signed over the raw bytes, so it has to come before the JSON parser.
  if (deps.billing) app.post('/api/v1/billing/webhook', ...billingWebhook(deps.billing));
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
    if (deps.ai) v1.use(aiRouter({ ai: deps.ai, limiter, requireAuth: authenticate }));
    if (deps.callNotes) {
      v1.use(callNotesRouter({ notes: deps.callNotes, requireAuth: authenticate }));
    }
    if (deps.groups) {
      v1.use(groupsRouter({ groups: deps.groups, limiter, requireAuth: authenticate }));
    }
    if (deps.controls) {
      v1.use(controlsRouter({ controls: deps.controls, limiter, requireAuth: authenticate }));
    }
    if (deps.bots) v1.use(botsRouter({ bots: deps.bots, limiter, requireAuth: authenticate }));
    if (deps.stories) {
      v1.use(storiesRouter({ stories: deps.stories, limiter, requireAuth: authenticate }));
    }
    if (deps.push) v1.use(pushRouter({ push: deps.push, requireAuth: authenticate }));
    if (deps.billing) {
      v1.use(billingRouter({ billing: deps.billing, limiter, requireAuth: authenticate }));
    }
    if (deps.organizations) {
      const { organizations } = deps;
      v1.use(organizationsRouter({ organizations, limiter, requireAuth: authenticate }));
    }
    if (deps.workspaces) {
      const { workspaces } = deps;
      v1.use(workspacesRouter({ workspaces, limiter, requireAuth: authenticate }));
    }
    if (deps.shop && deps.orders && deps.sales) {
      v1.use(
        shopRouter({
          shop: deps.shop,
          orders: deps.orders,
          sales: deps.sales,
          limiter,
          requireAuth: authenticate,
        }),
      );
    }
    if (deps.safety) {
      v1.use(safetyRouter({ safety: deps.safety, limiter, requireAuth: authenticate }));
    }
    const { stickers, content } = deps;
    if (stickers && content) {
      v1.use(funRouter({ stickers, content, limiter, requireAuth: authenticate }));
    }
  }
  app.use('/api/v1', v1);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
