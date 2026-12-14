import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { direct, makeUser, sendVia, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

describe.skipIf(!integrationEnabled)('conversations & messages (REST)', () => {
  let ctx: TestContext;
  let ada: ChatUser;
  let bob: ChatUser;
  let cleo: ChatUser;
  const api = () => request(ctx.app);

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada Lovelace');
    bob = await makeUser(ctx, 'bob', 'Bob');
    cleo = await makeUser(ctx, 'cleo', 'Cleo');
  });
  afterAll(async () => {
    await ctx?.close();
  });

  describe('finding people', () => {
    it('finds a user by exact username only', async () => {
      const found = await api().get('/api/v1/users/search?q=@BOB').set(ada.auth).expect(200);
      expect(found.body.items).toEqual([
        {
          id: bob.id,
          username: 'bob',
          displayName: 'Bob',
          avatarUrl: null,
          about: null,
          motto: null,
          memberSince: expect.any(String),
        },
      ]);
      // No prefix / fuzzy matching, and no email lookups: the directory can't be browsed.
      expect(
        (await api().get('/api/v1/users/search?q=bo').set(ada.auth).expect(200)).body.items,
      ).toEqual([]);
      expect(
        (await api().get('/api/v1/users/search?q=bob@example.com').set(ada.auth).expect(200)).body
          .items,
      ).toEqual([]);
      // Never returns yourself.
      expect(
        (await api().get('/api/v1/users/search?q=ada').set(ada.auth).expect(200)).body.items,
      ).toEqual([]);
      await api().get('/api/v1/users/search?q=bob').expect(401);
    });
  });

  describe('direct conversations', () => {
    it('is idempotent: the same two people always share one conversation', async () => {
      const first = await direct(ctx, ada, bob);
      const again = await direct(ctx, ada, bob);
      const reverse = await direct(ctx, bob, ada);
      expect(again.id).toBe(first.id);
      expect(reverse.id).toBe(first.id);
      expect(first).toMatchObject({
        type: 'DIRECT',
        peer: { id: bob.id, username: 'bob' },
        lastSeq: 0,
      });
      expect(await ctx.container.prisma.conversation.count()).toBe(1);
    });

    it('survives two people starting the chat at the same moment', async () => {
      const [a, b] = await Promise.all([direct(ctx, ada, bob), direct(ctx, bob, ada)]);
      expect(a.id).toBe(b.id);
      expect(await ctx.container.prisma.conversation.count()).toBe(1);
    });

    it('rejects chatting with yourself or with someone who does not exist', async () => {
      await api()
        .post('/api/v1/conversations/direct')
        .set(ada.auth)
        .send({ userId: ada.id })
        .expect(400);
      await api()
        .post('/api/v1/conversations/direct')
        .set(ada.auth)
        .send({ userId: crypto.randomUUID() })
        .expect(404);
    });

    it('stays invisible to the other person until the first message (no unsolicited empty chats)', async () => {
      const convo = await direct(ctx, ada, bob);
      expect(
        (await api().get('/api/v1/conversations').set(ada.auth).expect(200)).body.items,
      ).toHaveLength(1);
      expect(
        (await api().get('/api/v1/conversations').set(bob.auth).expect(200)).body.items,
      ).toHaveLength(0);

      await sendVia(ctx, ada, convo.id, 'hello').expect(201);
      const bobsList = (await api().get('/api/v1/conversations').set(bob.auth).expect(200)).body
        .items;
      expect(bobsList).toHaveLength(1);
      expect(bobsList[0]).toMatchObject({ unreadCount: 1, peer: { username: 'ada' } });
      expect(bobsList[0].lastMessage).toMatchObject({ body: 'hello', seq: 1 });
    });
  });

  describe('group conversations', () => {
    it('creates a group with a system message and shows it to every member', async () => {
      const res = await api()
        .post('/api/v1/conversations/group')
        .set(ada.auth)
        .send({ title: '  Team Zevora ', memberIds: [bob.id, cleo.id, bob.id, ada.id] })
        .expect(201);
      expect(res.body).toMatchObject({
        type: 'GROUP',
        title: 'Team Zevora',
        lastSeq: 1,
        unreadCount: 0,
      });
      expect(
        res.body.members.map((m: { user: { username: string }; role: string }) => [
          m.user.username,
          m.role,
        ]),
      ).toEqual([
        ['ada', 'OWNER'],
        ['bob', 'MEMBER'],
        ['cleo', 'MEMBER'],
      ]);
      expect(res.body.lastMessage).toMatchObject({
        type: 'SYSTEM',
        senderId: null,
        metadata: { event: 'GROUP_CREATED' },
      });
      for (const user of [bob, cleo]) {
        expect(
          (await api().get('/api/v1/conversations').set(user.auth).expect(200)).body.items,
        ).toHaveLength(1);
      }
    });

    it('validates members and titles', async () => {
      await api()
        .post('/api/v1/conversations/group')
        .set(ada.auth)
        .send({ title: '', memberIds: [bob.id] })
        .expect(400);
      await api()
        .post('/api/v1/conversations/group')
        .set(ada.auth)
        .send({ title: 'x', memberIds: [] })
        .expect(400);
      await api()
        .post('/api/v1/conversations/group')
        .set(ada.auth)
        .send({ title: 'x', memberIds: [ada.id] })
        .expect(400);
      await api()
        .post('/api/v1/conversations/group')
        .set(ada.auth)
        .send({ title: 'x', memberIds: [crypto.randomUUID()] })
        .expect(400);
    });
  });

  describe('sending', () => {
    it('assigns gap-free sequence numbers and stores the message', async () => {
      const { id } = await direct(ctx, ada, bob);
      const first = await sendVia(ctx, ada, id, '  one  ').expect(201);
      const second = await sendVia(ctx, bob, id, 'two').expect(201);
      expect(first.body.message).toMatchObject({
        seq: 1,
        body: 'one',
        senderId: ada.id,
        type: 'TEXT',
      });
      expect(second.body.message).toMatchObject({ seq: 2, body: 'two', senderId: bob.id });
    });

    it('is idempotent: retrying with the same clientMessageId never duplicates', async () => {
      const { id } = await direct(ctx, ada, bob);
      const clientMessageId = crypto.randomUUID();
      const a = await sendVia(ctx, ada, id, 'once', clientMessageId).expect(201);
      const b = await sendVia(ctx, ada, id, 'once', clientMessageId).expect(200);
      expect(b.body.duplicate).toBe(true);
      expect(b.body.message.id).toBe(a.body.message.id);
      expect(await ctx.container.prisma.message.count()).toBe(1);
      // Reusing a key in another conversation is refused instead of silently returning old data.
      const other = await direct(ctx, ada, cleo);
      await sendVia(ctx, ada, other.id, 'x', clientMessageId).expect(409);
    });

    it('keeps sequence numbers unique and gap-free under concurrent sends', async () => {
      const { id } = await direct(ctx, ada, bob);
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) => sendVia(ctx, i % 2 ? ada : bob, id, `m${i}`)),
      );
      expect(results.every((r) => r.status === 201)).toBe(true);
      const seqs = results.map((r) => r.body.message.seq as number).sort((x, y) => x - y);
      expect(seqs).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    });

    it('also deduplicates a retry that races the original', async () => {
      const { id } = await direct(ctx, ada, bob);
      const clientMessageId = crypto.randomUUID();
      const [a, b] = await Promise.all([
        sendVia(ctx, ada, id, 'race', clientMessageId),
        sendVia(ctx, ada, id, 'race', clientMessageId),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 201]);
      expect(a.body.message.id).toBe(b.body.message.id);
      expect(await ctx.container.prisma.message.count()).toBe(1);
    });

    it('validates the payload and ignores attempts to set the sender', async () => {
      const { id } = await direct(ctx, ada, bob);
      const url = `/api/v1/conversations/${id}/messages`;
      await api()
        .post(url)
        .set(ada.auth)
        .send({ clientMessageId: crypto.randomUUID(), body: '   ' })
        .expect(400);
      await api()
        .post(url)
        .set(ada.auth)
        .send({ clientMessageId: crypto.randomUUID(), body: 'x'.repeat(4001) })
        .expect(400);
      await api().post(url).set(ada.auth).send({ body: 'no id' }).expect(400);
      await api().post(url).set(ada.auth).send({ clientMessageId: 'nope', body: 'hi' }).expect(400);
      await api()
        .post(url)
        .set(ada.auth)
        .send({ clientMessageId: crypto.randomUUID(), body: 'hi', type: 'IMAGE' })
        .expect(400);
      const spoof = await api()
        .post(url)
        .set(ada.auth)
        .send({ clientMessageId: crypto.randomUUID(), body: 'hi', senderId: bob.id, seq: 99 })
        .expect(201);
      expect(spoof.body.message).toMatchObject({ senderId: ada.id, seq: 1 });
    });

    it('supports replies only to messages in the same conversation', async () => {
      const a = await direct(ctx, ada, bob);
      const b = await direct(ctx, ada, cleo);
      const root = (await sendVia(ctx, ada, a.id, 'root').expect(201)).body.message;
      const url = (id: string) => `/api/v1/conversations/${id}/messages`;
      const ok = await api()
        .post(url(a.id))
        .set(bob.auth)
        .send({ clientMessageId: crypto.randomUUID(), body: 're', replyToMessageId: root.id })
        .expect(201);
      expect(ok.body.message.replyToMessageId).toBe(root.id);
      await api()
        .post(url(b.id))
        .set(ada.auth)
        .send({ clientMessageId: crypto.randomUUID(), body: 'bad', replyToMessageId: root.id })
        .expect(400);
    });
  });

  describe('authorization', () => {
    it('hides conversations from non-members (404, never 403)', async () => {
      const { id } = await direct(ctx, ada, bob);
      await sendVia(ctx, ada, id, 'secret').expect(201);
      await api().get(`/api/v1/conversations/${id}`).set(cleo.auth).expect(404);
      await api().get(`/api/v1/conversations/${id}/messages`).set(cleo.auth).expect(404);
      await sendVia(ctx, cleo, id, 'intruder').expect(404);
      await api()
        .post(`/api/v1/conversations/${id}/read`)
        .set(cleo.auth)
        .send({ upToSeq: 1 })
        .expect(404);
      expect(await ctx.container.prisma.message.count()).toBe(1);
    });

    it('requires authentication and well-formed ids', async () => {
      await api().get('/api/v1/conversations').expect(401);
      await api().get('/api/v1/conversations/not-a-uuid').set(ada.auth).expect(400);
    });
  });

  describe('history', () => {
    it('pages backwards and forwards, oldest first within a page', async () => {
      const { id } = await direct(ctx, ada, bob);
      for (let i = 1; i <= 12; i++) await sendVia(ctx, i % 2 ? ada : bob, id, `m${i}`).expect(201);
      const history = (query: string) =>
        api()
          .get(`/api/v1/conversations/${id}/messages?${query}`)
          .set(bob.auth)
          .expect(200)
          .then((r) => r.body);

      const latest = await history('limit=5');
      expect(latest.items.map((m: { seq: number }) => m.seq)).toEqual([8, 9, 10, 11, 12]);
      expect(latest.hasMore).toBe(true);

      const older = await history('limit=5&beforeSeq=8');
      expect(older.items.map((m: { seq: number }) => m.seq)).toEqual([3, 4, 5, 6, 7]);
      const oldest = await history('limit=5&beforeSeq=3');
      expect(oldest.items.map((m: { seq: number }) => m.seq)).toEqual([1, 2]);
      expect(oldest.hasMore).toBe(false);

      // Gap recovery after reconnecting: everything after what the client already has.
      const gap = await history('afterSeq=9&limit=50');
      expect(gap.items.map((m: { seq: number }) => m.seq)).toEqual([10, 11, 12]);
      expect(gap.hasMore).toBe(false);

      await api()
        .get(`/api/v1/conversations/${id}/messages?beforeSeq=5&afterSeq=2`)
        .set(bob.auth)
        .expect(400);
    });

    it('does not show members messages from before they joined or after they cleared', async () => {
      const { id } = await direct(ctx, ada, bob);
      for (let i = 1; i <= 4; i++) await sendVia(ctx, ada, id, `m${i}`).expect(201);
      await ctx.container.prisma.conversationMember.update({
        where: { conversationId_userId: { conversationId: id, userId: bob.id } },
        data: { clearedAtSeq: 2 },
      });
      const page = (
        await api().get(`/api/v1/conversations/${id}/messages`).set(bob.auth).expect(200)
      ).body;
      expect(page.items.map((m: { seq: number }) => m.seq)).toEqual([3, 4]);
    });
  });

  describe('unread counts', () => {
    it('counts for recipients, resets for the sender, and recomputes on read', async () => {
      const { id } = await direct(ctx, ada, bob);
      for (let i = 0; i < 3; i++) await sendVia(ctx, ada, id, `m${i}`).expect(201);
      const unread = async (user: ChatUser) =>
        (await api().get(`/api/v1/conversations/${id}`).set(user.auth).expect(200)).body
          .unreadCount;
      expect(await unread(bob)).toBe(3);
      expect(await unread(ada)).toBe(0);

      const partial = await api()
        .post(`/api/v1/conversations/${id}/read`)
        .set(bob.auth)
        .send({ upToSeq: 2 })
        .expect(200);
      expect(partial.body.unreadCount).toBe(1);
      // Going backwards never "un-reads"; going past the end is clamped.
      expect(
        (
          await api()
            .post(`/api/v1/conversations/${id}/read`)
            .set(bob.auth)
            .send({ upToSeq: 1 })
            .expect(200)
        ).body.unreadCount,
      ).toBe(1);
      expect(
        (
          await api()
            .post(`/api/v1/conversations/${id}/read`)
            .set(bob.auth)
            .send({ upToSeq: 999 })
            .expect(200)
        ).body.unreadCount,
      ).toBe(0);

      // Replying marks everything the replier has seen as read.
      await sendVia(ctx, ada, id, 'again').expect(201);
      expect(await unread(bob)).toBe(1);
      await sendVia(ctx, bob, id, 'reply').expect(201);
      expect(await unread(bob)).toBe(0);
    });

    it('reads every chat at once', async () => {
      const first = await direct(ctx, ada, bob);
      for (let i = 0; i < 2; i++) await sendVia(ctx, ada, first.id, `a${i}`).expect(201);
      const done = await api().post('/api/v1/conversations/read-all').set(bob.auth).expect(200);
      expect(done.body.conversations).toBeGreaterThanOrEqual(1);
      const after = await api().get(`/api/v1/conversations/${first.id}`).set(bob.auth).expect(200);
      expect(after.body.unreadCount).toBe(0);
    });
  });

  describe('sync', () => {
    it('returns only conversations that changed since the cursor', async () => {
      const a = await direct(ctx, ada, bob);
      const b = await direct(ctx, ada, cleo);
      await sendVia(ctx, ada, a.id, 'old').expect(201);
      await sendVia(ctx, ada, b.id, 'old').expect(201);
      const cursor = (await api().get('/api/v1/sync').set(ada.auth).expect(200)).body
        .serverTime as string;
      await new Promise((r) => setTimeout(r, 15));
      await sendVia(ctx, bob, a.id, 'new').expect(201);
      const changed = (
        await api()
          .get(`/api/v1/sync?cursor=${encodeURIComponent(cursor)}`)
          .set(ada.auth)
          .expect(200)
      ).body;
      expect(changed.conversations.map((c: { id: string }) => c.id)).toEqual([a.id]);
      expect(changed.conversations[0].lastSeq).toBe(2);
      await api().get('/api/v1/sync?cursor=yesterday').set(ada.auth).expect(400);
    });
  });
});
