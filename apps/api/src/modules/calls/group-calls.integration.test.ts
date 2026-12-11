import type { GroupCallDto, GroupCallJoin, MessageDto } from '@zevora/contracts';
import { TokenVerifier } from 'livekit-server-sdk';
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
  type ClientSocket,
  type SocketHarness,
} from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

const LIVEKIT = {
  LIVEKIT_URL: 'ws://localhost:7880',
  LIVEKIT_API_KEY: 'devkey',
  LIVEKIT_API_SECRET: 'devsecret-devsecret-devsecret-0123',
};

describe.skipIf(!integrationEnabled)('group calls', () => {
  let ctx: TestContext;
  let sockets: SocketHarness;
  let ada: ChatUser;
  let bob: ChatUser;
  let cleo: ChatUser;
  let dan: ChatUser;
  let group: string;
  let adaSocket: ClientSocket;
  let bobSocket: ClientSocket;
  let cleoSocket: ClientSocket;

  const history = async () =>
    (
      await request(ctx.app)
        .get(`/api/v1/conversations/${group}/messages`)
        .set(ada.auth)
        .expect(200)
    ).body.items as MessageDto[];

  beforeAll(async () => {
    ctx = await createTestContext({ env: LIVEKIT });
    sockets = await startSockets(ctx);
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada Lovelace');
    bob = await makeUser(ctx, 'bob', 'Bob');
    cleo = await makeUser(ctx, 'cleo', 'Cleo');
    dan = await makeUser(ctx, 'dan', 'Dan');
    const res = await request(ctx.app)
      .post('/api/v1/conversations/group')
      .set(ada.auth)
      .send({ title: 'Team', memberIds: [bob.id, cleo.id] })
      .expect(201);
    group = res.body.id;
    adaSocket = await sockets.ready(ada.token);
    bobSocket = await sockets.ready(bob.token);
    cleoSocket = await sockets.ready(cleo.token);
  });
  afterAll(async () => {
    await sockets?.close();
    await ctx?.close();
  });

  const start = (kind: 'VOICE' | 'VIDEO' = 'VIDEO') =>
    emitAck<GroupCallJoin>(adaSocket, 'groupcall:start', { conversationId: group, kind });

  it('turns people away once the call is as big as its plan allows', async () => {
    const plans = ctx.container.prisma.plan;
    const free = await plans.findUniqueOrThrow({ where: { key: 'free' } });
    const limits = free.limits as Record<string, unknown>;
    try {
      await plans.update({
        where: { key: 'free' },
        data: { limits: { ...limits, groupCallSize: 2 } },
      });
      await start();
      const join = (socket: ClientSocket) =>
        emitAck<GroupCallJoin>(socket, 'groupcall:join', { conversationId: group });
      expect((await join(bobSocket)).ok).toBe(true);
      expect(await join(cleoSocket)).toMatchObject({
        ok: false,
        error: { code: 'PLAN_LIMIT_REACHED' },
      });
      // Someone already on the call can still reconnect.
      expect((await join(bobSocket)).ok).toBe(true);
    } finally {
      await plans.update({ where: { key: 'free' }, data: { limits: free.limits as object } });
    }
  });

  it('rings everyone else and returns a room token for the starter', async () => {
    const bobRing = next(bobSocket, 'groupcall:incoming');
    const cleoRing = next(cleoSocket, 'groupcall:incoming');
    const res = await start();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect((await bobRing).from).toMatchObject({ id: ada.id });
    expect((await cleoRing).call.id).toBe(res.data.call.id);
    await never(adaSocket, 'groupcall:incoming', 200);

    expect(res.data.livekit.url).toBe(LIVEKIT.LIVEKIT_URL);
    const claims = await new TokenVerifier(
      LIVEKIT.LIVEKIT_API_KEY,
      LIVEKIT.LIVEKIT_API_SECRET,
    ).verify(res.data.livekit.token);
    expect(claims.sub).toBe(ada.id);
    expect(claims.name).toBe('Ada Lovelace');
    expect(claims.video).toMatchObject({
      room: `zevora-${group}`,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
    });
  });

  it('lets members join, keeps the roster, and records the call when the last person leaves', async () => {
    const started = await start('VOICE');
    expect(started.ok).toBe(true);

    const updated = next(adaSocket, 'groupcall:updated');
    const joined = await emitAck<GroupCallJoin>(bobSocket, 'groupcall:join', {
      conversationId: group,
    });
    expect(joined.ok && joined.data.call.participantIds.sort()).toEqual([ada.id, bob.id].sort());
    expect((await updated).call?.participantIds).toContain(bob.id);

    const state = await emitAck<{ call: GroupCallDto | null }>(cleoSocket, 'groupcall:state', {
      conversationId: group,
    });
    expect(state.ok && state.data.call?.participantIds).toHaveLength(2);

    const ended = new Promise<void>((resolve) =>
      cleoSocket.on('groupcall:updated', ({ call }) => {
        if (call === null) resolve();
      }),
    );
    await emitAck(adaSocket, 'groupcall:leave', { conversationId: group });
    await emitAck(bobSocket, 'groupcall:leave', { conversationId: group });
    await ended;

    const line = (await history()).find((m) => m.metadata.event === 'CALL');
    expect(line?.metadata).toMatchObject({
      group: true,
      callKind: 'VOICE',
      outcome: 'ENDED',
      participants: 2,
    });
  });

  it('starting a call that is already running just joins it', async () => {
    await start();
    const again = await emitAck<GroupCallJoin>(bobSocket, 'groupcall:start', {
      conversationId: group,
      kind: 'VIDEO',
    });
    expect(again.ok && again.data.call.participantIds).toHaveLength(2);
  });

  it('a call nobody joined is recorded as missed', async () => {
    await start();
    await emitAck(adaSocket, 'groupcall:leave', { conversationId: group });
    const line = (await history()).find((m) => m.metadata.event === 'CALL');
    expect(line?.metadata).toMatchObject({ group: true, outcome: 'MISSED' });
  });

  it('frees a seat when a device disconnects', async () => {
    await start();
    await emitAck(bobSocket, 'groupcall:join', { conversationId: group });
    const updated = next(adaSocket, 'groupcall:updated');
    bobSocket.disconnect();
    expect((await updated).call?.participantIds).toEqual([ada.id]);
  });

  it('keeps outsiders out and only allows group chats', async () => {
    await start();
    const danSocket = await sockets.ready(dan.token);
    expect(await emitAck(danSocket, 'groupcall:join', { conversationId: group })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(await emitAck(danSocket, 'groupcall:state', { conversationId: group })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });

    const dm = await direct(ctx, ada, bob);
    expect(
      await emitAck(adaSocket, 'groupcall:start', { conversationId: dm.id, kind: 'VOICE' }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });

  it('a person can only be on one call at a time', async () => {
    await start();
    const dm = await direct(ctx, bob, cleo);
    await emitAck(bobSocket, 'groupcall:join', { conversationId: group });
    expect(
      await emitAck(bobSocket, 'call:invite', { conversationId: dm.id, kind: 'VOICE' }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    // And joining something that isn't running fails cleanly.
    await emitAck(adaSocket, 'groupcall:leave', { conversationId: group });
    await emitAck(bobSocket, 'groupcall:leave', { conversationId: group });
    expect(await emitAck(cleoSocket, 'groupcall:join', { conversationId: group })).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });
});

describe.skipIf(!integrationEnabled)('group calls without LiveKit configured', () => {
  it('says so instead of failing obscurely', async () => {
    const ctx = await createTestContext();
    const sockets = await startSockets(ctx);
    try {
      await ctx.reset();
      const ada = await makeUser(ctx, 'ada', 'Ada');
      const bob = await makeUser(ctx, 'bob', 'Bob');
      const res = await request(ctx.app)
        .post('/api/v1/conversations/group')
        .set(ada.auth)
        .send({ title: 'T', memberIds: [bob.id] })
        .expect(201);
      const socket = await sockets.ready(ada.token);
      expect(
        await emitAck(socket, 'groupcall:start', { conversationId: res.body.id, kind: 'VOICE' }),
      ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    } finally {
      await sockets.close();
      await ctx.close();
    }
  });
});
