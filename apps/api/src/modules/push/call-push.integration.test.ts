import type { CallDto, IceServer } from '@zevora/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  direct,
  emitAck,
  makeUser,
  next,
  startSockets,
  type ChatUser,
  type ClientSocket,
  type SocketHarness,
} from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';
import type { PushOptions, PushSender, PushTarget } from './push-sender.js';

interface Sent {
  payload: Record<string, unknown>;
  options: PushOptions | undefined;
}
const sent: Sent[] = [];
const sender: PushSender = {
  publicKey: 'test-public-key',
  send: (_target: PushTarget, payload: string, options?: PushOptions) => {
    sent.push({ payload: JSON.parse(payload) as Record<string, unknown>, options });
    return Promise.resolve('sent' as const);
  },
};
type Granted = { call: CallDto; iceServers: IceServer[] };

describe.skipIf(!integrationEnabled)('call push notifications', () => {
  let ctx: TestContext;
  let sockets: SocketHarness;
  let ada: ChatUser;
  let bob: ChatUser;
  let convo: { id: string };
  let adaSocket: ClientSocket;

  beforeAll(async () => {
    ctx = await createTestContext({ pushSender: sender });
    sockets = await startSockets(ctx);
  });
  beforeEach(async () => {
    await ctx.reset();
    sent.length = 0;
    ada = await makeUser(ctx, 'ada', 'Ada Lovelace');
    bob = await makeUser(ctx, 'bob', 'Bob');
    convo = await direct(ctx, ada, bob);
    // Bob's phone: installed, alerts on, app closed (no socket).
    await request(ctx.app)
      .put('/api/v1/push/subscription')
      .set(bob.auth)
      .send({
        endpoint: 'https://fcm.googleapis.com/fcm/send/bob',
        keys: { p256dh: 'p', auth: 'a' },
      })
      .expect(204);
    await request(ctx.app)
      .patch('/api/v1/me/preferences')
      .set(bob.auth)
      .send({ desktopNotifications: true })
      .expect(200);
    adaSocket = await sockets.ready(ada.token);
  });
  afterAll(async () => {
    await sockets?.close();
    await ctx?.close();
  });

  const invite = async () => {
    const res = await emitAck<Granted>(adaSocket, 'call:invite', {
      conversationId: convo.id,
      kind: 'VIDEO',
    });
    if (!res.ok) throw new Error('invite failed');
    return res.data.call;
  };
  const types = () => sent.map((s) => s.payload.type);

  it('rings a closed phone with a high-priority push, and shows the call when it opens', async () => {
    const call = await invite();
    await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(1));
    expect(sent[0]).toMatchObject({
      payload: {
        type: 'call',
        callId: call.id,
        conversationId: convo.id,
        kind: 'VIDEO',
        title: 'Ada Lovelace',
        body: 'Incoming video call',
      },
      options: { urgency: 'high', ttl: 45 },
    });

    // Tapping the notification opens the app a moment later: the call is still ringing there.
    const bobSocket = sockets.connect(bob.token);
    const incoming = await next(bobSocket, 'call:incoming');
    expect(incoming.call).toMatchObject({ id: call.id, status: 'RINGING' });
    expect(incoming.from).toMatchObject({ displayName: 'Ada Lovelace' });

    // Answering clears the alert on every phone.
    await emitAck(bobSocket, 'call:accept', { callId: call.id });
    await vi.waitFor(() => expect(types()).toContain('call-end'));
    expect(sent.at(-1)).toMatchObject({
      payload: { type: 'call-end', callId: call.id, reason: 'ANSWERED' },
    });
    await emitAck(adaSocket, 'call:end', { callId: call.id });
  });

  it('turns the alert into a missed call when the caller gives up', async () => {
    const call = await invite();
    await vi.waitFor(() => expect(types()).toContain('call'));
    await emitAck(adaSocket, 'call:reject', { callId: call.id });
    await vi.waitFor(() => expect(types()).toContain('call-end'));
    expect(sent.at(-1)).toMatchObject({
      payload: { type: 'call-end', callId: call.id, reason: 'CANCELLED', title: 'Ada Lovelace' },
    });
  });

  it('sends nothing to people who switched alerts off', async () => {
    await request(ctx.app)
      .patch('/api/v1/me/preferences')
      .set(bob.auth)
      .send({ desktopNotifications: false })
      .expect(200);
    const call = await invite();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(sent).toEqual([]);
    await emitAck(adaSocket, 'call:reject', { callId: call.id });
  });
});
