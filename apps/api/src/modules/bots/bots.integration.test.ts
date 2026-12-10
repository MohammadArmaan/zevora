import { zipSync } from 'fflate';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { direct, makeUser, sendVia, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';
import type { LlmProvider, LlmRequest } from '../ai/llm.js';

describe.skipIf(!integrationEnabled)('bots and stickers', () => {
  const calls: LlmRequest[] = [];
  const llm: LlmProvider = {
    generate: (req) => {
      calls.push(req);
      return Promise.resolve(
        req.json
          ? '{"name":"Zevora Chef","handle":"Chef Bot!","emoji":"🍳","about":"Recipes","instructions":"Suggest quick recipes."}'
          : 'bot says hi',
      );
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
  const setup = async () => {
    const ada = await makeUser(ctx, 'ada', 'Ada');
    const bob = await makeUser(ctx, 'bob', 'Bob');
    return { ada, bob, chat: await direct(ctx, ada, bob) };
  };
  const history = async (user: ChatUser, id: string) =>
    (await request(ctx.app).get(`/api/v1/conversations/${id}/messages`).set(user.auth).expect(200))
      .body.items as Array<{ body: string; type: string; metadata: Record<string, unknown> }>;

  it('drafts a bot from a description, installs it and answers only when called', async () => {
    const { ada, bob, chat } = await setup();
    const draft = await request(ctx.app)
      .post('/api/v1/bots/draft')
      .set(ada.auth)
      .send({ description: 'a cooking helper' })
      .expect(200);
    expect(draft.body).toMatchObject({ name: 'Chef', handle: 'chef_bot' });

    const bot = await request(ctx.app)
      .post('/api/v1/bots')
      .set(ada.auth)
      .send(draft.body)
      .expect(201);
    await request(ctx.app).post('/api/v1/bots').set(bob.auth).send(draft.body).expect(409);
    const inChat = `/api/v1/conversations/${chat.id}/bots/${bot.body.id}`;
    // Only the owner can add it.
    await request(ctx.app).put(inChat).set(bob.auth).expect(404);
    await request(ctx.app).put(inChat).set(ada.auth).expect(204);

    calls.length = 0;
    await sendVia(ctx, bob, chat.id, 'no call').expect(201);
    await sendVia(ctx, bob, chat.id, '@chef_bot dinner?').expect(201);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.system).toContain('Suggest quick recipes.');
    expect((await history(ada, chat.id)).at(-1)).toMatchObject({
      body: 'bot says hi',
      metadata: { ai: true, bot: { name: 'Chef' } },
    });

    await request(ctx.app).delete(inChat).set(bob.auth).expect(204);
    calls.length = 0;
    await sendVia(ctx, bob, chat.id, '@chef_bot again').expect(201);
    await settle();
    expect(calls).toHaveLength(0);
  });

  it('imports a sticker pack, sends one, and lets the receiver keep it', async () => {
    const { ada, bob, chat } = await setup();
    const png = async (r: number) =>
      sharp({
        create: { width: 600, height: 600, channels: 4, background: { r, g: 0, b: 0, alpha: 1 } },
      })
        .webp()
        .toBuffer();
    const zip = Buffer.from(
      zipSync({
        'a.webp': await png(10),
        'b.webp': await png(200),
        'notes.txt': new Uint8Array(3),
      }),
    );
    const added = await request(ctx.app)
      .post('/api/v1/stickers')
      .set(ada.auth)
      .attach('file', zip, 'pals.wastickers')
      .expect(201);
    expect(added.body.items).toHaveLength(2);
    expect(added.body.items[0]).toMatchObject({ pack: 'pals', width: 512 });

    const stickerId = added.body.items[0].id as string;
    const send = (user: ChatUser) =>
      request(ctx.app)
        .post(`/api/v1/conversations/${chat.id}/messages`)
        .set(user.auth)
        .send({ clientMessageId: crypto.randomUUID(), type: 'STICKER', stickerId });
    // Not yours: refused.
    await send(bob).expect(400);
    const sent = await send(ada).expect(201);
    expect(sent.body.message.attachments).toHaveLength(1);

    const kept = await request(ctx.app)
      .post('/api/v1/stickers/from-message')
      .set(bob.auth)
      .send({ messageId: sent.body.message.id })
      .expect(201);
    // Deleting the message and Ada's copy must not break Bob's.
    const before = ctx.storage.objects.size;
    await request(ctx.app)
      .delete(`/api/v1/messages/${sent.body.message.id}?scope=everyone`)
      .set(ada.auth)
      .expect(204);
    await request(ctx.app).delete(`/api/v1/stickers/${stickerId}`).set(ada.auth).expect(204);
    expect(ctx.storage.objects.size).toBe(before);
    await request(ctx.app)
      .delete(`/api/v1/stickers/${kept.body.items[0].id}`)
      .set(bob.auth)
      .expect(204);
    expect(ctx.storage.objects.size).toBe(before - 1);
  });
});
