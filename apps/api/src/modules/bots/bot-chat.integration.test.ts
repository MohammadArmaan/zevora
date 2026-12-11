import type { ConversationDto, MessageDto } from '@zevora/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeUser, sendVia, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';
import type { LlmProvider } from '../ai/llm.js';

describe.skipIf(!integrationEnabled)('private chats with a bot', () => {
  let ctx: TestContext;
  let owner: ChatUser;
  let buyer: ChatUser;
  let botId: string;
  const prompts: string[] = [];
  const llm: LlmProvider = {
    generate: ({ system }) => {
      prompts.push(system);
      return Promise.resolve('Happy to help.');
    },
  };

  beforeAll(async () => {
    ctx = await createTestContext({ llm });
  });
  beforeEach(async () => {
    await ctx.reset();
    prompts.length = 0;
    owner = await makeUser(ctx, 'owner', 'Owner');
    buyer = await makeUser(ctx, 'buyer', 'Buyer');
    const bot = await ctx.container.prisma.bot.create({
      data: {
        ownerId: owner.id,
        handle: 'resume_bot',
        name: 'Resume Helper',
        emoji: '📄',
        published: true,
        instructions: 'Help with resumes',
        listings: { create: { title: 'Review slot', pricePaise: 29_900, quantity: 5 } },
      },
    });
    botId = bot.id;
  });
  afterAll(() => ctx?.close());

  const open = async (user: ChatUser) =>
    (await request(ctx.app).post(`/api/v1/bots/${botId}/chat`).set(user.auth).expect(200))
      .body as ConversationDto;

  it('is found by part of its name or handle, without giving away instructions', async () => {
    const search = async (q: string) =>
      (await request(ctx.app).get('/api/v1/bots/search').query({ q }).set(buyer.auth).expect(200))
        .body.items as Array<Record<string, unknown>>;
    for (const q of ['@Resume_Bot', 'resu', 'helper']) {
      const items = await search(q);
      expect(items).toMatchObject([{ id: botId, name: 'Resume Helper' }]);
      expect(items[0]!.instructions).toBeUndefined();
    }
    expect(await search('re')).toEqual([]);
    expect(await search('nothing')).toEqual([]);
  });

  it('is private until its owner publishes it', async () => {
    const publish = (user: ChatUser, published: boolean) =>
      request(ctx.app).put(`/api/v1/bots/${botId}/published`).set(user.auth).send({ published });
    const found = async (user: ChatUser) =>
      (await request(ctx.app).get('/api/v1/bots/search?q=resume').set(user.auth).expect(200)).body
        .items.length as number;

    const chat = await open(buyer);
    await publish(buyer, false).expect(404);
    await publish(owner, false).expect(200);
    expect(await found(buyer)).toBe(0);
    expect(await found(owner)).toBe(1);
    await request(ctx.app).post(`/api/v1/bots/${botId}/chat`).set(buyer.auth).expect(404);

    // A chat from when it was public goes quiet, and says why.
    await sendVia(ctx, buyer, chat.id, 'still there?').expect(201);
    await vi.waitFor(async () => {
      const res = await request(ctx.app)
        .get(`/api/v1/conversations/${chat.id}/messages`)
        .set(buyer.auth);
      expect((res.body.items as MessageDto[]).at(-1)?.body).toBe(
        'This bot is not public right now.',
      );
    });
    expect(prompts).toEqual([]);

    await publish(owner, true).expect(200);
    expect(await found(buyer)).toBe(1);
  });

  it('answers every message, knows the listings, and is private to each person', async () => {
    const chat = await open(buyer);
    expect(chat).toMatchObject({ botChat: { id: botId, emoji: '📄' }, peer: null });
    expect((await open(buyer)).id).toBe(chat.id);
    expect((await open(owner)).id).not.toBe(chat.id);

    await sendVia(ctx, buyer, chat.id, 'hello there').expect(201);
    const messages = () =>
      request(ctx.app).get(`/api/v1/conversations/${chat.id}/messages`).set(buyer.auth);
    await vi.waitFor(async () => {
      const items = (await messages()).body.items as MessageDto[];
      expect(items.at(-1)).toMatchObject({ body: 'Happy to help.', senderId: null });
    });
    expect(prompts.at(-1)).toContain('Review slot: ₹299, 5 available');

    await request(ctx.app)
      .get(`/api/v1/conversations/${chat.id}/messages`)
      .set(owner.auth)
      .expect(404);
    await request(ctx.app)
      .delete(`/api/v1/conversations/${chat.id}/bots/${botId}`)
      .set(buyer.auth)
      .expect(400);
  });

  it('gives each person their own private chat with Zevora AI', async () => {
    const openAi = async (user: ChatUser) =>
      (await request(ctx.app).post('/api/v1/ai/chat').set(user.auth).expect(200))
        .body as ConversationDto;
    const chat = await openAi(buyer);
    expect(chat).toMatchObject({ botChat: { name: 'Zevora AI' }, peer: null, bots: [] });
    expect((await openAi(buyer)).id).toBe(chat.id);
    expect((await openAi(owner)).id).not.toBe(chat.id);

    await sendVia(ctx, buyer, chat.id, 'help me plan my week').expect(201);
    await vi.waitFor(() => expect(prompts.at(-1)).toContain('private one-to-one chat'));
    await request(ctx.app)
      .get(`/api/v1/conversations/${chat.id}/messages`)
      .set(owner.auth)
      .expect(404);
    await request(ctx.app)
      .put(`/api/v1/conversations/${chat.id}/bots/${botId}`)
      .set(buyer.auth)
      .expect(400);
  });
});
