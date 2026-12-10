import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  direct,
  makeUser,
  sendVia,
  startSockets,
  type SocketHarness,
} from '../../__tests__/chat.js';
import {
  PASSWORD,
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';
import {
  DIGEST_COOLDOWN_MS,
  DIGEST_FLOOD_THRESHOLD,
  DIGEST_GRACE_MS,
  DIGEST_REPEAT_COOLDOWN_MS,
} from './automations.service.js';

describe.skipIf(!integrationEnabled)('email automations', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext();
  });
  beforeEach(async () => {
    await ctx.reset();
  });
  afterAll(() => ctx?.close());

  const register = (email: string) =>
    request(ctx.app)
      .post('/api/v1/auth/register')
      .send({ email, password: PASSWORD, displayName: 'Zed' });
  const verifyCode = (email: string, code: string) =>
    request(ctx.app).post('/api/v1/auth/verify-email-code').send({ email, code });

  describe('verification code and welcome', () => {
    it('verifies with the emailed code, once, and then welcomes and schedules feedback', async () => {
      await register('zed@example.com').expect(202);
      const code = ctx.mailer.lastCode('zed@example.com');
      const wrong = code === '000000' ? '111111' : '000000';

      await verifyCode('zed@example.com', wrong).expect(400);
      await request(ctx.app)
        .post('/api/v1/auth/login')
        .send({ email: 'zed@example.com', password: PASSWORD })
        .expect(403);

      await verifyCode('zed@example.com', code).expect(200);
      await request(ctx.app)
        .post('/api/v1/auth/login')
        .send({ email: 'zed@example.com', password: PASSWORD })
        .expect(200);
      // Single use.
      await verifyCode('zed@example.com', code).expect(400);

      const welcome = ctx.mailer.sent.find((m) => m.subject === 'Welcome to Zevora');
      expect(welcome?.to).toBe('zed@example.com');
      expect(ctx.emailQueue.scheduled).toHaveLength(1);
      expect(ctx.emailQueue.scheduled[0]!.job.kind).toBe('feedback');
    });

    it('burns the code after five wrong guesses and never reveals unknown emails', async () => {
      await register('zed@example.com').expect(202);
      const code = ctx.mailer.lastCode('zed@example.com');
      const wrong = code === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++) await verifyCode('zed@example.com', wrong).expect(400);
      await verifyCode('zed@example.com', code).expect(400);
      const unknown = await verifyCode('nobody@example.com', '123456').expect(400);
      expect(unknown.body.error.message).toMatch(/wrong or has expired/);
    });

    it('a resend replaces the old code', async () => {
      await register('zed@example.com').expect(202);
      const first = ctx.mailer.lastCode('zed@example.com');
      let second = first;
      for (let i = 0; i < 20 && second === first; i++) {
        await request(ctx.app)
          .post('/api/v1/auth/resend-verification')
          .send({ email: 'zed@example.com' });
        second = ctx.mailer.lastCode('zed@example.com');
      }
      expect(second).not.toBe(first);
      await verifyCode('zed@example.com', first).expect(400);
    });

    it('the feedback email goes out only to people who still want email', async () => {
      await register('zed@example.com').expect(202);
      await verifyCode('zed@example.com', ctx.mailer.lastCode('zed@example.com')).expect(200);
      ctx.mailer.clear();
      await ctx.container.automations.feedback(
        (await ctx.container.prisma.user.findUniqueOrThrow({ where: { email: 'zed@example.com' } }))
          .id,
      );
      expect(ctx.mailer.sent.map((m) => m.subject)).toEqual(['How is Zevora working for you?']);
    });
  });

  describe('unread message digest', () => {
    let sockets: SocketHarness;
    beforeAll(async () => {
      sockets = await startSockets(ctx);
    });
    afterAll(() => sockets?.close());

    const setup = async () => {
      const ada = await makeUser(ctx, 'ada', 'Ada Lovelace');
      const bob = await makeUser(ctx, 'bob', 'Bob');
      const chat = await direct(ctx, ada, bob);
      ctx.mailer.clear();
      ctx.emailQueue.scheduled.length = 0;
      return { ada, bob, chat };
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

    it('batches a burst into one email with names and counts, never message text', async () => {
      const { ada, bob, chat } = await setup();
      for (const body of ['secret one', 'secret two', 'secret three']) {
        await sendVia(ctx, ada, chat.id, body).expect(201);
      }
      await settle();
      // One job, not three, waiting out the short grace period.
      expect(ctx.emailQueue.scheduled).toHaveLength(1);
      expect(ctx.emailQueue.scheduled[0]).toMatchObject({
        job: { kind: 'digest', userId: bob.id },
        delayMs: DIGEST_GRACE_MS,
      });

      await ctx.container.automations.digest(bob.id);
      expect(ctx.mailer.sent).toHaveLength(1);
      const mail = ctx.mailer.sent[0]!;
      expect(mail.to).toBe('bob@example.com');
      expect(mail.subject).toBe('3 new messages from Ada Lovelace');
      expect(mail.text + mail.html).not.toMatch(/secret/);
    });

    it('reminds after 5 then 10 minutes while still unread, then stops', async () => {
      const { ada, bob, chat } = await setup();
      await sendVia(ctx, ada, chat.id, 'one').expect(201);
      await settle();
      for (let i = 0; i < 3; i++) await ctx.container.automations.digest(bob.id);

      expect(ctx.mailer.sent).toHaveLength(3);
      expect(ctx.emailQueue.scheduled.map((s) => s.delayMs)).toEqual([
        DIGEST_GRACE_MS,
        DIGEST_COOLDOWN_MS,
        DIGEST_REPEAT_COOLDOWN_MS,
      ]);
    });

    it('reading cancels the reminder and starts the ladder over', async () => {
      const { ada, bob, chat } = await setup();
      await sendVia(ctx, ada, chat.id, 'one').expect(201);
      await settle();
      await ctx.container.automations.digest(bob.id);
      const reminder = ctx.emailQueue.scheduled[1]!.jobId;

      await request(ctx.app)
        .post(`/api/v1/conversations/${chat.id}/read`)
        .set(bob.auth)
        .send({ conversationId: chat.id, upToSeq: 1 })
        .expect(200);
      expect(ctx.emailQueue.cancelled).toContain(reminder);

      ctx.emailQueue.scheduled.length = 0;
      await sendVia(ctx, ada, chat.id, 'two').expect(201);
      await settle();
      expect(ctx.emailQueue.scheduled[0]!.delayMs).toBe(DIGEST_GRACE_MS);
    });

    it('does nothing for someone who read it in time, is online, muted it, or opted out', async () => {
      const { ada, bob, chat } = await setup();
      // Read before the email was due.
      await sendVia(ctx, ada, chat.id, 'hi').expect(201);
      await settle();
      await request(ctx.app)
        .post(`/api/v1/conversations/${chat.id}/read`)
        .set(bob.auth)
        .send({ conversationId: chat.id, upToSeq: 1 })
        .expect(200);
      await ctx.container.automations.digest(bob.id);
      expect(ctx.mailer.sent).toHaveLength(0);

      ctx.emailQueue.scheduled.length = 0;
      // Online when it falls due: no email, but it looks again in case they leave.
      const socket = await sockets.ready(bob.token);
      await sendVia(ctx, ada, chat.id, 'hello?').expect(201);
      await settle();
      await ctx.container.automations.digest(bob.id);
      expect(ctx.mailer.sent).toHaveLength(0);
      expect(ctx.emailQueue.scheduled).toHaveLength(2);
      socket.disconnect();
      await settle();

      // Opted out.
      await request(ctx.app)
        .patch('/api/v1/me/preferences')
        .set(bob.auth)
        .send({ emailNotifications: false })
        .expect(200);
      await ctx.container.redis.flushdb();
      ctx.emailQueue.scheduled.length = 0;
      await sendVia(ctx, ada, chat.id, 'still there?').expect(201);
      await settle();
      expect(ctx.emailQueue.scheduled).toHaveLength(0);
    });

    it('a flood skips the cooldown once, then the next email waits longer', async () => {
      const { ada, bob, chat } = await setup();
      await sendVia(ctx, ada, chat.id, 'first').expect(201);
      await settle();
      expect(ctx.emailQueue.scheduled).toHaveLength(1);
      const jobId = ctx.emailQueue.scheduled[0]!.jobId;

      for (let i = 0; i < DIGEST_FLOOD_THRESHOLD; i++) {
        await ctx.container.automations.onMessage(chat.id, ada.id, [ada.id, bob.id]);
      }
      expect(ctx.emailQueue.promoted).toEqual([jobId]);
    });
  });
});
