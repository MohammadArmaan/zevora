import type { MessageDto } from '@zevora/contracts';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
} from '../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../__tests__/integration.js';

describe.skipIf(!integrationEnabled)('realtime gateway', () => {
  let ctx: TestContext;
  let sockets: SocketHarness;
  let ada: ChatUser;
  let bob: ChatUser;
  let cleo: ChatUser;
  let open: ClientSocket[] = [];

  const connect = async (user: ChatUser) => {
    const socket = await sockets.ready(user.token);
    open.push(socket);
    return socket;
  };
  const send = (
    socket: ClientSocket,
    conversationId: string,
    body: string,
    id = crypto.randomUUID(),
  ) =>
    emitAck<{ message: MessageDto; duplicate: boolean }>(socket, 'message:send', {
      clientMessageId: id,
      conversationId,
      type: 'TEXT',
      body,
    });

  /** A DM only becomes visible to (and joined by) the recipient once it has a message. */
  const activeDirect = async (from: ChatUser, to: ChatUser) => {
    const convo = await direct(ctx, from, to);
    await request(ctx.app)
      .post(`/api/v1/conversations/${convo.id}/messages`)
      .set(from.auth)
      .send({ clientMessageId: crypto.randomUUID(), body: 'hi' })
      .expect(201);
    return convo;
  };

  beforeAll(async () => {
    ctx = await createTestContext();
    sockets = await startSockets(ctx);
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada');
    bob = await makeUser(ctx, 'bob', 'Bob');
    cleo = await makeUser(ctx, 'cleo', 'Cleo');
  });
  afterEach(() => {
    for (const socket of open) socket.close();
    open = [];
  });
  afterAll(async () => {
    await sockets?.close();
    await ctx?.close();
  });

  describe('handshake', () => {
    const rejection = (token: string | undefined) =>
      new Promise<string>((resolve, reject) => {
        const socket = sockets.connect(token as string);
        socket.once('connect_error', (error) => resolve(error.message));
        socket.once('connect', () => reject(new Error('connected without valid credentials')));
      });

    it('refuses missing, garbage and tampered tokens', async () => {
      expect(await rejection(undefined)).toBe('UNAUTHORIZED');
      expect(await rejection('not-a-jwt')).toBe('UNAUTHORIZED');
      const [h, p, s] = ada.token.split('.');
      expect(await rejection(`${h}.${p}.${s!.slice(0, -4)}AAAA`)).toBe('UNAUTHORIZED');
    });

    it('refuses a token whose session was signed out', async () => {
      await request(ctx.app)
        .delete('/api/v1/auth/sessions')
        .set(ada.auth)
        .set({ 'x-zevora-csrf': '1', origin: 'http://localhost:3000' })
        .expect(200);
      // "Sign out others" keeps the current one; revoke the current one directly instead.
      const sessions = await ctx.container.prisma.authSession.findMany({
        where: { userId: ada.id },
      });
      await ctx.container.sessions.revokeFamily(sessions[0]!.familyId, 'LOGOUT');
      expect(await rejection(ada.token)).toBe('UNAUTHORIZED');
    });

    it('accepts a valid token and reports how many conversations were joined', async () => {
      await direct(ctx, ada, bob);
      const socket = sockets.connect(ada.token);
      const ready = await next(socket, 'session:ready');
      open.push(socket);
      expect(ready).toMatchObject({ userId: ada.id, joinedConversationCount: 1 });
    });

    it('ends the connection when the session is revoked elsewhere', async () => {
      const socket = await connect(ada);
      const revoked = next(socket, 'session:revoked');
      const closed = new Promise<void>((resolve) => socket.once('disconnect', () => resolve()));
      const family = (
        await ctx.container.prisma.authSession.findFirstOrThrow({ where: { userId: ada.id } })
      ).familyId;
      await ctx.container.sessions.revokeFamily(family, 'REVOKED_BY_USER');
      expect(await revoked).toEqual({ reason: 'SESSION_REVOKED' });
      await closed;
    });
  });

  describe('messages', () => {
    it('delivers to every member and every device, and to nobody else', async () => {
      const convo = await direct(ctx, ada, bob);
      const adaPhone = await connect(ada);
      const adaLaptop = await connect(ada);
      const bobSocket = await connect(bob);
      const cleoSocket = await connect(cleo);

      const toBob = next(bobSocket, 'message:new');
      const toLaptop = next(adaLaptop, 'message:new');
      const leak = never(cleoSocket, 'message:new');
      const ack = await send(adaPhone, convo.id, 'hello bob');

      expect(ack).toMatchObject({
        ok: true,
        data: { duplicate: false, message: { seq: 1, body: 'hello bob', senderId: ada.id } },
      });
      expect((await toBob).message).toMatchObject({ body: 'hello bob', seq: 1 });
      expect((await toLaptop).message.body).toBe('hello bob');
      await leak;
    });

    it('acks only after the message is stored', async () => {
      const convo = await direct(ctx, ada, bob);
      const socket = await connect(ada);
      const ack = await send(socket, convo.id, 'durable');
      expect(ack.ok).toBe(true);
      // Text is stored encrypted, so it is found by conversation, not by its words.
      expect(
        await ctx.container.prisma.message.count({ where: { conversationId: convo.id } }),
      ).toBe(1);
    });

    it('treats a retry as a duplicate: same message back, nothing re-broadcast', async () => {
      const convo = await direct(ctx, ada, bob);
      const sender = await connect(ada);
      const receiver = await connect(bob);
      const id = crypto.randomUUID();
      const delivered = next(receiver, 'message:new');
      const first = await send(sender, convo.id, 'once', id);
      await delivered;
      const again = never(receiver, 'message:new');
      const retry = await send(sender, convo.id, 'once', id);
      await again;
      expect(retry).toMatchObject({ ok: true, data: { duplicate: true } });
      expect(retry.ok && first.ok && retry.data.message.id === first.data.message.id).toBe(true);
      expect(await ctx.container.prisma.message.count()).toBe(1);
    });

    it('rejects invalid payloads and non-members, always answering the ack', async () => {
      const convo = await direct(ctx, ada, bob);
      const intruder = await connect(cleo);
      expect(await send(intruder, convo.id, 'let me in')).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
      const socket = await connect(ada);
      expect(
        await emitAck(socket, 'message:send', { conversationId: convo.id, body: 'x' }),
      ).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED', retryable: false },
      });
      expect(await emitAck(socket, 'message:send', 'garbage')).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
      expect(await send(socket, convo.id, '   ')).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_FAILED' },
      });
      expect(await ctx.container.prisma.message.count()).toBe(0);
    });

    it('ignores a spoofed sender id in the payload', async () => {
      const convo = await direct(ctx, ada, bob);
      const socket = await connect(ada);
      const ack = await emitAck<{ message: MessageDto }>(socket, 'message:send', {
        clientMessageId: crypto.randomUUID(),
        conversationId: convo.id,
        body: 'mine',
        senderId: bob.id,
      });
      expect(ack.ok && ack.data.message.senderId).toBe(ada.id);
    });

    it('introduces a new DM to the recipient only when the first message arrives', async () => {
      const convo = await direct(ctx, ada, bob);
      const bobSocket = await connect(bob);
      const sender = await connect(ada);
      const joined = next(bobSocket, 'conversation:joined');
      const message = next(bobSocket, 'message:new');
      const unread = next(bobSocket, 'unread:changed');
      await send(sender, convo.id, 'first!');
      const { conversation } = await joined;
      expect(conversation).toMatchObject({
        id: convo.id,
        peer: { username: 'ada' },
        unreadCount: 1,
      });
      expect((await message).message.body).toBe('first!');
      expect(await unread).toEqual({ conversationId: convo.id, unreadCount: 1 });
    });

    it('delivers messages in a new group to members who are already connected', async () => {
      const bobSocket = await connect(bob);
      const joined = next(bobSocket, 'conversation:joined');
      const created = await request(ctx.app)
        .post('/api/v1/conversations/group')
        .set(ada.auth)
        .send({ title: 'Crew', memberIds: [bob.id, cleo.id] })
        .expect(201);
      expect((await joined).conversation.title).toBe('Crew');
      const incoming = next(bobSocket, 'message:new');
      const adaSocket = await connect(ada);
      await send(adaSocket, created.body.id, 'welcome');
      expect((await incoming).message.body).toBe('welcome');
    });

    it('sends over REST reach connected sockets too (one implementation)', async () => {
      const convo = await direct(ctx, ada, bob);
      const bobSocket = await connect(bob);
      const incoming = next(bobSocket, 'message:new');
      await request(ctx.app)
        .post(`/api/v1/conversations/${convo.id}/messages`)
        .set(ada.auth)
        .send({ clientMessageId: crypto.randomUUID(), body: 'via rest' })
        .expect(201);
      expect((await incoming).message.body).toBe('via rest');
    });

    it('rate limits bursts per conversation with a retryable error', async () => {
      const convo = await direct(ctx, ada, bob);
      const socket = await connect(ada);
      const acks = await Promise.all(
        Array.from({ length: 10 }, (_, i) => send(socket, convo.id, `b${i}`)),
      );
      const limited = acks.filter((a) => !a.ok && a.error.code === 'RATE_LIMITED');
      expect(limited.length).toBeGreaterThanOrEqual(4);
      expect(limited.every((a) => !a.ok && a.error.retryable)).toBe(true);
      expect(acks.filter((a) => a.ok).length).toBeLessThanOrEqual(5);
    });
  });

  describe('reading', () => {
    it('syncs unread counts to the reader’s other devices', async () => {
      const convo = await direct(ctx, ada, bob);
      const sender = await connect(ada);
      await send(sender, convo.id, 'a');
      await send(sender, convo.id, 'b');
      const phone = await connect(bob);
      const laptop = await connect(bob);
      const synced = next(laptop, 'unread:changed');
      const ack = await emitAck<{ unreadCount: number }>(phone, 'message:read', {
        conversationId: convo.id,
        upToSeq: 2,
      });
      expect(ack).toEqual({ ok: true, data: { unreadCount: 0 } });
      expect(await synced).toEqual({ conversationId: convo.id, unreadCount: 0 });
    });

    it('does not let non-members mark a conversation read', async () => {
      const convo = await direct(ctx, ada, bob);
      const intruder = await connect(cleo);
      expect(
        await emitAck(intruder, 'message:read', { conversationId: convo.id, upToSeq: 1 }),
      ).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
    });
  });

  describe('typing', () => {
    it('tells the other members, not the typist, and stops on send', async () => {
      const convo = await activeDirect(ada, bob);
      const typist = await connect(ada);
      const watcher = await connect(bob);
      const outsider = await connect(cleo);
      const echo = never(typist, 'typing:update');
      const leak = never(outsider, 'typing:update');

      const started = next(watcher, 'typing:update');
      typist.emit('typing:start', { conversationId: convo.id });
      expect(await started).toEqual({ conversationId: convo.id, userId: ada.id, isTyping: true });

      const stopped = next(watcher, 'typing:update');
      await send(typist, convo.id, 'done typing');
      expect(await stopped).toEqual({ conversationId: convo.id, userId: ada.id, isTyping: false });
      await Promise.all([echo, leak]);
    });

    it('ignores typing in conversations the user does not belong to', async () => {
      const convo = await activeDirect(ada, bob);
      const watcher = await connect(bob);
      const outsider = await connect(cleo);
      const silent = never(watcher, 'typing:update');
      outsider.emit('typing:start', { conversationId: convo.id });
      await silent;
    });

    it('clears typing when the typist disconnects', async () => {
      const convo = await activeDirect(ada, bob);
      const typist = await connect(ada);
      const watcher = await connect(bob);
      const started = next(watcher, 'typing:update');
      typist.emit('typing:start', { conversationId: convo.id });
      await started;
      const stopped = next(watcher, 'typing:update');
      typist.close();
      expect(await stopped).toMatchObject({ isTyping: false });
    });
  });

  describe('presence', () => {
    it('reports online/offline across devices, only for people you share a chat with', async () => {
      await direct(ctx, ada, bob);
      const adaSocket = await connect(ada);
      const bobPhone = await connect(bob);

      const snap = await emitAck<{ users: { userId: string; state: string }[] }>(
        adaSocket,
        'presence:subscribe',
        {
          userIds: [bob.id, cleo.id],
        },
      );
      // Cleo shares no conversation with Ada, so she is not revealed at all (not even as offline).
      expect(snap).toEqual({ ok: true, data: { users: [{ userId: bob.id, state: 'online' }] } });

      // A second device keeps Bob online when the first goes away…
      const bobLaptop = await connect(bob);
      const quiet = never(adaSocket, 'presence:changed', 600);
      bobPhone.close();
      await quiet;

      // …and he goes offline (with a last-seen time) only when the last one disconnects.
      const offline = next(adaSocket, 'presence:changed');
      bobLaptop.close();
      const change = await offline;
      expect(change).toMatchObject({ userId: bob.id, state: 'offline' });
      expect(Date.parse(change.lastSeenAt!)).toBeGreaterThan(Date.now() - 5000);
    });

    it('shows away only when every device is away, and online again when one returns', async () => {
      await direct(ctx, ada, bob);
      const adaSocket = await connect(ada);
      await emitAck(adaSocket, 'presence:subscribe', { userIds: [bob.id] });
      const bobSocket = await connect(bob);

      const away = next(adaSocket, 'presence:changed');
      bobSocket.emit('presence:update', { state: 'away' });
      expect(await away).toMatchObject({ userId: bob.id, state: 'away' });

      const back = next(adaSocket, 'presence:changed');
      bobSocket.emit('presence:update', { state: 'online' });
      expect(await back).toMatchObject({ userId: bob.id, state: 'online' });
    });

    it('hides last seen from people when the user chose NOBODY', async () => {
      await direct(ctx, ada, bob);
      await request(ctx.app)
        .patch('/api/v1/me/profile')
        .set(bob.auth)
        .send({ lastSeenVisibility: 'NOBODY' })
        .expect(200);
      const adaSocket = await connect(ada);
      await emitAck(adaSocket, 'presence:subscribe', { userIds: [bob.id] });
      const bobSocket = await connect(bob);
      await never(adaSocket, 'presence:changed', 100).catch(() => undefined);
      const offline = next(adaSocket, 'presence:changed');
      bobSocket.close();
      const change = await offline;
      expect(change.state).toBe('offline');
      expect(change.lastSeenAt).toBeUndefined();
    });

    it('stops sending updates after unsubscribe', async () => {
      await direct(ctx, ada, bob);
      const adaSocket = await connect(ada);
      await emitAck(adaSocket, 'presence:subscribe', { userIds: [bob.id] });
      adaSocket.emit('presence:unsubscribe', { userIds: [bob.id] });
      await new Promise((r) => setTimeout(r, 100));
      const silent = never(adaSocket, 'presence:changed', 500);
      (await connect(bob)).close();
      await silent;
    });
  });

  describe('token refresh', () => {
    it('accepts a fresh token for the same session and rejects one from another session', async () => {
      const socket = await connect(ada);
      expect(await emitAck(socket, 'auth:refresh', { token: ada.token })).toEqual({
        ok: true,
        data: {},
      });
      expect(await emitAck(socket, 'auth:refresh', { token: bob.token })).toMatchObject({
        ok: false,
        error: { code: 'UNAUTHENTICATED' },
      });
      expect(await emitAck(socket, 'auth:refresh', { token: 'junk' })).toMatchObject({ ok: false });
    });
  });
});
