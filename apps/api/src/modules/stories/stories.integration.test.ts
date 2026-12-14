import { randomUUID } from 'node:crypto';
import type { StoryGroup } from '@zevora/contracts';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { direct, makeUser, sendVia, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

describe.skipIf(!integrationEnabled)('stories', () => {
  let ctx: TestContext;
  let ada: ChatUser;
  let bob: ChatUser;
  let cat: ChatUser;
  let convo: { id: string };

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada');
    bob = await makeUser(ctx, 'bob', 'Bob');
    cat = await makeUser(ctx, 'cat', 'Cat');
    convo = await direct(ctx, ada, bob);
    await sendVia(ctx, ada, convo.id, 'hi').expect(201);
  });
  afterAll(() => ctx?.close());

  const feed = async (user: ChatUser) =>
    (await request(ctx.app).get('/api/v1/stories').set(user.auth).expect(200)).body
      .items as StoryGroup[];
  const post = (user: ChatUser) => request(ctx.app).post('/api/v1/stories').set(user.auth);
  const picture = () =>
    sharp({ create: { width: 40, height: 60, channels: 3, background: '#3366ff' } })
      .png()
      .toBuffer();

  it('remembers how a video was framed and where the song starts', async () => {
    // Just enough of an MP4 for the file to be recognised as a video.
    const mp4 = Buffer.concat([
      Buffer.from([0, 0, 0, 0x18]),
      Buffer.from('ftypmp42'),
      Buffer.from([0, 0, 0, 0]),
      Buffer.from('mp42isom'),
      Buffer.alloc(64),
    ]);
    await post(ada)
      .field('trackId', 'rain')
      .field('audioStartMs', '12000')
      .field('zoom', '2.5')
      .field('panX', '0.2')
      .field('panY', '-0.1')
      .field('durationMs', '5000')
      .attach('media', mp4, { filename: 'v.mp4', contentType: 'video/mp4' })
      .expect(201);
    const story = (await feed(ada))[0]!.stories[0]!;
    expect(story).toMatchObject({
      kind: 'VIDEO',
      audioStartMs: 12000,
      framing: { zoom: 2.5, x: 0.2, y: -0.1 },
    });
    // Zooming past the limit is refused.
    await post(ada).field('caption', 'x').field('zoom', '9').expect(400);
  });

  it('shows stories only to people the author has written to', async () => {
    await post(ada).field('caption', 'hello world').expect(201);
    expect(await feed(bob)).toMatchObject([
      { mine: false, author: { id: ada.id }, stories: [{ kind: 'TEXT', seen: false }] },
    ]);
    expect(await feed(cat)).toEqual([]);

    // Cat finds Ada and writes first: still nothing until Ada answers.
    const chat = await direct(ctx, cat, ada);
    await sendVia(ctx, cat, chat.id, 'hey').expect(201);
    expect(await feed(cat)).toEqual([]);
    await sendVia(ctx, ada, chat.id, 'hey you').expect(201);
    expect(await feed(cat)).toHaveLength(1);

    // And Bob has not written to Ada, so Ada does not see Bob's.
    await post(bob).field('caption', 'mine').expect(201);
    expect((await feed(ada)).map((g) => g.author.id)).toEqual([ada.id]);
  });

  it('keeps a photo with a song, counts views, and deletes', async () => {
    const { body } = await post(ada)
      .field('trackId', 'sunrise')
      .field('filter', 'mono')
      .attach('media', await picture(), 'p.png')
      .expect(201);
    const [mine] = await feed(ada);
    expect(mine!.stories[0]).toMatchObject({ kind: 'PHOTO', trackId: 'sunrise', views: 0 });

    const view = `/api/v1/stories/${body.id}/view`;
    await request(ctx.app).post(view).set(bob.auth).expect(204);
    await request(ctx.app).post(view).set(bob.auth).expect(204);
    await request(ctx.app).post(view).set(cat.auth).expect(404);
    const viewers = await request(ctx.app)
      .get(`/api/v1/stories/${body.id}/viewers`)
      .set(ada.auth)
      .expect(200);
    expect(viewers.body.items).toMatchObject([{ id: bob.id }]);
    expect((await feed(bob))[0]!.stories[0]).toMatchObject({ seen: true, views: null });
    await request(ctx.app).get(`/api/v1/stories/${body.id}/viewers`).set(bob.auth).expect(404);
    await request(ctx.app).delete(`/api/v1/stories/${body.id}`).set(bob.auth).expect(404);
    await request(ctx.app).delete(`/api/v1/stories/${body.id}`).set(ada.auth).expect(204);
    expect(await feed(bob)).toEqual([]);
  });

  it('refuses empty stories and files that are not media', async () => {
    await post(ada).expect(400);
    await post(ada).attach('media', Buffer.from('just text'), 'a.txt').expect(415);
    await post(ada)
      .field('caption', 'x')
      .attach('audio', await picture(), 'song.mp3')
      .expect(415);
  });

  it('stops showing a story after it expires', async () => {
    const { body } = await post(ada).field('caption', 'soon gone').expect(201);
    await ctx.container.prisma.story.update({
      where: { id: body.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(await feed(bob)).toEqual([]);
  });

  it('puts replies and reactions in the direct chat', async () => {
    const { body } = await post(ada).field('caption', 'sunset').expect(201);
    const reply = (user: ChatUser, text: string, reaction = false) =>
      request(ctx.app)
        .post(`/api/v1/stories/${body.id}/reply`)
        .set(user.auth)
        .send({ text, reaction, clientMessageId: randomUUID() });

    await reply(bob, '🔥', true).expect(204);
    await reply(bob, 'where is this?').expect(204);
    await reply(bob, 'not an emoji', true).expect(400);
    await reply(cat, 'hello').expect(404);
    await reply(ada, 'to myself').expect(404);

    const messages = await request(ctx.app)
      .get(`/api/v1/conversations/${convo.id}/messages`)
      .set(ada.auth)
      .expect(200);
    const mine = { id: body.id, authorId: ada.id, preview: 'sunset' };
    expect(messages.body.items.slice(-2)).toMatchObject([
      { body: '🔥', senderId: bob.id, metadata: { story: { ...mine, reaction: true } } },
      { body: 'where is this?', metadata: { story: { ...mine, reaction: false } } },
    ]);
  });
});
