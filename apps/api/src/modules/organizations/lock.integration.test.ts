import type { ConversationDto, MessagePage, OrganizationsOverview } from '@zevora/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  direct,
  emitAck,
  makeUser,
  never,
  next,
  sendVia,
  startSockets,
  type ChatUser,
  type SocketHarness,
} from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

describe.skipIf(!integrationEnabled)('organisation lock', () => {
  let ctx: TestContext;
  let sockets: SocketHarness;
  let ada: ChatUser; // owns the organisation
  let ben: ChatUser; // joins it
  let eve: ChatUser; // stays outside
  let fay: ChatUser; // stays outside

  beforeAll(async () => {
    ctx = await createTestContext();
    sockets = await startSockets(ctx);
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada');
    ben = await makeUser(ctx, 'ben', 'Ben');
    eve = await makeUser(ctx, 'eve', 'Eve');
    fay = await makeUser(ctx, 'fay', 'Fay');
    await ctx.container.prisma.subscription.create({
      data: {
        userId: ada.id,
        planKey: 'enterprise',
        interval: 'MONTHLY',
        status: 'ACTIVE',
        providerSubscriptionId: 'sub_ada',
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      },
    });
  });
  afterAll(async () => {
    await sockets?.close();
    await ctx?.close();
  });

  const get = (user: ChatUser, path: string) =>
    request(ctx.app).get(`/api/v1${path}`).set(user.auth);
  const post = (user: ChatUser, path: string, body: object = {}) =>
    request(ctx.app).post(`/api/v1${path}`).set(user.auth).send(body);

  const create = async () =>
    (await post(ada, '/organizations', { name: 'Acme', confirmation: 'CONFIRM ada' }).expect(201))
      .body.id as string;
  const overview = async (user: ChatUser) =>
    (await get(user, '/organizations').expect(200)).body as OrganizationsOverview;
  const join = async (orgId: string, user: ChatUser) => {
    await post(ada, `/organizations/${orgId}/invites`, { person: user.username }).expect(204);
    const [invitation] = (await overview(user)).invitations;
    await post(user, `/organization-invites/${invitation!.id}/accept`, {
      confirmation: `CONFIRM ${user.username}`,
    }).expect(204);
  };
  const remove = (orgId: string, target: ChatUser) =>
    request(ctx.app)
      .delete(`/api/v1/organizations/${orgId}/members/${target.id}`)
      .set(ada.auth)
      .expect(204);

  const chats = async (user: ChatUser) =>
    (await get(user, '/conversations').expect(200)).body.items as ConversationDto[];
  const chat = async (user: ChatUser, id: string) => (await chats(user)).find((c) => c.id === id)!;
  const texts = async (user: ChatUser, id: string) =>
    ((await get(user, `/conversations/${id}/messages`).expect(200)).body as MessagePage).items
      .filter((m) => m.type === 'TEXT')
      .map((m) => m.body);
  const found = async (user: ChatUser, username: string) =>
    (await get(user, `/users/search?q=${username}`).expect(200)).body.items.length as number;
  const group = async (by: ChatUser, ...others: ChatUser[]) =>
    (
      await post(by, '/conversations/group', {
        title: 'Room',
        memberIds: others.map((o) => o.id),
      }).expect(201)
    ).body.id as string;

  it('takes a typed confirmation to lock an account in', async () => {
    await post(ada, '/organizations', { name: 'Acme', confirmation: 'yes' }).expect(400);
    const orgId = await create();
    await post(ada, `/organizations/${orgId}/invites`, { person: 'ben' }).expect(204);
    const [invitation] = (await overview(ben)).invitations;
    for (const confirmation of ['', 'CONFIRM', 'confirm ben', 'CONFIRM ada']) {
      await post(ben, `/organization-invites/${invitation!.id}/accept`, { confirmation }).expect(
        400,
      );
    }
    expect((await overview(ben)).organizations).toEqual([]);
    expect(await found(ben, 'eve')).toBe(1);
  });

  it('delivers the invitation as a chat nobody else can write in', async () => {
    const orgId = await create();
    await post(ada, `/organizations/${orgId}/invites`, { person: 'ben@example.com' }).expect(204);
    const notice = (await chats(ben)).find((c) => c.notices)!;
    expect(notice).toMatchObject({ unreadCount: 1, locked: false });
    expect(notice.lastMessage?.metadata).toMatchObject({
      event: 'ORG_INVITE',
      organizationName: 'Acme',
      invitedByUsername: 'ada',
    });
    await sendVia(ctx, ben, notice.id, 'hello?').expect(403);
    await get(eve, `/conversations/${notice.id}/messages`).expect(404);
  });

  it('delivers it to someone who signs up afterwards', async () => {
    const orgId = await create();
    await post(ada, `/organizations/${orgId}/invites`, { person: 'gil@example.com' }).expect(204);
    const gil = await makeUser(ctx, 'gil', 'Gil');
    expect((await chats(gil)).find((c) => c.notices)).toBeDefined();
  });

  it('closes chats with outsiders in both directions, keeping the history', async () => {
    const dm = (await direct(ctx, ben, eve)).id;
    await sendVia(ctx, eve, dm, 'before').expect(201);
    const orgId = await create();
    await join(orgId, ben);

    await sendVia(ctx, ben, dm, 'out').expect(403);
    await sendVia(ctx, eve, dm, 'in').expect(403);
    expect(await texts(ben, dm)).toEqual(['before']);
    expect(await chat(ben, dm)).toMatchObject({ locked: true, unreadCount: 0 });
    expect(await chat(eve, dm)).toMatchObject({ locked: true });

    await remove(orgId, ben);
    await sendVia(ctx, eve, dm, 'after').expect(201);
    expect(await texts(ben, dm)).toEqual(['before', 'after']);
  });

  it('hides people from each other and lets members find each other', async () => {
    const orgId = await create();
    await join(orgId, ben);
    expect(await found(ben, 'eve')).toBe(0);
    expect(await found(eve, 'ben')).toBe(0);
    expect(await found(ada, 'eve')).toBe(0);
    expect(await found(ben, 'ada')).toBe(1);
    await post(ben, '/conversations/direct', { userId: eve.id }).expect(404);
    await post(eve, '/conversations/direct', { userId: ben.id }).expect(404);
    await post(eve, '/conversations/group', { title: 'x', memberIds: [ben.id] }).expect(400);

    const dm = (await direct(ctx, ada, ben)).id;
    await sendVia(ctx, ada, dm, 'welcome').expect(201);
    await sendVia(ctx, ben, dm, 'thanks').expect(201);
  });

  it('drops only the member out of an outside group', async () => {
    const room = await group(ben, eve, fay);
    await sendVia(ctx, eve, room, 'before').expect(201);
    const benSocket = await sockets.ready(ben.token);
    const faySocket = await sockets.ready(fay.token);
    const orgId = await create();
    await join(orgId, ben);

    const unheard = never(benSocket, 'message:new');
    const heard = next(faySocket, 'message:new');
    await sendVia(ctx, eve, room, 'secret').expect(201);
    await Promise.all([unheard, heard]);

    expect(await texts(ben, room)).toEqual(['before']);
    expect(await chat(ben, room)).toMatchObject({ locked: true, unreadCount: 0 });
    expect((await chat(ben, room)).lastMessage?.body).toBe('before');
    expect(await chat(fay, room)).toMatchObject({ locked: false, unreadCount: 2 });
    await sendVia(ctx, ben, room, 'no').expect(403);

    const joined = await emitAck(benSocket, 'conversation:join', { conversationId: room });
    expect(joined.ok).toBe(true);
    const stillUnheard = never(benSocket, 'message:new');
    await sendVia(ctx, fay, room, 'more').expect(201);
    await stillUnheard;
  });

  it('refuses every other way of reaching across', async () => {
    const dm = (await direct(ctx, ben, eve)).id;
    const sent = await sendVia(ctx, eve, dm, 'hi').expect(201);
    const messageId = sent.body.message.id as string;
    const benSocket = await sockets.ready(ben.token);
    const eveSocket = await sockets.ready(eve.token);
    await join(await create(), ben);

    for (const socket of [benSocket, eveSocket]) {
      const react = await emitAck(socket, 'message:react', { messageId, emoji: '👍' });
      expect(react).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      const call = await emitAck(socket, 'call:invite', { conversationId: dm, kind: 'VOICE' });
      expect(call).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
    const watched = await emitAck<{ users: unknown[] }>(eveSocket, 'presence:subscribe', {
      userIds: [ben.id],
    });
    expect(watched).toMatchObject({ ok: true, data: { users: [] } });
    // Bringing a colleague's chat content to an outsider is stopped at the target.
    const inside = (await direct(ctx, ben, ada)).id;
    const note = await sendVia(ctx, ben, inside, 'internal').expect(201);
    const forward = await emitAck(benSocket, 'message:forward', {
      messageId: note.body.message.id,
      conversationIds: [dm],
    });
    expect(forward.ok).toBe(false);
  });

  it('takes a removed person out of the group chats of the organisation', async () => {
    const orgId = await create();
    await join(orgId, ben);
    await join(orgId, eve);
    const room = await group(ada, ben, eve);
    await remove(orgId, ben);
    await get(ben, `/conversations/${room}/messages`).expect(404);
    await sendVia(ctx, ada, room, 'without ben').expect(201);
    await sendVia(ctx, eve, room, 'still here').expect(201);
  });

  it('lets the owner undo it by deleting the organisation', async () => {
    const orgId = await create();
    await join(orgId, ben);
    const del = (user: ChatUser, confirmation: string) =>
      request(ctx.app)
        .delete(`/api/v1/organizations/${orgId}`)
        .set(user.auth)
        .send({ confirmation });
    await del(ben, 'CONFIRM ben').expect(403);
    await del(ada, 'CONFIRM ben').expect(400);
    await del(ada, 'CONFIRM ada').expect(204);
    expect(await found(ben, 'eve')).toBe(1);
    expect(await found(eve, 'ada')).toBe(1);
  });

  it('lifts while the plan has lapsed', async () => {
    await join(await create(), ben);
    expect(await found(ben, 'eve')).toBe(0);
    await ctx.container.prisma.subscription.updateMany({ data: { status: 'COMPLETED' } });
    expect(await found(ben, 'eve')).toBe(1);
  });
});
