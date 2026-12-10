import { ASSISTANT_MENTION } from '@zevora/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { direct, makeUser, sendVia, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';
import type { LlmProvider, LlmRequest } from './llm.js';

describe('assistant mention', () => {
  it('matches @zevora and @zevoraAI only', () => {
    for (const yes of ['@zevora hi', 'yo @ZevoraAI', 'ask @zevora.']) {
      expect(ASSISTANT_MENTION.test(yes)).toBe(true);
    }
    for (const no of ['@zevorafan', 'me@zevora.com', '@zevora.dev', 'zevora']) {
      expect(ASSISTANT_MENTION.test(no)).toBe(false);
    }
  });
});

describe.skipIf(!integrationEnabled)('Zevora AI', () => {
  const calls: LlmRequest[] = [];
  const llm: LlmProvider = {
    generate: (req) => {
      calls.push(req);
      return Promise.resolve(req.json ? '{"suggestions":["a","b","c","d"]}' : 'roasted');
    },
  };
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({ llm });
  });
  beforeEach(async () => {
    await ctx.reset();
    calls.length = 0;
  });
  afterAll(() => ctx?.close());

  const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
  const history = async (user: ChatUser, id: string) =>
    (await request(ctx.app).get(`/api/v1/conversations/${id}/messages`).set(user.auth).expect(200))
      .body.items as Array<{
      id: string;
      body: string;
      senderId: string | null;
      metadata: Record<string, unknown>;
    }>;
  const setup = async () => {
    const ada = await makeUser(ctx, 'ada', 'Ada');
    const bob = await makeUser(ctx, 'bob', 'Bob');
    return { ada, bob, chat: await direct(ctx, ada, bob) };
  };

  it('replies in the chat when mentioned, and the asker may delete the reply', async () => {
    const { ada, bob, chat } = await setup();
    await sendVia(ctx, ada, chat.id, 'no mention here').expect(201);
    await settle();
    expect(calls).toHaveLength(0);

    await sendVia(ctx, ada, chat.id, '@zevora say something').expect(201);
    await settle();
    const reply = (await history(bob, chat.id)).at(-1)!;
    expect(reply).toMatchObject({ body: 'roasted', senderId: null, metadata: { ai: true } });

    const remove = (user: ChatUser) =>
      request(ctx.app).delete(`/api/v1/messages/${reply.id}?scope=everyone`).set(user.auth);
    expect((await remove(bob)).status).toBe(404);
    expect((await remove(ada)).status).toBeLessThan(300);
  });

  it('suggests, summarises, and obeys the per-chat switch', async () => {
    const { ada, bob, chat } = await setup();
    await sendVia(ctx, ada, chat.id, 'dinner at 8?').expect(201);
    const ai = `/api/v1/conversations/${chat.id}/ai`;

    const suggest = await request(ctx.app)
      .post(`${ai}/suggest`)
      .set(bob.auth)
      .send({ draft: '' })
      .expect(200);
    expect(suggest.body.suggestions).toEqual(['a', 'b', 'c']);
    const summary = await request(ctx.app).post(`${ai}/summary`).set(bob.auth).send({}).expect(200);
    expect(summary.body).toEqual({ summary: 'roasted', messageCount: 1 });
    expect(calls.at(-1)!.user).toContain('dinner at 8?');

    const eve = await makeUser(ctx, 'eve', 'Eve');
    await request(ctx.app).post(`${ai}/summary`).set(eve.auth).send({}).expect(404);

    await request(ctx.app).put(ai).set(bob.auth).send({ enabled: false }).expect(204);
    await request(ctx.app).post(`${ai}/summary`).set(ada.auth).send({}).expect(403);
    calls.length = 0;
    await sendVia(ctx, ada, chat.id, '@zevora hello?').expect(201);
    await settle();
    expect(calls).toHaveLength(0);
  });

  it('never feeds a public reply with messages from before someone joined', async () => {
    const { ada, bob, chat } = await setup();
    await sendVia(ctx, ada, chat.id, 'old secret').expect(201);
    await ctx.container.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId: chat.id, userId: bob.id } },
      data: { joinedAtSeq: 1 },
    });
    await sendVia(ctx, ada, chat.id, '@zevora recap').expect(201);
    await settle();
    expect(calls[0]!.user).not.toContain('old secret');
  });
});
