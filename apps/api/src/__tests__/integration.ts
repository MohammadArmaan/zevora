import { pino } from 'pino';
import request from 'supertest';
import { createApp } from '../app.js';
import { createContainer, type Container } from '../container.js';
import type { ContentSource } from '../modules/fun/content-source.js';
import type { LlmProvider, SpeechToText } from '../modules/ai/llm.js';
import { InlineEmailQueue } from '../modules/mail/email-queue.js';
import { makeTestEnv } from './env.js';
import {
  FakeGoogleClient,
  FakeImageFetcher,
  FakeLinkFetcher,
  FakeMailer,
  FakeStorage,
} from './fakes.js';
import type { BillingProvider } from '../modules/billing/provider.js';
import type { PushSender } from '../modules/push/push-sender.js';

export const integrationEnabled = Boolean(process.env.TEST_INTEGRATION);

function testUrls() {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const redisUrl = process.env.TEST_REDIS_URL;
  if (!databaseUrl || !redisUrl)
    throw new Error('TEST_DATABASE_URL and TEST_REDIS_URL are required');
  // Integration tests TRUNCATE tables. Refuse anything that isn't a local/CI database.
  const host = new URL(databaseUrl).hostname;
  if (!['localhost', '127.0.0.1', 'postgres'].includes(host)) {
    throw new Error(`Refusing to run destructive tests against non-local database host "${host}"`);
  }
  return { databaseUrl, redisUrl };
}

export interface TestContext {
  container: Container;
  app: ReturnType<typeof createApp>;
  mailer: FakeMailer;
  emailQueue: InlineEmailQueue;
  storage: FakeStorage;
  google: FakeGoogleClient;
  images: FakeImageFetcher;
  links: FakeLinkFetcher;
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

export async function createTestContext(
  options: {
    storage?: boolean;
    env?: Record<string, string>;
    llm?: LlmProvider;
    content?: ContentSource;
    pushSender?: PushSender;
    stt?: SpeechToText;
    notesGraceMs?: number;
    billingProvider?: BillingProvider;
    sellerFetch?: typeof fetch;
    codeFetch?: typeof fetch;
  } = {},
): Promise<TestContext> {
  const { databaseUrl, redisUrl } = testUrls();
  const env = makeTestEnv({ DATABASE_URL: databaseUrl, REDIS_URL: redisUrl, ...options.env });
  const mailer = new FakeMailer();
  const emailQueue = new InlineEmailQueue(mailer);
  const storage = new FakeStorage();
  const google = new FakeGoogleClient();
  const images = new FakeImageFetcher();
  const links = new FakeLinkFetcher();
  const container = await createContainer(env, {
    logger: pino({ level: 'silent' }),
    mailer,
    emailQueue,
    storage: options.storage === false ? null : storage,
    googleClient: google,
    imageFetcher: images,
    linkFetcher: links,
    ...(options.llm ? { llm: options.llm } : {}),
    ...(options.content ? { content: options.content } : {}),
    ...(options.pushSender ? { pushSender: options.pushSender } : {}),
    ...(options.sellerFetch ? { sellerFetch: options.sellerFetch } : {}),
    ...(options.codeFetch ? { codeFetch: options.codeFetch } : {}),
    ...(options.stt ? { stt: options.stt } : {}),
    ...(options.billingProvider ? { billingProvider: options.billingProvider } : {}),
    ...(options.notesGraceMs !== undefined ? { notesGraceMs: options.notesGraceMs } : {}),
  });
  const app = createApp(container);

  return {
    container,
    app,
    mailer,
    emailQueue,
    storage,
    google,
    images,
    links,
    reset: async () => {
      // The previous test's sockets may still be flushing writes (presence, call records);
      // a deadlock with that is harmless, so try again.
      for (let attempt = 0; ; attempt++) {
        try {
          await container.prisma.$executeRawUnsafe(
            'TRUNCATE users, user_profiles, oauth_accounts, devices, auth_sessions, verification_tokens, audit_logs, media_assets, link_previews, billing_webhook_events, provider_plans CASCADE',
          );
          break;
        } catch (error) {
          if (attempt >= 4 || !String(error).includes('40P01')) throw error;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      await container.redis.flushdb();
      mailer.clear();
      emailQueue.scheduled.length = 0;
      emailQueue.promoted.length = 0;
      storage.objects.clear();
      images.requested.length = 0;
      images.image = new Error('no image configured');
      links.pages.clear();
      links.images.clear();
      links.pagesRequested.length = 0;
    },
    close: () => container.dispose(),
  };
}

export const PASSWORD = 'correct horse battery staple';

/** Registers, verifies via the captured email, and logs in. */
export async function signUp(ctx: TestContext, email = 'ada@example.com', displayName = 'Ada') {
  await request(ctx.app)
    .post('/api/v1/auth/register')
    .send({ email, password: PASSWORD, displayName })
    .expect(202);
  await request(ctx.app)
    .post('/api/v1/auth/verify-email')
    .send({ token: ctx.mailer.lastToken(email) })
    .expect(200);
  return login(ctx, email);
}

export async function login(ctx: TestContext, email: string, password = PASSWORD) {
  const res = await request(ctx.app)
    .post('/api/v1/auth/login')
    .send({ email, password })
    .expect(200);
  return {
    accessToken: res.body.accessToken as string,
    cookie: refreshCookieFrom(res.headers['set-cookie']),
  };
}

/** Returns "zv_rt=<value>" from Set-Cookie headers. */
export function refreshCookieFrom(setCookie: unknown): string {
  const headers = Array.isArray(setCookie) ? (setCookie as string[]) : [String(setCookie)];
  const cookie = headers.find((header) => header.startsWith('zv_rt='));
  if (!cookie) throw new Error('no refresh cookie set');
  return cookie.split(';')[0]!;
}

export const csrf = { 'x-zevora-csrf': '1', origin: 'http://localhost:3000' };
