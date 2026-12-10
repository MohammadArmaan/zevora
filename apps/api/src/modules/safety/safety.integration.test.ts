import type { ConversationDto } from '@zevora/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { direct, makeUser, sendVia, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

describe.skipIf(!integrationEnabled)('nicknames, blocking and reports', () => {
  let ctx: TestContext;
  let ada: ChatUser;
  let bob: ChatUser;
  let chat: { id: string };

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada');
    bob = await makeUser(ctx, 'bob', 'Bob');
    chat = await direct(ctx, ada, bob);
    await sendVia(ctx, ada, chat.id, 'hi').expect(201);
    await sendVia(ctx, bob, chat.id, 'buy my coins').expect(201);
  });
  afterAll(() => ctx?.close());

  const read = async (user: ChatUser) =>
    (await request(ctx.app).get(`/api/v1/conversations/${chat.id}`).set(user.auth).expect(200))
      .body as ConversationDto;

  it('shows a nickname only to the person who chose it', async () => {
    await request(ctx.app)
      .put(`/api/v1/users/${bob.id}/alias`)
      .set(ada.auth)
      .send({ name: ' Bobby from work ' })
      .expect(204);
    expect(await read(ada)).toMatchObject({
      peer: { displayName: 'Bobby from work' },
      contact: { realName: 'Bob', alias: 'Bobby from work', blocked: false },
    });
    expect((await read(bob)).members.find((m) => m.user.id === bob.id)?.user.displayName).toBe(
      'Bob',
    );

    await request(ctx.app)
      .put(`/api/v1/users/${bob.id}/alias`)
      .set(ada.auth)
      .send({ name: null })
      .expect(204);
    expect((await read(ada)).peer?.displayName).toBe('Bob');
  });

  it('stops messages both ways until unblocked, without telling the other person', async () => {
    await request(ctx.app).put(`/api/v1/users/${bob.id}/block`).set(ada.auth).expect(204);

    await sendVia(ctx, bob, chat.id, 'hello?').expect(403);
    await sendVia(ctx, ada, chat.id, 'no').expect(403);
    expect((await read(ada)).contact?.blocked).toBe(true);
    expect((await read(bob)).contact?.blocked).toBe(false);
    const list = await request(ctx.app).get('/api/v1/blocks').set(ada.auth).expect(200);
    expect(list.body.items).toMatchObject([{ id: bob.id, username: 'bob' }]);

    // Bob can't undo Ada's block, nor drag her into a group.
    await request(ctx.app).delete(`/api/v1/users/${ada.id}/block`).set(bob.auth).expect(204);
    await sendVia(ctx, bob, chat.id, 'still blocked').expect(403);
    await request(ctx.app)
      .post('/api/v1/conversations/group')
      .set(bob.auth)
      .send({ title: 'trap', memberIds: [ada.id] })
      .expect(400);

    await request(ctx.app).delete(`/api/v1/users/${bob.id}/block`).set(ada.auth).expect(204);
    await sendVia(ctx, bob, chat.id, 'thanks').expect(201);
  });

  it('keeps a report with what they said, and can block at the same time', async () => {
    await request(ctx.app)
      .post(`/api/v1/users/${bob.id}/report`)
      .set(ada.auth)
      .send({ reason: 'SCAM', details: 'Selling coins', conversationId: chat.id, block: true })
      .expect(201);

    const [report] = await ctx.container.prisma.userReport.findMany();
    expect(report).toMatchObject({ reporterId: ada.id, reportedId: bob.id, status: 'OPEN' });
    expect(report?.evidence).toMatchObject([{ body: 'buy my coins' }]);
    await sendVia(ctx, bob, chat.id, 'hello?').expect(403);

    // A chat you are not in can't be used as evidence.
    const cat = await makeUser(ctx, 'cat', 'Cat');
    await request(ctx.app)
      .post(`/api/v1/users/${bob.id}/report`)
      .set(cat.auth)
      .send({ reason: 'SPAM', conversationId: chat.id })
      .expect(404);
  });
});
