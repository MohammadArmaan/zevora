import { ASSISTANT_MENTION } from '@zevora/contracts';
import sharp from 'sharp';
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

  it('replies in the chat when mentioned, and either side may delete the reply', async () => {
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
    // Either side of a 1:1 chat may take the answer down, whoever asked.
    expect((await remove(bob)).status).toBeLessThan(300);
  });

  it('looks at a picture when asked, and in a private chat with Zevora AI', async () => {
    const { ada, bob, chat } = await setup();
    const picture = await sharp({
      create: { width: 64, height: 48, channels: 3, background: '#cc8844' },
    })
      .png()
      .toBuffer();
    const attach = async (user: ChatUser, conversationId: string) =>
      (
        await request(ctx.app)
          .post(`/api/v1/conversations/${conversationId}/attachments`)
          .set(user.auth)
          .attach('file', picture, 'dish.png')
          .expect(201)
      ).body.attachment.id as string;
    const sendPicture = async (user: ChatUser, conversationId: string, body?: string) =>
      request(ctx.app)
        .post(`/api/v1/conversations/${conversationId}/messages`)
        .set(user.auth)
        .send({
          clientMessageId: crypto.randomUUID(),
          type: 'IMAGE',
          attachmentIds: [await attach(user, conversationId)],
          ...(body ? { body } : {}),
        })
        .expect(201);

    // A picture with no mention is left alone.
    await sendPicture(ada, chat.id);
    await settle();
    expect(calls).toHaveLength(0);

    // Asked about, it is sent to the model, which also gets the calorie guidance.
    await sendPicture(ada, chat.id, '@zevora how many calories is this?');
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.images).toHaveLength(1);
    expect(calls[0]!.images![0]!.mime).toBe('image/jpeg');
    expect(calls[0]!.system).toContain('calorie');
    expect((await history(bob, chat.id)).at(-1)).toMatchObject({ body: 'roasted', senderId: null });

    // Replying to someone's picture with "@zevora what is this?" works too.
    const shown = await sendPicture(bob, chat.id);
    await request(ctx.app)
      .post(`/api/v1/conversations/${chat.id}/messages`)
      .set(ada.auth)
      .send({
        clientMessageId: crypto.randomUUID(),
        body: '@zevora what is this?',
        replyToMessageId: (shown.body as { message: { id: string } }).message.id,
      })
      .expect(201);
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.images).toHaveLength(1);

    // In the private chat every picture gets an answer.
    const mine = (await request(ctx.app).post('/api/v1/ai/chat').set(ada.auth).expect(200))
      .body as { id: string };
    await sendPicture(ada, mine.id);
    await settle();
    expect(calls).toHaveLength(3);
    expect(calls[2]!.images).toHaveLength(1);
  });

  it('reads a PDF or text file it is asked about', async () => {
    const { ada, chat } = await setup();
    const objects = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      '<< /Length 56 >>\nstream\nBT /F1 14 Tf 20 100 Td (Keyboard total 4200 rupees) Tj ET\nendstream',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`;
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;

    const sendFile = async (data: Buffer, name: string, mime: string, body: string) => {
      const attachment = await request(ctx.app)
        .post(`/api/v1/conversations/${chat.id}/attachments`)
        .set(ada.auth)
        .attach('file', data, { filename: name, contentType: mime })
        .expect(201);
      await request(ctx.app)
        .post(`/api/v1/conversations/${chat.id}/messages`)
        .set(ada.auth)
        .send({
          clientMessageId: crypto.randomUUID(),
          type: 'DOCUMENT',
          attachmentIds: [attachment.body.attachment.id],
          body,
        })
        .expect(201);
      await settle();
    };

    await sendFile(Buffer.from(pdf), 'Invoice-19.pdf', 'application/pdf', '@zevora total spent?');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.user).toContain('Keyboard total 4200 rupees');
    expect(calls[0]!.system).toContain('document');

    await sendFile(Buffer.from('item,price\npen,10'), 'a.csv', 'text/csv', '@zevora sum it');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.user).toContain('pen,10');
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
