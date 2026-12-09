import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  direct,
  emitAck,
  makeUser,
  never,
  next,
  startSockets,
  type ChatUser,
  type SocketHarness,
} from '../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../__tests__/integration.js';

/**
 * Two API instances sharing Postgres and Redis, with the Socket.IO Redis adapter on:
 * what happens on one must reach people connected to the other (docs/SOCKET_EVENTS.md §9).
 */
describe.skipIf(!integrationEnabled)('two API instances behind the Redis adapter', () => {
  let a: TestContext;
  let b: TestContext;
  let socketsA: SocketHarness;
  let socketsB: SocketHarness;
  let ada: ChatUser;
  let bob: ChatUser;

  beforeAll(async () => {
    a = await createTestContext({ env: { SOCKET_REDIS_ADAPTER: 'true' } });
    b = await createTestContext({ env: { SOCKET_REDIS_ADAPTER: 'true' } });
    socketsA = await startSockets(a);
    socketsB = await startSockets(b);
  });
  beforeEach(async () => {
    await a.reset();
    ada = await makeUser(a, 'ada');
    bob = await makeUser(a, 'bob');
  });
  afterAll(async () => {
    // Let fire-and-forget adapter publishes (e.g. receipts sent on connect) finish before Redis closes.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await socketsA?.close();
    await socketsB?.close();
    await a?.close();
    await b?.close();
  });

  const activeDirect = async () => {
    const convo = await direct(a, ada, bob);
    await request(a.app)
      .post(`/api/v1/conversations/${convo.id}/messages`)
      .set(ada.auth)
      .send({ clientMessageId: crypto.randomUUID(), body: 'hi' })
      .expect(201);
    return convo;
  };

  it('delivers a message sent on instance A to a user connected to instance B', async () => {
    const convo = await activeDirect();
    const bobOnB = await socketsB.ready(bob.token);
    const adaOnA = await socketsA.ready(ada.token);
    const incoming = next(bobOnB, 'message:new');
    const ack = await emitAck(adaOnA, 'message:send', {
      clientMessageId: crypto.randomUUID(),
      conversationId: convo.id,
      body: 'across instances',
    });
    expect(ack.ok).toBe(true);
    expect((await incoming).message.body).toBe('across instances');
  });

  it('joins sockets on the other instance to a new group', async () => {
    const bobOnB = await socketsB.ready(bob.token);
    const joined = next(bobOnB, 'conversation:joined');
    const group = await request(a.app)
      .post('/api/v1/conversations/group')
      .set(ada.auth)
      .send({ title: 'Cross', memberIds: [bob.id] })
      .expect(201);
    expect((await joined).conversation.id).toBe(group.body.id);
    const incoming = next(bobOnB, 'message:new');
    await request(a.app)
      .post(`/api/v1/conversations/${group.body.id}/messages`)
      .set(ada.auth)
      .send({ clientMessageId: crypto.randomUUID(), body: 'welcome' })
      .expect(201);
    expect((await incoming).message.body).toBe('welcome');
  });

  it('shows presence changes across instances', async () => {
    await activeDirect();
    const adaOnA = await socketsA.ready(ada.token);
    await emitAck(adaOnA, 'presence:subscribe', { userIds: [bob.id] });
    const online = next(adaOnA, 'presence:changed');
    const bobOnB = await socketsB.ready(bob.token);
    expect(await online).toMatchObject({ userId: bob.id, state: 'online' });
    const offline = next(adaOnA, 'presence:changed');
    bobOnB.close();
    expect(await offline).toMatchObject({ userId: bob.id, state: 'offline' });
  });

  it('keeps people connected on the other instance out of conversations they are not in', async () => {
    const convo = await activeDirect();
    const cleo = await makeUser(a, 'cleo');
    const cleoOnB = await socketsB.ready(cleo.token);
    const silent = never(cleoOnB, 'message:new');
    await request(a.app)
      .post(`/api/v1/conversations/${convo.id}/messages`)
      .set(ada.auth)
      .send({ clientMessageId: crypto.randomUUID(), body: 'private' })
      .expect(201);
    await silent;
  });

  it('disconnects a revoked session on the other instance', async () => {
    const bobOnB = await socketsB.ready(bob.token);
    const revoked = next(bobOnB, 'session:revoked');
    const family = (
      await a.container.prisma.authSession.findFirstOrThrow({ where: { userId: bob.id } })
    ).familyId;
    await a.container.sessions.revokeFamily(family, 'REVOKED_BY_USER');
    expect(await revoked).toEqual({ reason: 'SESSION_REVOKED' });
  });
});
