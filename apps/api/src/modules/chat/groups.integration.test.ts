import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { direct, makeUser, sendVia, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';
import { plainText } from '../ai/ai.service.js';
import type { LlmProvider, LlmRequest } from '../ai/llm.js';

describe('plainText', () => {
  it('drops bold but never touches code', () => {
    expect(plainText('**hi**\n```py\nx = a**2 + b**2\n```')).toBe(
      'hi\n```py\nx = a**2 + b**2\n```',
    );
  });
});

describe.skipIf(!integrationEnabled)('groups, chat bot settings and auto-reply', () => {
  const calls: LlmRequest[] = [];
  const llm: LlmProvider = {
    generate: (req) => {
      calls.push(req);
      return Promise.resolve('answer');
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
  const api = (user: ChatUser, method: 'get' | 'post' | 'patch' | 'delete' | 'put', path: string) =>
    request(ctx.app)[method](`/api/v1${path}`).set(user.auth);
  const history = async (user: ChatUser, id: string) =>
    (await api(user, 'get', `/conversations/${id}/messages`).expect(200)).body.items as Array<{
      body: string | null;
      senderId: string | null;
      metadata: Record<string, unknown>;
    }>;
  const setup = async () => {
    const ada = await makeUser(ctx, 'ada', 'Ada');
    const bob = await makeUser(ctx, 'bob', 'Bob');
    const cat = await makeUser(ctx, 'cat', 'Cat');
    const group = (
      await api(ada, 'post', '/conversations/group')
        .send({ title: 'Study', memberIds: [bob.id] })
        .expect(201)
    ).body as { id: string };
    return { ada, bob, cat, id: group.id };
  };

  it('lets only admins run the group, and enforces announcement mode', async () => {
    const { ada, bob, cat, id } = await setup();
    const path = `/conversations/${id}`;
    await api(bob, 'patch', path).send({ title: 'Mine now' }).expect(403);
    await api(bob, 'patch', path).send({ onlyAdminsSend: false }).expect(403);
    await api(bob, 'post', `${path}/members`)
      .send({ memberIds: [cat.id] })
      .expect(403);

    await api(ada, 'patch', path).send({ title: 'Exams', onlyAdminsSend: true }).expect(200);
    await sendVia(ctx, bob, id, 'hello').expect(403);
    await sendVia(ctx, ada, id, 'old news').expect(201);

    await api(ada, 'post', `${path}/members`)
      .send({ memberIds: [cat.id] })
      .expect(204);
    // Someone new sees nothing from before they joined.
    expect((await history(cat, id)).map((m) => m.body)).not.toContain('old news');

    await api(ada, 'patch', `${path}/members/${bob.id}`).send({ role: 'ADMIN' }).expect(204);
    await sendVia(ctx, bob, id, 'now I can').expect(201);
    await api(bob, 'delete', `${path}/members/${ada.id}`).expect(403);
    await api(bob, 'delete', `${path}/members/${cat.id}`).expect(204);
    await api(cat, 'get', path).expect(404);
    // The owner leaves and someone else takes over.
    await api(ada, 'delete', `${path}/members/${ada.id}`).expect(204);
    const left = (await api(bob, 'get', path).expect(200)).body;
    expect(left.members).toHaveLength(1);
    expect(left.members[0].role).toBe('OWNER');
  });

  it('gives a bot its own directions and question duty in one chat', async () => {
    const { ada, bob, id } = await setup();
    const bot = (
      await api(ada, 'post', '/bots')
        .send({ name: 'Tutor', handle: 'tutor_bot', emoji: '🎓', instructions: 'Help with code.' })
        .expect(201)
    ).body as { id: string };
    await api(ada, 'put', `/conversations/${id}/bots/${bot.id}`).expect(204);
    const settings = `/conversations/${id}/bot-settings/${bot.id}`;
    const value = { notes: 'Only Python here.', answersQuestions: true };
    await api(bob, 'put', settings).send(value).expect(403);
    await api(ada, 'put', settings).send(value).expect(204);

    await sendVia(ctx, bob, id, 'how do I sort a list?').expect(201);
    await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.system).toContain('Only Python here.');
    // Members don't get to read the directions.
    const seen = (await api(bob, 'get', `/conversations/${id}`).expect(200)).body;
    expect(seen.bots[0]).toMatchObject({ notes: '', answersQuestions: true });
  });

  it('replies for someone who asked it to, labelled, once, without marking their chat read', async () => {
    const { ada, bob } = await setup();
    const chat = await direct(ctx, ada, bob);
    await api(bob, 'patch', '/me/preferences')
      .send({
        autoReply: {
          enabled: true,
          when: 'away',
          groups: false,
          instructions: 'In exams until 5.',
          chats: {},
        },
      })
      .expect(200);

    await sendVia(ctx, ada, chat.id, 'you there?').expect(201);
    await settle();
    await sendVia(ctx, ada, chat.id, 'hello??').expect(201);
    await settle();

    const auto = (await history(ada, chat.id)).filter((m) => m.metadata.auto);
    expect(auto).toHaveLength(1);
    expect(auto[0]).toMatchObject({ senderId: bob.id, body: 'answer' });
    expect(calls[0]!.system).toContain('In exams until 5.');
    const mine = (await api(bob, 'get', `/conversations/${chat.id}`).expect(200)).body;
    expect(mine.unreadCount).toBe(2);
  });
});
