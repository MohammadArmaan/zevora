import { ORG_SEATS, type BillingOverview, type OrganizationsOverview } from '@zevora/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeUser, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

describe.skipIf(!integrationEnabled)('organisations', () => {
  let ctx: TestContext;
  let ada: ChatUser;
  let ben: ChatUser;
  let eve: ChatUser;

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada');
    ben = await makeUser(ctx, 'ben', 'Ben');
    eve = await makeUser(ctx, 'eve', 'Eve');
    await subscribe(ada);
  });
  afterAll(() => ctx?.close());

  const subscribe = (user: ChatUser) =>
    ctx.container.prisma.subscription.create({
      data: {
        userId: user.id,
        planKey: 'enterprise',
        interval: 'MONTHLY',
        status: 'ACTIVE',
        providerSubscriptionId: `sub_${user.id}`,
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      },
    });
  const lapse = (user: ChatUser) =>
    ctx.container.prisma.subscription.updateMany({
      where: { userId: user.id },
      data: { status: 'COMPLETED' },
    });

  const overview = async (user: ChatUser) =>
    (await request(ctx.app).get('/api/v1/organizations').set(user.auth).expect(200))
      .body as OrganizationsOverview;
  const allowance = async (user: ChatUser) =>
    (
      (await request(ctx.app).get('/api/v1/billing').set(user.auth).expect(200))
        .body as BillingOverview
    ).usage;

  const create = async (user: ChatUser = ada) =>
    (
      await request(ctx.app)
        .post('/api/v1/organizations')
        .set(user.auth)
        .send({ name: 'Acme', confirmation: `CONFIRM ${user.username}` })
        .expect(201)
    ).body.id as string;
  const invite = (by: ChatUser, orgId: string, person: string) =>
    request(ctx.app).post(`/api/v1/organizations/${orgId}/invites`).set(by.auth).send({ person });
  const accept = (user: ChatUser, inviteId: string, confirmation = `CONFIRM ${user.username}`) =>
    request(ctx.app)
      .post(`/api/v1/organization-invites/${inviteId}/accept`)
      .set(user.auth)
      .send({ confirmation });
  const remove = (by: ChatUser, orgId: string, target: ChatUser) =>
    request(ctx.app).delete(`/api/v1/organizations/${orgId}/members/${target.id}`).set(by.auth);
  const setRole = (by: ChatUser, orgId: string, target: ChatUser, role: string) =>
    request(ctx.app)
      .patch(`/api/v1/organizations/${orgId}/members/${target.id}`)
      .set(by.auth)
      .send({ role });
  const join = async (orgId: string, user: ChatUser) => {
    await invite(ada, orgId, user.username).expect(204);
    await accept(user, (await overview(user)).invitations[0]!.id).expect(204);
  };

  it('is for Enterprise subscribers, one each', async () => {
    await request(ctx.app)
      .post('/api/v1/organizations')
      .set(ben.auth)
      .send({ name: 'Nope', confirmation: 'CONFIRM ben' })
      .expect(403);
    expect((await overview(ada)).canCreate).toBe(true);
    await create();
    await request(ctx.app)
      .post('/api/v1/organizations')
      .set(ada.auth)
      .send({ name: 'Second', confirmation: 'CONFIRM ada' })
      .expect(409);
    expect((await overview(ada)).canCreate).toBe(false);
  });

  it('adds by username or email, only once accepted by that person', async () => {
    const orgId = await create();
    await invite(ada, orgId, '@ben').expect(204);
    await invite(ada, orgId, 'EVE@example.com').expect(204);
    expect(ctx.mailer.sent.map((m) => m.to)).toEqual(
      expect.arrayContaining(['ben@example.com', 'eve@example.com']),
    );
    // Inviting by username never shows the admin that person's address.
    const pending = (await overview(ada)).organizations[0]!.invites.map((i) => i.invitedAs);
    expect(pending).toEqual(['@ben', 'eve@example.com']);
    expect((await overview(ben)).organizations).toEqual([]);

    const forBen = (await overview(ben)).invitations[0]!;
    expect(forBen).toMatchObject({ organizationName: 'Acme', invitedBy: 'Ada' });
    await accept(eve, forBen.id).expect(404);
    await accept(ben, forBen.id).expect(204);
    const seen = (await overview(ben)).organizations[0]!;
    expect(seen).toMatchObject({ role: 'member', invites: [] });
    expect(seen.members.map((m) => m.username)).toEqual(['ada', 'ben']);

    await invite(ada, orgId, 'ben').expect(409);
    await invite(ada, orgId, 'nobody_here').expect(404);
    // An address with no account is accepted just the same.
    await invite(ada, orgId, 'later@example.com').expect(204);
  });

  it('keeps outsiders out and members from managing', async () => {
    const orgId = await create();
    await invite(eve, orgId, 'ben').expect(404);
    await remove(eve, orgId, ada).expect(404);
    await join(orgId, ben);
    await join(orgId, eve);
    await invite(ben, orgId, 'x@example.com').expect(403);
    await remove(ben, orgId, eve).expect(403);
    await setRole(ben, orgId, eve, 'admin').expect(403);

    await setRole(ada, orgId, ben, 'admin').expect(204);
    await setRole(ada, orgId, eve, 'admin').expect(204);
    await invite(ben, orgId, 'x@example.com').expect(204);
    await remove(ben, orgId, eve).expect(403);
    await remove(ben, orgId, ada).expect(409);
    await remove(ada, orgId, ada).expect(409);
    await remove(ben, orgId, ben).expect(204);
  });

  it('raises the allowance only while someone is a member of a paying organisation', async () => {
    const orgId = await create();
    expect(await allowance(ben)).toMatchObject({ aiRequestsPerDay: 30, organization: null });
    await join(orgId, ben);
    expect(await allowance(ben)).toMatchObject({ aiRequestsPerDay: 1000, organization: 'Acme' });

    await remove(ada, orgId, ben).expect(204);
    expect(await allowance(ben)).toMatchObject({ aiRequestsPerDay: 30, organization: null });
    expect((await overview(ben)).organizations).toEqual([]);

    await join(orgId, ben);
    await lapse(ada);
    expect(await allowance(ben)).toMatchObject({ aiRequestsPerDay: 30, organization: null });
    expect((await overview(ben)).organizations[0]).toMatchObject({ active: false });
    await invite(ada, orgId, 'eve').expect(403);
    await remove(ada, orgId, ben).expect(204);
  });

  it('never goes over the seat limit, even when two accept at once', async () => {
    const orgId = await create();
    await invite(ada, orgId, 'ben').expect(204);
    await invite(ada, orgId, 'eve').expect(204);
    const { prisma } = ctx.container;
    for (let i = 0; i < ORG_SEATS - 2; i++) {
      await prisma.user.create({
        data: {
          email: `filler${i}@example.com`,
          organizations: { create: { organizationId: orgId } },
        },
      });
    }
    const [forBen, forEve] = await Promise.all([overview(ben), overview(eve)]);
    const results = await Promise.all([
      accept(ben, forBen.invitations[0]!.id),
      accept(eve, forEve.invitations[0]!.id),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([204, 403]);
    expect(await prisma.organizationMember.count({ where: { organizationId: orgId } })).toBe(
      ORG_SEATS,
    );
  });

  it('drops a cancelled or declined invitation', async () => {
    const orgId = await create();
    await invite(ada, orgId, 'ben').expect(204);
    const first = (await overview(ben)).invitations[0]!.id;
    await request(ctx.app)
      .delete(`/api/v1/organizations/${orgId}/invites/${first}`)
      .set(ada.auth)
      .expect(204);
    await accept(ben, first).expect(404);

    await invite(ada, orgId, 'ben').expect(204);
    const second = (await overview(ben)).invitations[0]!.id;
    await request(ctx.app)
      .delete(`/api/v1/organization-invites/${second}`)
      .set(ben.auth)
      .expect(204);
    expect((await overview(ben)).invitations).toEqual([]);
  });

  const general = async (user: ChatUser) =>
    (await overview(user)).organizations[0]!.groups.find((g) => g.general)!;
  const post = (user: ChatUser, path: string, body: object) =>
    request(ctx.app).post(`/api/v1${path}`).set(user.auth).send(body);
  const chatIds = async (user: ChatUser) =>
    (await request(ctx.app).get('/api/v1/conversations').set(user.auth).expect(200)).body.items.map(
      (c: { id: string }) => c.id,
    ) as string[];

  it('has a group for everyone, which follows who is in the organisation', async () => {
    const orgId = await create();
    const chat = await general(ada);
    expect(chat).toMatchObject({ title: 'Acme · General', memberCount: 1 });

    await join(orgId, ben);
    expect(await general(ben)).toMatchObject({ id: chat.id, memberCount: 2 });
    expect(await chatIds(ben)).toContain(chat.id);
    await post(ben, `/conversations/${chat.id}/messages`, {
      clientMessageId: crypto.randomUUID(),
      body: 'hello all',
    }).expect(201);
    // Nobody can walk out of it, or be put out of it from the chat.
    for (const [by, target] of [
      [ben, ben],
      [ada, ben],
    ] as const) {
      await request(ctx.app)
        .delete(`/api/v1/conversations/${chat.id}/members/${target.id}`)
        .set(by.auth)
        .expect(403);
    }

    await remove(ada, orgId, ben).expect(204);
    expect(await general(ada)).toMatchObject({ memberCount: 1 });
    expect(await chatIds(ben)).not.toContain(chat.id);
  });

  it('gets one even if it was made before there were any', async () => {
    const orgId = await create();
    await join(orgId, ben);
    await ctx.container.prisma.conversation.deleteMany({
      where: { directKey: `org-general:${orgId}` },
    });
    expect(await general(ben)).toMatchObject({ memberCount: 2 });
  });

  it('lists the other groups its people start', async () => {
    const orgId = await create();
    await join(orgId, ben);
    await post(ben, '/conversations/group', { title: 'Design', memberIds: [ada.id] }).expect(201);
    // Someone outside cannot be brought into one.
    await post(ben, '/conversations/group', { title: 'Leak', memberIds: [eve.id] }).expect(400);
    const [organization] = (await overview(ada)).organizations;
    expect(organization!.groups.map((g) => g.title)).toEqual(['Acme · General', 'Design']);
  });
});
