import type { CallDto, CallSignal, IceServer, MessageDto } from '@zevora/contracts';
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
import { CallsService } from './calls.service.js';

type Granted = { call: CallDto; iceServers: IceServer[] };
const offer: CallSignal = { type: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' };
const answer: CallSignal = { type: 'answer', sdp: 'v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\n' };

describe.skipIf(!integrationEnabled)('one-to-one calls', () => {
  let ctx: TestContext;
  let sockets: SocketHarness;
  let ada: ChatUser;
  let bob: ChatUser;
  let cleo: ChatUser;
  let convo: { id: string };
  let adaSocket: ClientSocket;
  let bobSocket: ClientSocket;

  const history = async (user: ChatUser) =>
    (
      await request(ctx.app)
        .get(`/api/v1/conversations/${convo.id}/messages`)
        .set(user.auth)
        .expect(200)
    ).body.items as MessageDto[];
  const lastCallLine = async () =>
    (await history(ada)).filter((m) => m.metadata.event === 'CALL').at(-1);

  /** Ada rings Bob; resolves with the call once Bob's device is ringing. */
  const ring = async (kind: 'VOICE' | 'VIDEO' = 'VIDEO') => {
    const incoming = next(bobSocket, 'call:incoming');
    const res = await emitAck<Granted>(adaSocket, 'call:invite', {
      conversationId: convo.id,
      kind,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('invite failed');
    return { call: res.data.call, incoming: await incoming };
  };

  beforeAll(async () => {
    ctx = await createTestContext();
    sockets = await startSockets(ctx);
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada Lovelace');
    bob = await makeUser(ctx, 'bob', 'Bob');
    cleo = await makeUser(ctx, 'cleo', 'Cleo');
    convo = await direct(ctx, ada, bob);
    adaSocket = await sockets.ready(ada.token);
    bobSocket = await sockets.ready(bob.token);
  });
  afterAll(async () => {
    await sockets?.close();
    await ctx?.close();
  });

  it('rings the other person with who is calling', async () => {
    const { call, incoming } = await ring('VIDEO');
    expect(incoming.call).toMatchObject({ id: call.id, kind: 'VIDEO', status: 'RINGING' });
    expect(incoming.from).toMatchObject({ id: ada.id, displayName: 'Ada Lovelace' });
  });

  it('connects on accept and relays negotiation both ways', async () => {
    const { call } = await ring();
    const accepted = next(adaSocket, 'call:accepted');
    const ok = await emitAck<Granted>(bobSocket, 'call:accept', { callId: call.id });
    expect(ok.ok && ok.data.call.status).toBe('ACTIVE');
    expect((await accepted).callId).toBe(call.id);

    const gotOffer = next(bobSocket, 'call:signal');
    await emitAck(adaSocket, 'call:signal', { callId: call.id, data: offer });
    expect(await gotOffer).toEqual({ callId: call.id, data: offer });

    const gotAnswer = next(adaSocket, 'call:signal');
    await emitAck(bobSocket, 'call:signal', { callId: call.id, data: answer });
    expect(await gotAnswer).toEqual({ callId: call.id, data: answer });

    const candidate: CallSignal = {
      type: 'candidate',
      candidate: {
        candidate: 'candidate:1 1 udp 1 10.0.0.1 5000 typ host',
        sdpMid: '0',
        sdpMLineIndex: 0,
      },
    };
    const gotCandidate = next(bobSocket, 'call:signal');
    await emitAck(adaSocket, 'call:signal', { callId: call.id, data: candidate });
    expect((await gotCandidate).data).toEqual(candidate);
  });

  it('shares mute, camera and screen-share state with the other person', async () => {
    const { call } = await ring();
    await emitAck(bobSocket, 'call:accept', { callId: call.id });
    const state = next(bobSocket, 'call:media-state');
    adaSocket.emit('call:media-state', {
      callId: call.id,
      audio: false,
      video: true,
      screen: true,
    });
    expect(await state).toEqual({
      callId: call.id,
      userId: ada.id,
      audio: false,
      video: true,
      screen: true,
    });
  });

  it('ending a call tells both people and leaves a line in the chat', async () => {
    const { call } = await ring('VOICE');
    await emitAck(bobSocket, 'call:accept', { callId: call.id });
    const adaEnded = next(adaSocket, 'call:ended');
    const bobEnded = next(bobSocket, 'call:ended');
    await emitAck(bobSocket, 'call:end', { callId: call.id });
    expect(await adaEnded).toMatchObject({ callId: call.id, reason: 'ENDED' });
    expect(await bobEnded).toMatchObject({ callId: call.id, reason: 'ENDED' });

    const line = await lastCallLine();
    expect(line).toMatchObject({
      type: 'SYSTEM',
      metadata: { event: 'CALL', callKind: 'VOICE', outcome: 'ENDED', actorId: ada.id },
    });
    // Both people are free to call again.
    expect(
      (await emitAck(adaSocket, 'call:invite', { conversationId: convo.id, kind: 'VOICE' })).ok,
    ).toBe(true);
  });

  it('declining and cancelling are recorded differently', async () => {
    const first = await ring();
    const declined = next(adaSocket, 'call:ended');
    await emitAck(bobSocket, 'call:reject', { callId: first.call.id });
    expect((await declined).reason).toBe('DECLINED');
    expect((await lastCallLine())?.metadata.outcome).toBe('DECLINED');

    const second = await ring();
    const cancelled = next(bobSocket, 'call:ended');
    await emitAck(adaSocket, 'call:reject', { callId: second.call.id });
    expect((await cancelled).reason).toBe('CANCELLED');
    expect((await lastCallLine())?.metadata.outcome).toBe('CANCELLED');
  });

  it('cancels a ringing call when the caller disconnects', async () => {
    await ring();
    const ended = next(bobSocket, 'call:ended');
    adaSocket.disconnect();
    expect((await ended).reason).toBe('CANCELLED');
  });

  it("stops the person's other devices ringing once one answers", async () => {
    const bobPhone = await sockets.ready(bob.token);
    const phoneRinging = next(bobPhone, 'call:incoming');
    const { call } = await ring();
    await phoneRinging;
    const stopped = next(bobPhone, 'call:answered-elsewhere');
    await emitAck(bobSocket, 'call:accept', { callId: call.id });
    expect((await stopped).callId).toBe(call.id);
  });

  it('refuses a second call while either person is busy', async () => {
    await ring();
    const again = await emitAck(adaSocket, 'call:invite', {
      conversationId: convo.id,
      kind: 'VOICE',
    });
    expect(again).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

    const cleoChat = await direct(ctx, cleo, bob);
    const cleoSocket = await sockets.ready(cleo.token);
    const toBusyBob = await emitAck(cleoSocket, 'call:invite', {
      conversationId: cleoChat.id,
      kind: 'VOICE',
    });
    expect(toBusyBob).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('only the callee can accept, and only once', async () => {
    const { call } = await ring();
    expect(await emitAck(adaSocket, 'call:accept', { callId: call.id })).toMatchObject({
      ok: false,
    });
    expect((await emitAck(bobSocket, 'call:accept', { callId: call.id })).ok).toBe(true);
    expect(await emitAck(bobSocket, 'call:accept', { callId: call.id })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
  });

  it('keeps outsiders out of a call', async () => {
    const { call } = await ring();
    await emitAck(bobSocket, 'call:accept', { callId: call.id });
    const cleoSocket = await sockets.ready(cleo.token);
    for (const event of ['call:signal', 'call:end', 'call:accept']) {
      const res = await emitAck(cleoSocket, event, { callId: call.id, data: offer });
      expect(res).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    }
    await never(bobSocket, 'call:ended', 300);
  });

  it('only the device on the call may signal, and nothing is relayed before it connects', async () => {
    const { call } = await ring();
    // The caller can't send an offer while Bob has not picked up.
    expect(await emitAck(adaSocket, 'call:signal', { callId: call.id, data: offer })).toMatchObject(
      {
        ok: false,
        error: { code: 'CONFLICT' },
      },
    );
    await emitAck(bobSocket, 'call:accept', { callId: call.id });
    const otherAdaDevice = await sockets.ready(ada.token);
    expect(
      await emitAck(otherAdaDevice, 'call:signal', { callId: call.id, data: offer }),
    ).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('only allows one-to-one chats and members of them', async () => {
    const group = await request(ctx.app)
      .post('/api/v1/conversations/group')
      .set(ada.auth)
      .send({ title: 'Team', memberIds: [bob.id, cleo.id] })
      .expect(201);
    expect(
      await emitAck(adaSocket, 'call:invite', { conversationId: group.body.id, kind: 'VIDEO' }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });

    const cleoSocket = await sockets.ready(cleo.token);
    expect(
      await emitAck(cleoSocket, 'call:invite', { conversationId: convo.id, kind: 'VIDEO' }),
    ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('rejects malformed negotiation messages', async () => {
    const { call } = await ring();
    await emitAck(bobSocket, 'call:accept', { callId: call.id });
    expect(
      await emitAck(adaSocket, 'call:signal', {
        callId: call.id,
        data: { type: 'offer', sdp: 'x'.repeat(40_000) },
      }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
    expect(
      await emitAck(adaSocket, 'call:signal', { callId: call.id, data: { type: 'hack' } }),
    ).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });

  describe('ICE servers', () => {
    const service = (env: { STUN_URLS: string; TURN_URLS?: string; TURN_SHARED_SECRET?: string }) =>
      new CallsService(
        {} as never,
        {} as never,
        undefined,
        {} as never,
        {} as never,
        {} as never,
        env,
        {} as never,
      );

    it('hands out STUN only unless a relay is configured', () => {
      expect(service({ STUN_URLS: 'stun:a.example, stun:b.example' }).iceServers('u1')).toEqual([
        { urls: ['stun:a.example', 'stun:b.example'] },
      ]);
    });

    it('mints short-lived relay credentials per person', () => {
      const servers = service({
        STUN_URLS: 'stun:a.example',
        TURN_URLS: 'turn:relay.example:3478',
        TURN_SHARED_SECRET: 'super-secret-value',
      }).iceServers('user-1');
      const turn = servers[1]!;
      expect(turn.urls).toEqual(['turn:relay.example:3478']);
      expect(turn.username).toMatch(/^\d+:user-1$/);
      expect(turn.credential).toMatch(/^[A-Za-z0-9+/]+=*$/);
      const expiry = Number(turn.username!.split(':')[0]);
      expect(expiry).toBeGreaterThan(Date.now() / 1000);
      expect(expiry).toBeLessThanOrEqual(Date.now() / 1000 + 3601);
    });
  });
});
