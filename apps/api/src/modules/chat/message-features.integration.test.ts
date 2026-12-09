import type { MessageDto } from '@zevora/contracts';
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
} from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

describe.skipIf(!integrationEnabled)('message features', () => {
  let ctx: TestContext;
  let sockets: SocketHarness;
  let ada: ChatUser;
  let bob: ChatUser;
  let cleo: ChatUser;
  const api = () => request(ctx.app);

  const connect = (user: ChatUser) => sockets.ready(user.token);
  const post = async (user: ChatUser, conversationId: string, body: string, extra = {}) =>
    (
      await api()
        .post(`/api/v1/conversations/${conversationId}/messages`)
        .set(user.auth)
        .send({ clientMessageId: crypto.randomUUID(), body, ...extra })
        .expect(201)
    ).body.message as MessageDto;
  const history = async (user: ChatUser, conversationId: string) =>
    (await api().get(`/api/v1/conversations/${conversationId}/messages`).set(user.auth).expect(200))
      .body.items as MessageDto[];

  beforeAll(async () => {
    ctx = await createTestContext();
    sockets = await startSockets(ctx);
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada Lovelace');
    bob = await makeUser(ctx, 'bob', 'Bob');
    cleo = await makeUser(ctx, 'cleo', 'Cleo');
  });
  afterAll(async () => {
    await sockets?.close();
    await ctx?.close();
  });

  describe('replies', () => {
    it('carries a quoted preview of the replied-to message', async () => {
      const convo = await direct(ctx, ada, bob);
      const first = await post(ada, convo.id, 'Are we on?');
      const reply = await post(bob, convo.id, 'Yes', { replyToMessageId: first.id });
      expect(reply.replyTo).toEqual({
        id: first.id,
        senderId: ada.id,
        type: 'TEXT',
        body: 'Are we on?',
        deletedForEveryone: false,
      });
    });

    it('hides the quoted text once the original is deleted for everyone', async () => {
      const convo = await direct(ctx, ada, bob);
      const first = await post(ada, convo.id, 'secret plan');
      await post(bob, convo.id, 'ok', { replyToMessageId: first.id });
      await api().delete(`/api/v1/messages/${first.id}?scope=everyone`).set(ada.auth).expect(204);
      const reply = (await history(bob, convo.id)).at(-1)!;
      expect(reply.replyTo).toMatchObject({ deletedForEveryone: true, body: null });
    });
  });

  describe('mentions', () => {
    it('keeps only members, dropping anyone outside the conversation', async () => {
      const group = (
        await api()
          .post('/api/v1/conversations/group')
          .set(ada.auth)
          .send({ title: 'Crew', memberIds: [bob.id] })
          .expect(201)
      ).body;
      const message = await post(ada, group.id, 'hi @bob @cleo', { mentions: [bob.id, cleo.id] });
      expect(message.metadata.mentions).toEqual([bob.id]);
    });
  });

  describe('reactions', () => {
    it('adds, replaces and removes one reaction per person, live', async () => {
      const convo = await direct(ctx, ada, bob);
      const message = await post(ada, convo.id, 'launch!');
      const watcher = await connect(bob);

      const added = next(watcher, 'message:updated');
      await api()
        .put(`/api/v1/messages/${message.id}/reaction`)
        .set(bob.auth)
        .send({ emoji: '🔥' })
        .expect(200);
      expect((await added).message.reactions).toEqual([{ emoji: '🔥', userIds: [bob.id] }]);

      // Changing it replaces, never stacks.
      const changed = await api()
        .put(`/api/v1/messages/${message.id}/reaction`)
        .set(bob.auth)
        .send({ emoji: '👍' })
        .expect(200);
      expect(changed.body.message.reactions).toEqual([{ emoji: '👍', userIds: [bob.id] }]);

      const both = await api()
        .put(`/api/v1/messages/${message.id}/reaction`)
        .set(ada.auth)
        .send({ emoji: '👍' })
        .expect(200);
      expect(both.body.message.reactions).toEqual([{ emoji: '👍', userIds: [bob.id, ada.id] }]);

      const removed = await api()
        .put(`/api/v1/messages/${message.id}/reaction`)
        .set(bob.auth)
        .send({ emoji: null })
        .expect(200);
      expect(removed.body.message.reactions).toEqual([{ emoji: '👍', userIds: [ada.id] }]);
    });

    it('rejects non-emoji text and non-members', async () => {
      const convo = await direct(ctx, ada, bob);
      const message = await post(ada, convo.id, 'hello');
      await api()
        .put(`/api/v1/messages/${message.id}/reaction`)
        .set(bob.auth)
        .send({ emoji: 'abc' })
        .expect(400);
      // 404, not 403: outsiders can't tell the message exists.
      await api()
        .put(`/api/v1/messages/${message.id}/reaction`)
        .set(cleo.auth)
        .send({ emoji: '🔥' })
        .expect(404);
    });

    it('shows reactions in history', async () => {
      const convo = await direct(ctx, ada, bob);
      const message = await post(ada, convo.id, 'hello');
      await api()
        .put(`/api/v1/messages/${message.id}/reaction`)
        .set(bob.auth)
        .send({ emoji: '❤️' })
        .expect(200);
      expect((await history(ada, convo.id))[0]!.reactions).toEqual([
        { emoji: '❤️', userIds: [bob.id] },
      ]);
    });
  });

  describe('editing', () => {
    it('lets only the sender edit, marks it edited and tells everyone', async () => {
      const convo = await direct(ctx, ada, bob);
      const message = await post(ada, convo.id, 'helo');
      const watcher = await connect(bob);

      await api()
        .patch(`/api/v1/messages/${message.id}`)
        .set(bob.auth)
        .send({ body: 'hacked' })
        .expect(404);

      const updated = next(watcher, 'message:updated');
      const edited = await api()
        .patch(`/api/v1/messages/${message.id}`)
        .set(ada.auth)
        .send({ body: 'hello' })
        .expect(200);
      expect(edited.body.message).toMatchObject({ body: 'hello' });
      expect(edited.body.message.editedAt).not.toBeNull();
      expect((await updated).message.body).toBe('hello');
    });

    it('stops allowing edits after 15 minutes', async () => {
      const convo = await direct(ctx, ada, bob);
      const message = await post(ada, convo.id, 'old');
      await ctx.container.prisma.message.update({
        where: { id: message.id },
        data: { createdAt: new Date(Date.now() - 16 * 60_000) },
      });
      await api()
        .patch(`/api/v1/messages/${message.id}`)
        .set(ada.auth)
        .send({ body: 'too late' })
        .expect(400);
    });
  });

  describe('deleting', () => {
    it('"for me" hides it from my history only and tells my other devices', async () => {
      const convo = await direct(ctx, ada, bob);
      const message = await post(ada, convo.id, 'oops');
      const myOtherDevice = await connect(bob);
      const hidden = next(myOtherDevice, 'message:removed');
      await api().delete(`/api/v1/messages/${message.id}?scope=me`).set(bob.auth).expect(204);
      expect(await hidden).toEqual({ conversationId: convo.id, messageId: message.id });
      expect(await history(bob, convo.id)).toHaveLength(0);
      expect(await history(ada, convo.id)).toHaveLength(1);
    });

    it('"for everyone" wipes the content for real and broadcasts a tombstone', async () => {
      const convo = await direct(ctx, ada, bob);
      const message = await post(ada, convo.id, 'wrong chat');
      await api()
        .put(`/api/v1/messages/${message.id}/reaction`)
        .set(bob.auth)
        .send({ emoji: '👍' })
        .expect(200);
      const watcher = await connect(bob);

      await api().delete(`/api/v1/messages/${message.id}?scope=everyone`).set(bob.auth).expect(404);
      const tombstone = next(watcher, 'message:updated');
      await api().delete(`/api/v1/messages/${message.id}?scope=everyone`).set(ada.auth).expect(204);
      expect((await tombstone).message).toMatchObject({
        deletedForEveryone: true,
        body: null,
        reactions: [],
      });
      const row = await ctx.container.prisma.message.findUniqueOrThrow({
        where: { id: message.id },
      });
      expect(row.body).toBeNull();
      // The slot stays so ordering is unbroken.
      expect((await history(bob, convo.id))[0]).toMatchObject({ seq: 1, deletedForEveryone: true });
    });

    it('limits "for everyone" to 48 hours', async () => {
      const convo = await direct(ctx, ada, bob);
      const message = await post(ada, convo.id, 'ancient');
      await ctx.container.prisma.message.update({
        where: { id: message.id },
        data: { createdAt: new Date(Date.now() - 49 * 3_600_000) },
      });
      await api().delete(`/api/v1/messages/${message.id}?scope=everyone`).set(ada.auth).expect(400);
    });
  });

  describe('forwarding', () => {
    it('copies a message into other chats marked as forwarded', async () => {
      const source = await direct(ctx, ada, bob);
      const target = await direct(ctx, ada, cleo);
      const message = await post(bob, source.id, 'worth sharing');
      const cleoSocket = await connect(cleo);
      const incoming = next(cleoSocket, 'message:new');

      const result = await api()
        .post(`/api/v1/messages/${message.id}/forward`)
        .set(ada.auth)
        .send({ conversationIds: [target.id] })
        .expect(201);
      expect(result.body.messages).toHaveLength(1);
      const forwarded = (await incoming).message;
      expect(forwarded).toMatchObject({
        body: 'worth sharing',
        forwarded: true,
        senderId: ada.id,
        conversationId: target.id,
      });
      expect(forwarded.replyToMessageId).toBeNull();
    });

    it('sends nowhere if any target is not yours', async () => {
      const source = await direct(ctx, ada, bob);
      const mine = await direct(ctx, ada, cleo);
      const others = await direct(ctx, bob, cleo);
      const message = await post(ada, source.id, 'hello');
      await api()
        .post(`/api/v1/messages/${message.id}/forward`)
        .set(ada.auth)
        .send({ conversationIds: [mine.id, others.id] })
        .expect(404);
      expect(await history(ada, mine.id)).toHaveLength(0);
    });

    it('cannot forward deleted messages or ones you cannot see', async () => {
      const source = await direct(ctx, ada, bob);
      const target = await direct(ctx, ada, cleo);
      const message = await post(ada, source.id, 'gone');
      await api().delete(`/api/v1/messages/${message.id}?scope=everyone`).set(ada.auth).expect(204);
      await api()
        .post(`/api/v1/messages/${message.id}/forward`)
        .set(ada.auth)
        .send({ conversationIds: [target.id] })
        .expect(400);
      await api()
        .post(`/api/v1/messages/${message.id}/forward`)
        .set(cleo.auth)
        .send({ conversationIds: [target.id] })
        .expect(404);
    });

    it('allows at most five targets', async () => {
      const source = await direct(ctx, ada, bob);
      const message = await post(ada, source.id, 'hello');
      await api()
        .post(`/api/v1/messages/${message.id}/forward`)
        .set(ada.auth)
        .send({ conversationIds: Array.from({ length: 6 }, () => crypto.randomUUID()) })
        .expect(400);
    });
  });

  describe('receipts', () => {
    it('tracks delivered then read, tells the sender, and never moves backwards', async () => {
      const convo = await direct(ctx, ada, bob);
      const sender = await connect(ada);
      const message = await post(ada, convo.id, 'ping');
      const receiver = await connect(bob);
      // Connecting counts as delivery of everything waiting.
      const afterConnect = await ctx.container.conversations.get(ada.id, convo.id);
      expect(afterConnect.members.find((m) => m.user.id === bob.id)).toMatchObject({
        lastDeliveredSeq: 1,
        lastReadSeq: 0,
      });

      const read = next(sender, 'receipt:update');
      await emitAck(receiver, 'message:read', { conversationId: convo.id, upToSeq: message.seq });
      expect(await read).toEqual({
        conversationId: convo.id,
        userId: bob.id,
        deliveredSeq: 1,
        readSeq: 1,
      });

      // Older or repeated acknowledgements change nothing and emit nothing.
      const quiet = never(sender, 'receipt:update');
      await emitAck(receiver, 'message:read', { conversationId: convo.id, upToSeq: 0 });
      await emitAck(receiver, 'message:delivered', { conversationId: convo.id, upToSeq: 1 });
      await quiet;
    });

    it('caps delivery at the real last message', async () => {
      const convo = await direct(ctx, ada, bob);
      await post(ada, convo.id, 'one');
      const receiver = await connect(bob);
      await emitAck(receiver, 'message:delivered', { conversationId: convo.id, upToSeq: 9999 });
      const dto = await ctx.container.conversations.get(bob.id, convo.id);
      expect(dto.members.find((m) => m.user.id === bob.id)!.lastDeliveredSeq).toBe(1);
    });

    it('does not accept receipts for conversations you are not in', async () => {
      const convo = await direct(ctx, ada, bob);
      await post(ada, convo.id, 'one');
      const outsider = await connect(cleo);
      const result = await emitAck(outsider, 'message:delivered', {
        conversationId: convo.id,
        upToSeq: 1,
      });
      expect(result.ok).toBe(false);
    });
  });
});
