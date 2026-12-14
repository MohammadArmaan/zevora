import type { ConversationDto, MessageDto } from '@zevora/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { direct, makeUser, sendVia, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

describe.skipIf(!integrationEnabled)('hiding, deleting and disappearing chats', () => {
  let ctx: TestContext;
  let ada: ChatUser;
  let bob: ChatUser;
  let convo: { id: string };
  const api = () => request(ctx.app);

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada Lovelace');
    bob = await makeUser(ctx, 'bob', 'Bob');
    convo = await direct(ctx, ada, bob);
  });
  afterAll(async () => ctx?.close());

  const say = async (user: ChatUser, text: string) =>
    ((await sendVia(ctx, user, convo.id, text).expect(201)).body as { message: MessageDto })
      .message;
  const list = async (user: ChatUser) =>
    (
      (await api().get('/api/v1/conversations').set(user.auth).expect(200)).body as {
        items: ConversationDto[];
      }
    ).items;
  const history = async (user: ChatUser) =>
    (
      (await api().get(`/api/v1/conversations/${convo.id}/messages`).set(user.auth).expect(200))
        .body as { items: MessageDto[] }
    ).items;
  const timer = (user: ChatUser, seconds: number) =>
    api().put(`/api/v1/conversations/${convo.id}/disappearing`).set(user.auth).send({ seconds });

  it('hides a chat for one person only, and brings it back', async () => {
    await say(ada, 'hi');
    const hide = await api()
      .put(`/api/v1/conversations/${convo.id}/hidden`)
      .set(bob.auth)
      .send({ hidden: true })
      .expect(200);
    expect((hide.body as ConversationDto).hidden).toBe(true);
    expect((await list(bob))[0]?.hidden).toBe(true);
    expect((await list(ada))[0]?.hidden).toBe(false);
    await api()
      .put(`/api/v1/conversations/${convo.id}/hidden`)
      .set(bob.auth)
      .send({ hidden: false })
      .expect(200);
    expect((await list(bob))[0]?.hidden).toBe(false);
  });

  it('deleting a direct chat clears your side, keeps theirs, and it returns on a new message', async () => {
    await say(ada, 'one');
    await say(bob, 'two');
    await api().delete(`/api/v1/conversations/${convo.id}`).set(bob.auth).expect(204);
    expect(await list(bob)).toHaveLength(0);
    expect(await history(bob)).toHaveLength(0);
    expect(await list(ada)).toHaveLength(1);
    expect(await history(ada)).toHaveLength(2);
    await say(ada, 'three');
    expect(await list(bob)).toHaveLength(1);
    expect((await history(bob)).map((m) => m.body)).toEqual(['three']);
  });

  it('others cannot delete or hide a chat they are not in', async () => {
    const eve = await makeUser(ctx, 'eve', 'Eve');
    await api().delete(`/api/v1/conversations/${convo.id}`).set(eve.auth).expect(404);
    await api()
      .put(`/api/v1/conversations/${convo.id}/hidden`)
      .set(eve.auth)
      .send({ hidden: true })
      .expect(404);
  });

  it('stamps new messages with the timer, and only those', async () => {
    await say(ada, 'before');
    const on = await timer(ada, 3600).expect(200);
    expect((on.body as ConversationDto).disappearAfter).toBe(3600);
    await say(bob, 'after');
    const items = (await history(ada)).filter((m) => m.type !== 'SYSTEM');
    expect(items.find((m) => m.body === 'before')?.expiresAt).toBeNull();
    const after = items.find((m) => m.body === 'after');
    expect(Date.parse(after?.expiresAt ?? '') - Date.now()).toBeGreaterThan(3_500_000);
    expect((await history(ada)).some((m) => m.type === 'SYSTEM')).toBe(true);
    await timer(ada, 5).expect(400);
    await timer(ada, 0).expect(200);
  });

  it('wipes messages whose time is up for everyone', async () => {
    await timer(ada, 3600).expect(200);
    const sent = await say(ada, 'secret');
    await ctx.container.prisma.message.update({
      where: { id: sent.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await history(bob)).some((m) => m.id === sent.id)).toBe(false);
    expect(await ctx.container.messages.expireDue()).toBe(1);
    const row = await ctx.container.prisma.message.findUniqueOrThrow({ where: { id: sent.id } });
    expect(row).toMatchObject({ body: null, deletedForEveryone: true });
    expect(await ctx.container.messages.expireDue()).toBe(0);
    expect((await list(bob))[0]?.lastMessage?.body ?? null).not.toBe('secret');
  });
});
