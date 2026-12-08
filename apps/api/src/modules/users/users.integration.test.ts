import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestContext,
  integrationEnabled,
  signUp,
  type TestContext,
} from '../../__tests__/integration.js';

const png = (width = 800, height = 600) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 90 } } })
    .png()
    .toBuffer();

describe.skipIf(!integrationEnabled)('users', () => {
  let ctx: TestContext;
  let token: string;
  const api = () => request(ctx.app);
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  beforeEach(async () => {
    await ctx.reset();
    token = (await signUp(ctx)).accessToken;
  });
  afterAll(async () => {
    await ctx?.close();
  });

  it('returns the current user without secrets', async () => {
    const res = await api().get('/api/v1/me').set(auth()).expect(200);
    expect(res.body).toMatchObject({
      email: 'ada@example.com',
      emailVerified: true,
      username: null,
      hasPassword: true,
      onboardingComplete: false,
      profile: { displayName: 'Ada', avatarUrl: null, lastSeenVisibility: 'EVERYONE' },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|argon2/);
  });

  describe('username', () => {
    it('reports availability with reasons', async () => {
      const check = async (u: string) =>
        (
          await api()
            .get(`/api/v1/users/username-available?u=${encodeURIComponent(u)}`)
            .set(auth())
            .expect(200)
        ).body;
      expect(await check('ada.l')).toEqual({ username: 'ada.l', available: true });
      expect((await check('admin')).available).toBe(false);
      expect((await check('a')).available).toBe(false);
    });

    it('claims a username case-insensitively and completes onboarding', async () => {
      const res = await api()
        .patch('/api/v1/me/username')
        .set(auth())
        .send({ username: 'Ada.L' })
        .expect(200);
      expect(res.body).toMatchObject({ username: 'ada.l', onboardingComplete: true });

      const bob = (await signUp(ctx, 'bob@example.com', 'Bob')).accessToken;
      const taken = await api()
        .patch('/api/v1/me/username')
        .set('Authorization', `Bearer ${bob}`)
        .send({ username: 'ADA.L' })
        .expect(409);
      expect(taken.body.error.code).toBe('CONFLICT');
      const availability = await api()
        .get('/api/v1/users/username-available?u=ada.l')
        .set('Authorization', `Bearer ${bob}`)
        .expect(200);
      expect(availability.body.available).toBe(false);
    });
  });

  describe('profile & settings', () => {
    it('updates allowed fields and validates input', async () => {
      const res = await api()
        .patch('/api/v1/me/profile')
        .set(auth())
        .send({ displayName: '  Ada Lovelace ', about: 'Analyst', lastSeenVisibility: 'CONTACTS' })
        .expect(200);
      expect(res.body.profile).toMatchObject({
        displayName: 'Ada Lovelace',
        about: 'Analyst',
        lastSeenVisibility: 'CONTACTS',
      });

      await api().patch('/api/v1/me/profile').set(auth()).send({}).expect(400);
      await api().patch('/api/v1/me/profile').set(auth()).send({ displayName: '' }).expect(400);
      await api()
        .patch('/api/v1/me/profile')
        .set(auth())
        .send({ lastSeenVisibility: 'SOMETIMES' })
        .expect(400);
    });

    it('ignores attempts to change other users or protected fields', async () => {
      const bob = await signUp(ctx, 'bob@example.com', 'Bob');
      const bobId = (
        await api().get('/api/v1/me').set('Authorization', `Bearer ${bob.accessToken}`)
      ).body.id;
      await api()
        .patch('/api/v1/me/profile')
        .set(auth())
        .send({ displayName: 'Hacked', userId: bobId, email: 'x@evil.test' })
        .expect(200);
      const bobMe = await api()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${bob.accessToken}`)
        .expect(200);
      expect(bobMe.body.profile.displayName).toBe('Bob');
      const me = await api().get('/api/v1/me').set(auth()).expect(200);
      expect(me.body.email).toBe('ada@example.com');
    });

    it('validates timezones', async () => {
      await api()
        .patch('/api/v1/me/settings')
        .set(auth())
        .send({ timezone: 'Asia/Kolkata' })
        .expect(200);
      await api()
        .patch('/api/v1/me/settings')
        .set(auth())
        .send({ timezone: 'Mars/Base' })
        .expect(400);
    });
  });

  describe('avatar', () => {
    it('re-encodes uploads to a 512px WebP and replaces the previous one', async () => {
      const first = await api()
        .put('/api/v1/me/avatar')
        .set(auth())
        .attach('avatar', await png(), { filename: 'me.png', contentType: 'image/png' })
        .expect(200);
      expect(first.body.profile.avatarUrl).toMatch(/^https:\/\/storage\.test\/avatars\//);
      expect(ctx.storage.objects.size).toBe(1);
      const [stored] = [...ctx.storage.objects.values()];
      const meta = await sharp(stored!.body).metadata();
      expect(meta).toMatchObject({ format: 'webp', width: 512, height: 512 });
      expect(meta.exif).toBeUndefined();

      await api()
        .put('/api/v1/me/avatar')
        .set(auth())
        .attach('avatar', await png(300, 300), { filename: 'me2.png', contentType: 'image/png' })
        .expect(200);
      expect(ctx.storage.objects.size).toBe(1);
      expect(await ctx.container.prisma.mediaAsset.count({ where: { status: 'DELETED' } })).toBe(1);

      await api().delete('/api/v1/me/avatar').set(auth()).expect(200);
      expect(ctx.storage.objects.size).toBe(0);
    });

    it('rejects files that are not real images, whatever they claim to be', async () => {
      const res = await api()
        .put('/api/v1/me/avatar')
        .set(auth())
        .attach('avatar', Buffer.from('<svg onload="alert(1)"></svg>'), {
          filename: 'evil.png',
          contentType: 'image/png',
        })
        .expect(415);
      expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
      const gif = await sharp({
        create: { width: 10, height: 10, channels: 3, background: '#000' },
      })
        .gif()
        .toBuffer();
      await api()
        .put('/api/v1/me/avatar')
        .set(auth())
        .attach('avatar', gif, { filename: 'a.gif', contentType: 'image/gif' })
        .expect(415);
      expect(ctx.storage.objects.size).toBe(0);
    });

    it('rejects files over 5 MB', async () => {
      const res = await api()
        .put('/api/v1/me/avatar')
        .set(auth())
        .attach('avatar', Buffer.alloc(5 * 1024 * 1024 + 1), {
          filename: 'big.png',
          contentType: 'image/png',
        })
        .expect(413);
      expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    });
  });
});
