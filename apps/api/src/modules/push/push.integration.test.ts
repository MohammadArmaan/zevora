import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { direct, makeUser, sendVia, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';
import type { PushSender, PushTarget } from './push-sender.js';

const sent: { endpoint: string; payload: Record<string, string> }[] = [];
let gone = false;
const sender: PushSender = {
  publicKey: 'test-public-key',
  send: (target: PushTarget, payload: string) => {
    sent.push({ endpoint: target.endpoint, payload: JSON.parse(payload) });
    return Promise.resolve(gone ? ('gone' as const) : ('sent' as const));
  },
};

describe.skipIf(!integrationEnabled)('push notifications', () => {
  let ctx: TestContext;
  let ada: ChatUser;
  let bob: ChatUser;
  let chat: { id: string };

  beforeAll(async () => {
    ctx = await createTestContext({ pushSender: sender });
  });
  beforeEach(async () => {
    await ctx.reset();
    sent.length = 0;
    gone = false;
    ada = await makeUser(ctx, 'ada', 'Ada');
    bob = await makeUser(ctx, 'bob', 'Bob');
    chat = await direct(ctx, ada, bob);
  });
  afterAll(() => ctx?.close());

  const endpoint = 'https://fcm.googleapis.com/fcm/send/bobs-browser';
  const subscribe = (user: ChatUser, url = endpoint) =>
    request(ctx.app)
      .put('/api/v1/push/subscription')
      .set(user.auth)
      .send({ endpoint: url, keys: { p256dh: 'p', auth: 'a' } });
  const wantsAlerts = (user: ChatUser, desktopNotifications: boolean) =>
    request(ctx.app)
      .patch('/api/v1/me/preferences')
      .set(user.auth)
      .send({ desktopNotifications })
      .expect(200);
  const say = async (body: string) => {
    await sendVia(ctx, ada, chat.id, body).expect(201);
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

  it('alerts the other person, only while they want it', async () => {
    await subscribe(bob).expect(204);
    await say('before opting in');
    await settle();
    expect(sent).toEqual([]);

    await wantsAlerts(bob, true);
    await say('lunch?');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ endpoint, payload: { title: 'Ada', body: 'lunch?' } });

    // Signing out stops it.
    await ctx.container.prisma.authSession.updateMany({
      where: { userId: bob.id },
      data: { revokedAt: new Date() },
    });
    await say('still there?');
    await settle();
    expect(sent).toHaveLength(1);
  });

  it('forgets a subscription the browser dropped', async () => {
    await subscribe(bob).expect(204);
    await wantsAlerts(bob, true);
    gone = true;
    await say('hello');
    await vi.waitFor(async () =>
      expect(await ctx.container.prisma.pushSubscription.count()).toBe(0),
    );
  });

  it('only accepts browser push services', async () => {
    await subscribe(bob, 'https://169.254.169.254/latest').expect(400);
    await subscribe(bob, 'http://fcm.googleapis.com/fcm/send/x').expect(400);
    await subscribe(bob, 'https://fcm.googleapis.com.evil.example/x').expect(400);
    const key = await request(ctx.app).get('/api/v1/push/key').set(bob.auth).expect(200);
    expect(key.body).toEqual({ publicKey: 'test-public-key' });
  });
});
