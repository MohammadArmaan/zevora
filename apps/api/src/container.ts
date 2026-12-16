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
import { BotsService } from './modules/bots/bots.service.js';
import { WebContentSource, type ContentSource } from './modules/fun/content-source.js';
import { StickersService } from './modules/fun/stickers.service.js';
import { AutoReplyService } from './modules/ai/auto-reply.service.js';
import { ChatControlsService } from './modules/chat/controls.service.js';
import { GroupsService } from './modules/chat/groups.service.js';
import { AiService } from './modules/ai/ai.service.js';
import {
  GroqProvider,
  GroqSpeechToText,
  type LlmProvider,
  type SpeechToText,
} from './modules/ai/llm.js';
import { AiGate } from './modules/billing/ai-gate.js';
import { BillingService } from './modules/billing/billing.service.js';
import { EntitlementsService } from './modules/billing/entitlements.service.js';
import type { BillingProvider } from './modules/billing/provider.js';
import { RazorpayProvider } from './modules/billing/razorpay.js';
import { CallNotesService } from './modules/ai/call-notes.service.js';
import { EmailAutomations } from './modules/mail/automations.service.js';
import {
  BullEmailQueue,
  emailProcessor,
  queuePrefix,
  type EmailQueue,
} from './modules/mail/email-queue.js';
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
import { LockSync } from './modules/organizations/lock-sync.js';
import { OrganizationsService } from './modules/organizations/organizations.service.js';
import { PresenceService } from './modules/presence/presence.service.js';
import { WebPushSender, type PushSender } from './modules/push/push-sender.js';
import { PushService } from './modules/push/push.service.js';
import { RealtimeHub } from './modules/realtime/hub.js';
import { UsersService } from './modules/users/users.service.js';
import { CodeRunner } from './modules/workspaces/code-runner.js';
import { WorkspaceDocs } from './modules/workspaces/workspace-docs.js';
import { WorkspacesService } from './modules/workspaces/workspaces.service.js';
import { SafetyService } from './modules/safety/safety.service.js';
import { SecretBox } from './lib/secret-box.js';
import { OrdersService } from './modules/shop/orders.service.js';
import { SellerRazorpay } from './modules/shop/seller-razorpay.js';
import { SalesService } from './modules/shop/sales.service.js';
import { ShopService } from './modules/shop/shop.service.js';
import { StoriesService } from './modules/stories/stories.service.js';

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
  ai: AiService;
  callNotes: CallNotesService;
  groups: GroupsService;
  controls: ChatControlsService;
  bots: BotsService;
  billing: BillingService;
  organizations: OrganizationsService;
  workspaces: WorkspacesService;
  workspaceDocs: WorkspaceDocs;
  shop: ShopService;
  orders: OrdersService;
  sales: SalesService;
  stickers: StickersService;
  stories: StoriesService;
  safety: SafetyService;
  push: PushService;
  content: ContentSource;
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
  llm?: LlmProvider;
  stt?: SpeechToText;
  /** How long call notes wait for the last recordings. */
  notesGraceMs?: number;
  content?: ContentSource;
  pushSender?: PushSender;
  billingProvider?: BillingProvider;
  /** Stands in for Razorpay when checking a seller's keys. */
  sellerFetch?: typeof fetch;
  /** Stands in for the compile service. */
  codeFetch?: typeof fetch;
}

function createBillingProvider(env: Env, logger: Logger): BillingProvider | undefined {
  const { RAZORPAY_KEY_ID: keyId, RAZORPAY_KEY_SECRET: keySecret } = env;
  const webhookSecret = env.RAZORPAY_WEBHOOK_SECRET;
  if (!keyId || !keySecret || !webhookSecret) {
    logger.warn('Razorpay not configured: paid plans cannot be bought');
    return undefined;
  }
  // A developer's machine must never take real money.
  if (keyId.startsWith('rzp_live_') && env.NODE_ENV !== 'production') {
    logger.warn('Live Razorpay key outside production: payments disabled. Use an rzp_test_ key.');
    return undefined;
  }
  return new RazorpayProvider({ keyId, keySecret, webhookSecret }, logger);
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
    encryptionKeys: env.MESSAGE_ENCRYPTION_KEYS,
  });
  if (!env.MESSAGE_ENCRYPTION_KEYS && env.NODE_ENV === 'production') {
    logger.warn('MESSAGE_ENCRYPTION_KEYS is not set: private text is stored unencrypted');
  }
  if (
    env.NODE_ENV === 'development' &&
    !['localhost', '127.0.0.1', 'redis'].includes(new URL(env.REDIS_URL).hostname)
  ) {
    logger.warn('REDIS_URL is not local: development spends the shared Redis quota');
  }
  const redis = createRedis(env.REDIS_URL, 'cache', logger);
  const closers: Array<() => Promise<unknown>> = [];

  const mailer = overrides.mailer ?? createMailer(env, logger);
  let emailQueue = overrides.emailQueue;
  if (!emailQueue) {
    const queueRedis = createRedis(env.REDIS_URL, 'queue', logger);
    const bull = new BullEmailQueue(queueRedis, queuePrefix(env.FRONTEND_URL));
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
  const llm =
    overrides.llm ??
    (env.GROQ_API_KEY
      ? new GroqProvider(
          env.GROQ_API_KEY,
          { smart: env.AI_MODEL_DEFAULT, fast: env.AI_MODEL_FAST },
          logger,
          env.AI_MODEL_VISION,
        )
      : undefined);
  const entitlements = new EntitlementsService(prisma, redis);
  const aiGate = new AiGate(limiter, entitlements);
  const billing = new BillingService(
    prisma,
    entitlements,
    overrides.billingProvider ?? createBillingProvider(env, logger),
    logger,
  );
  const shop = new ShopService(
    prisma,
    entitlements,
    env.SELLER_SECRETS_KEY ? new SecretBox(env.SELLER_SECRETS_KEY) : undefined,
    env.NODE_ENV === 'production',
    logger,
    overrides.sellerFetch,
  );
  const orders = new OrdersService(
    prisma,
    entitlements,
    conversations,
    messages,
    env.SELLER_SECRETS_KEY ? new SecretBox(env.SELLER_SECRETS_KEY) : undefined,
    env.NODE_ENV === 'production',
    new SellerRazorpay(logger, overrides.sellerFetch),
    logger,
  );
  const sales = new SalesService(prisma);
  const ai = new AiService(prisma, conversations, messages, hub, aiGate, llm, logger, storage);
  const autoReply = new AutoReplyService(
    redis,
    prisma,
    presence,
    messages,
    ai,
    aiGate,
    llm,
    logger,
  );
  messages.assistant = async (message) => {
    await Promise.all([ai.onMessage(message), autoReply.onMessage(message)]);
  };
  const bots = new BotsService(prisma, conversations, aiGate, llm, hub);
  const stickers = new StickersService(prisma, storage, conversations, logger);
  const content = overrides.content ?? new WebContentSource(env.GIPHY_API_KEY);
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
    entitlements,
  );
  const stt =
    overrides.stt ??
    (env.GROQ_API_KEY ? new GroqSpeechToText(env.GROQ_API_KEY, env.AI_MODEL_STT) : undefined);
  const callNotes = new CallNotesService(
    redis,
    prisma,
    conversations,
    messages,
    hub,
    limiter,
    aiGate,
    llm,
    stt,
    [calls, groupCalls],
    logger,
    overrides.notesGraceMs,
  );
  calls.onEnded = (conversationId) => callNotes.finish(conversationId);
  groupCalls.onEnded = (conversationId) => callNotes.finish(conversationId);
  const groups = new GroupsService(prisma, conversations, messages, hub, (userId, id) =>
    groupCalls.evict(userId, id),
  );
  const controls = new ChatControlsService(prisma, conversations, messages, hub);
  const organizations = new OrganizationsService(
    prisma,
    entitlements,
    emailQueue,
    audit,
    env,
    { conversations, messages, groups },
    new LockSync(prisma, hub, conversations, calls, groupCalls, logger),
    logger,
  );
  automations.onVerified = (userId) => organizations.deliverInvites(userId);
  const workspaceDocs = new WorkspaceDocs(prisma, logger);
  const workspaces = new WorkspacesService(
    prisma,
    entitlements,
    redis,
    hub,
    workspaceDocs,
    new CodeRunner(logger, overrides.codeFetch),
  );
  const media = new MediaService(prisma, storage, conversations, logger);

  const stories = new StoriesService(prisma, storage, media, messages, logger);
  const safety = new SafetyService(prisma, storage, conversations, logger);

  const push = new PushService(
    prisma,
    overrides.pushSender ??
      (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
        ? new WebPushSender(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT)
        : undefined),
    logger,
  );
  messages.notify = (message, senderId) => push.onMessage(message, senderId);
  // Calls: phones that are not looking at the app get a push, so a closed app still rings.
  calls.onRinging = (call) => {
    void presence
      .isActive(call.calleeId)
      .then((active) => (active ? undefined : push.callRinging(call)))
      .catch((error: unknown) => logger.warn({ err: error }, 'call push skipped'));
  };
  calls.onRingEnded = (callId, reason) => void push.callEnded(callId, reason);
  groupCalls.onStarted = (call) => void push.groupCallStarted(call);
  groupCalls.onFinished = (conversationId, startedBy) =>
    void push.groupCallEnded(conversationId, startedBy);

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
    ai,
    billing,
    organizations,
    workspaces,
    workspaceDocs,
    shop,
    orders,
    sales,
    callNotes,
    groups,
    controls,
    bots,
    stickers,
    stories,
    safety,
    push,
    content,
    presence,
    mailer,
    processors: { email: { processor: emailProcessor(mailer, automations), concurrency: 2 } },
    dispose: async () => {
      // Unsaved board and code changes go to the database before it is let go.
      await workspaceDocs.close();
      await Promise.allSettled(closers.map((close) => close()));
      await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
    },
  };
}
