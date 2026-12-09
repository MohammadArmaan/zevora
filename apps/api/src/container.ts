import { createPrismaClient, type PrismaClient } from '@zevora/db';
import type { Redis } from 'ioredis';
import { allowedOrigins, loadEnv, type Env } from './config/env.js';
import { createLogger, type Logger } from './infra/logger.js';
import { createMailer, type Mailer } from './infra/mailer.js';
import { RateLimiter } from './infra/rate-limit.js';
import { createRedis } from './infra/redis.js';
import { createStorage, type ObjectStorage } from './infra/storage.js';
import type { ProcessorRegistry } from './jobs/workers.js';
import { AuditService } from './modules/audit/audit.service.js';
import { AuthService } from './modules/auth/auth.service.js';
import { HttpGoogleOAuthClient, type GoogleOAuthClient } from './modules/auth/google.client.js';
import { GoogleAuthService } from './modules/auth/google.service.js';
import { SessionService } from './modules/auth/session.service.js';
import { TokenService } from './modules/auth/token.service.js';
import { HealthService } from './modules/health/health.service.js';
import { EmailAutomations } from './modules/mail/automations.service.js';
import { BullEmailQueue, emailProcessor, type EmailQueue } from './modules/mail/email-queue.js';
import { HttpImageFetcher, type ImageFetcher } from './modules/users/remote-image.js';
import { ConversationsService } from './modules/chat/conversations.service.js';
import {
  LinkPreviewService,
  SafeLinkFetcher,
  type LinkFetcher,
} from './modules/chat/link-preview.js';
import { MessagesService } from './modules/chat/messages.service.js';
import { CallsService } from './modules/calls/calls.service.js';
import { GroupCallsService } from './modules/calls/group-calls.service.js';
import { MediaService } from './modules/media/media.service.js';
import { PresenceService } from './modules/presence/presence.service.js';
import { RealtimeHub } from './modules/realtime/hub.js';
import { UsersService } from './modules/users/users.service.js';

export interface Container {
  env: Env;
  logger: Logger;
  prisma: PrismaClient;
  redis: Redis;
  allowedOrigins: string[];
  health: HealthService;
  limiter: RateLimiter;
  tokens: TokenService;
  sessions: SessionService;
  auth: AuthService;
  google: GoogleAuthService;
  users: UsersService;
  hub: RealtimeHub;
  conversations: ConversationsService;
  messages: MessagesService;
  media: MediaService;
  calls: CallsService;
  groupCalls: GroupCallsService;
  automations: EmailAutomations;
  presence: PresenceService;
  mailer: Mailer;
  processors: ProcessorRegistry;
  dispose: () => Promise<void>;
}

/** Replaceable adapters (tests inject fakes; production builds the real ones). */
export interface ContainerOverrides {
  logger?: Logger;
  mailer?: Mailer;
  emailQueue?: EmailQueue;
  storage?: ObjectStorage | null;
  googleClient?: GoogleOAuthClient | null;
  imageFetcher?: ImageFetcher;
  linkFetcher?: LinkFetcher;
}

/**
 * Explicit dependency composition (no DI framework). Every long-lived resource is created
 * here exactly once and released by `dispose()`.
 */
export async function createContainer(
  env: Env = loadEnv(),
  overrides: ContainerOverrides = {},
): Promise<Container> {
  const logger = overrides.logger ?? createLogger(env);
  const prisma = createPrismaClient({
    connectionString: env.DATABASE_URL,
    maxConnections: env.DB_POOL_MAX,
  });
  const redis = createRedis(env.REDIS_URL, 'cache', logger);
  const closers: Array<() => Promise<unknown>> = [];

  const mailer = overrides.mailer ?? createMailer(env, logger);
  let emailQueue = overrides.emailQueue;
  if (!emailQueue) {
    const queueRedis = createRedis(env.REDIS_URL, 'queue', logger);
    const bull = new BullEmailQueue(queueRedis);
    emailQueue = bull;
    closers.push(
      () => bull.close(),
      () => queueRedis.quit(),
    );
  }
  const storage =
    overrides.storage === null ? undefined : (overrides.storage ?? createStorage(env));
  const googleClient =
    overrides.googleClient === null
      ? undefined
      : (overrides.googleClient ??
        (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI
          ? new HttpGoogleOAuthClient(
              env.GOOGLE_CLIENT_ID,
              env.GOOGLE_CLIENT_SECRET,
              env.GOOGLE_REDIRECT_URI,
            )
          : undefined));

  const audit = new AuditService(prisma, logger);
  const limiter = new RateLimiter(redis, logger);
  const tokens = await TokenService.create(env);
  const sessions = new SessionService(prisma, redis, audit, logger, env);
  const presence = new PresenceService(redis, prisma, logger);
  const automations = new EmailAutomations(redis, prisma, emailQueue, presence, env, logger);
  const auth = new AuthService(prisma, sessions, emailQueue, audit, env, redis, automations);
  const users = new UsersService(
    prisma,
    storage,
    audit,
    logger,
    overrides.imageFetcher ?? new HttpImageFetcher(),
  );
  const google = new GoogleAuthService(
    prisma,
    redis,
    sessions,
    audit,
    logger,
    googleClient,
    users,
    automations,
  );

  const hub = new RealtimeHub();
  const conversations = new ConversationsService(prisma, storage, hub, logger);
  const linkPreviews = new LinkPreviewService(
    prisma,
    storage,
    overrides.linkFetcher ?? new SafeLinkFetcher(),
    logger,
  );
  const messages = new MessagesService(
    prisma,
    conversations,
    hub,
    storage,
    linkPreviews,
    logger,
    automations,
  );
  const calls = new CallsService(redis, prisma, storage, conversations, messages, hub, env, logger);
  const groupCalls = new GroupCallsService(
    redis,
    prisma,
    storage,
    conversations,
    messages,
    hub,
    env,
    logger,
  );
  const media = new MediaService(prisma, storage, conversations, logger);

  const health = new HealthService(
    [
      { name: 'database', check: () => prisma.$queryRaw`SELECT 1` },
      { name: 'redis', check: () => redis.ping() },
    ],
    env.APP_VERSION,
  );

  if (!storage) logger.warn('object storage not configured: avatar and chat file uploads disabled');
  if (!googleClient) logger.warn('Google OAuth not configured: Google sign-in disabled');
  if (!mailer.configured) logger.warn('SMTP not configured: emails will not be delivered');

  return {
    env,
    logger,
    prisma,
    redis,
    allowedOrigins: allowedOrigins(env),
    health,
    limiter,
    tokens,
    sessions,
    auth,
    google,
    users,
    hub,
    conversations,
    messages,
    media,
    calls,
    groupCalls,
    automations,
    presence,
    mailer,
    processors: { email: { processor: emailProcessor(mailer, automations), concurrency: 2 } },
    dispose: async () => {
      await Promise.allSettled(closers.map((close) => close()));
      await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    },
  };
}
