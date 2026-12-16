import type { CodeRunResult, WorkspaceDto, WorkspaceList } from '@zevora/contracts';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  emitAck,
  makeUser,
  never,
  next,
  startSockets,
  type ChatUser,
  type SocketHarness,
} from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

/** Answers like the compile service, and remembers what it was asked to run. */
const compiled: Array<{ compiler: string; code: string; stdin: string }> = [];
let replies: object[] = [];
const codeFetch = ((_url: string, init: { body: string }) => {
  compiled.push(JSON.parse(init.body));
  const reply = replies.shift() ?? { status: '0', program_output: 'hi\n' };
  return Promise.resolve(new Response(JSON.stringify(reply)));
}) as unknown as typeof fetch;

const busy = { status: '126', program_error: 'OCI runtime error: crun: clone' };

describe.skipIf(!integrationEnabled)('shared boards and code', () => {
  let ctx: TestContext;
  let sockets: SocketHarness;
  let ada: ChatUser; // owns the organisation
  let ben: ChatUser; // a member
  let eve: ChatUser; // outside it
  let orgId: string;

  beforeAll(async () => {
    ctx = await createTestContext({ codeFetch });
    sockets = await startSockets(ctx);
  });
  beforeEach(async () => {
    await ctx.reset();
    compiled.length = 0;
    replies = [];
    ada = await makeUser(ctx, 'ada', 'Ada');
    ben = await makeUser(ctx, 'ben', 'Ben');
    eve = await makeUser(ctx, 'eve', 'Eve');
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
    orgId = (await post(ada, '/organizations', { name: 'Acme', confirmation: 'CONFIRM ada' })).body
      .id as string;
    await post(ada, `/organizations/${orgId}/invites`, { person: 'ben' }).expect(204);
    const { body } = await get(ben, '/organizations').expect(200);
    await post(ben, `/organization-invites/${body.invitations[0].id}/accept`, {
      confirmation: 'CONFIRM ben',
    }).expect(204);
  });
  afterAll(async () => {
    await sockets?.close();
    await ctx?.close();
  });

  const get = (user: ChatUser, path: string) =>
    request(ctx.app).get(`/api/v1${path}`).set(user.auth);
  const post = (user: ChatUser, path: string, body: object = {}) =>
    request(ctx.app).post(`/api/v1${path}`).set(user.auth).send(body);
  const del = (user: ChatUser, path: string) =>
    request(ctx.app).delete(`/api/v1${path}`).set(user.auth);

  const make = async (user: ChatUser, kind: 'code' | 'board', title = 'Plan') =>
    (await post(user, '/workspaces', { organizationId: orgId, kind, title }).expect(201))
      .body as WorkspaceDto;
  const list = async (user: ChatUser) =>
    (await get(user, '/workspaces').expect(200)).body as WorkspaceList;

  const join = (socket: Socket, id: string, doc: Y.Doc) =>
    emitAck<{ state: Buffer; canEdit: boolean }>(socket, 'workspace:join', {
      id,
      clientId: doc.clientID,
    });
  /** Types into a local document and sends the change, as the editor does. */
  const type = (socket: Socket, id: string, doc: Y.Doc, text: string) => {
    const before = Y.encodeStateVector(doc);
    doc.getText('code').insert(0, text);
    return emitAck(socket, 'workspace:update', { id, update: Y.encodeStateAsUpdate(doc, before) });
  };
  const textOf = (state: Uint8Array) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state);
    return doc.getText('code').toJSON();
  };

  it('is invisible to people outside the organisation', async () => {
    const file = await make(ada, 'code');
    expect((await list(ben)).items.map((w) => w.id)).toEqual([file.id]);
    expect((await list(eve)).items).toEqual([]);
    await get(eve, `/workspaces/${file.id}`).expect(404);
    await del(eve, `/workspaces/${file.id}`).expect(404);
    await post(eve, `/workspaces/${file.id}/run`, { language: 'go', code: 'x' }).expect(404);
    await post(eve, '/workspaces', { organizationId: orgId, kind: 'board', title: 'x' }).expect(
      404,
    );
    const socket = await sockets.ready(eve.token);
    const doc = new Y.Doc();
    expect(await join(socket, file.id, doc)).toMatchObject({ ok: false });
    expect(await type(socket, file.id, doc, 'sneaky')).toMatchObject({ ok: false });
    expect(compiled).toEqual([]);
  });

  it('shares changes at once and keeps them, encrypted', async () => {
    const file = await make(ada, 'code');
    const [a, b] = [await sockets.ready(ada.token), await sockets.ready(ben.token)];
    const [mine, theirs] = [new Y.Doc(), new Y.Doc()];
    expect(await join(a, file.id, mine)).toMatchObject({ ok: true, data: { canEdit: true } });
    await join(b, file.id, theirs);

    const arrives = next(b, 'workspace:update');
    expect(await type(a, file.id, mine, 'secret plan')).toMatchObject({ ok: true });
    Y.applyUpdate(theirs, new Uint8Array((await arrives).update as ArrayBuffer));
    expect(theirs.getText('code').toJSON()).toBe('secret plan');

    await ctx.container.workspaceDocs.flushAll();
    const [raw] = await ctx.container.prisma.$queryRaw<Array<{ title: string; state: string }>>`
      SELECT "title", "state" FROM "workspaces"`;
    expect(raw!.state).not.toBe('');
    expect(raw!.state.startsWith('zv1:')).toBe(true);
    expect(raw!.title.startsWith('zv1:')).toBe(true);

    ctx.container.workspaceDocs.forget(file.id);
    const again = await join(await sockets.ready(ada.token), file.id, new Y.Doc());
    expect(again.ok && textOf(new Uint8Array(again.data.state))).toBe('secret plan');
  });

  it('refuses a change that is not a document', async () => {
    const file = await make(ada, 'board');
    const socket = await sockets.ready(ada.token);
    await join(socket, file.id, new Y.Doc());
    const ack = await emitAck(socket, 'workspace:update', {
      id: file.id,
      update: Buffer.from([255, 255, 255, 255]),
    });
    expect(ack).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } });
  });

  it('cuts someone off the moment they are removed', async () => {
    const file = await make(ada, 'code');
    const [a, b] = [await sockets.ready(ada.token), await sockets.ready(ben.token)];
    const [mine, theirs] = [new Y.Doc(), new Y.Doc()];
    await join(a, file.id, mine);
    await join(b, file.id, theirs);

    const reset = next(b, 'workspace:reset');
    await del(ada, `/organizations/${orgId}/members/${ben.id}`).expect(204);
    expect(await reset).toEqual({ id: file.id });

    const silence = never(b, 'workspace:update');
    await type(a, file.id, mine, 'after you left');
    await silence;
    expect(await type(b, file.id, theirs, 'let me in')).toMatchObject({ ok: false });
    expect(await join(b, file.id, theirs)).toMatchObject({ ok: false });
    expect((await list(ben)).items).toEqual([]);
  });

  it('lets the creator or an admin delete, and tells whoever has it open', async () => {
    const adas = await make(ada, 'board', 'Hers');
    const bens = await make(ben, 'board', 'His');
    await del(ben, `/workspaces/${adas.id}`).expect(403);
    const socket = await sockets.ready(ben.token);
    await join(socket, bens.id, new Y.Doc());
    const reset = next(socket, 'workspace:reset');
    await del(ada, `/workspaces/${bens.id}`).expect(204);
    expect(await reset).toEqual({ id: bens.id });
    expect((await list(ada)).items.map((w) => w.title)).toEqual(['Hers']);
  });

  it('becomes read-only when the plan ends', async () => {
    const file = await make(ada, 'code');
    await ctx.container.prisma.subscription.updateMany({
      data: { status: 'CANCELLED', currentPeriodEnd: new Date(Date.now() - 86_400_000) },
    });
    const socket = await sockets.ready(ben.token);
    const doc = new Y.Doc();
    expect(await join(socket, file.id, doc)).toMatchObject({ ok: true, data: { canEdit: false } });
    expect(await type(socket, file.id, doc, 'x')).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' },
    });
    await post(ben, `/workspaces/${file.id}/run`, { language: 'go', code: 'x' }).expect(403);
  });

  it('compiles through the service and counts it against the organisation', async () => {
    const file = await make(ada, 'code');
    replies = [busy];
    const result = (
      await post(ben, `/workspaces/${file.id}/run`, {
        language: 'java',
        code: 'public class Main {}',
        stdin: '5',
      }).expect(200)
    ).body as CodeRunResult;
    // Tried again after their hiccup, and counted once.
    expect(compiled).toHaveLength(2);
    expect(compiled[1]).toMatchObject({ code: 'class Main {}', stdin: '5' });
    expect(result).toMatchObject({ output: 'hi\n', exitCode: 0, remaining: 999 });

    replies = [busy, busy];
    await post(ben, `/workspaces/${file.id}/run`, { language: 'go', code: 'x' }).expect(503);
    const after = await post(ben, `/workspaces/${file.id}/run`, { language: 'go', code: 'x' });
    expect(after.body.remaining).toBe(998);

    await post(ben, `/workspaces/${file.id}/run`, { language: 'python', code: 'x' }).expect(400);
  });
});
