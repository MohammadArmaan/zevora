import sharp from 'sharp';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestContext,
  integrationEnabled,
  refreshCookieFrom,
  signUp,
  type TestContext,
} from '../../__tests__/integration.js';
import { safeNextPath } from './google.service.js';

describe('safeNextPath', () => {
  it.each([
    ['/app/chats', '/app/chats'],
    ['//evil.com', '/app'],
    ['https://evil.com', '/app'],
    ['/\\evil.com', '/app'],
    [undefined, '/app'],
  ])('%s → %s', (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });
});

describe.skipIf(!integrationEnabled)('google sign-in', () => {
  let ctx: TestContext;
  const api = () => request(ctx.app);

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  beforeEach(async () => {
    await ctx.reset();
  });
  afterAll(async () => {
    await ctx?.close();
  });

  /** Runs /start and returns the state plus the browser-bound state cookie. */
  async function start(next = '/app/settings') {
    const res = await api()
      .get(`/api/v1/auth/google/start?next=${encodeURIComponent(next)}`)
      .expect(302);
    const location = new URL(res.headers.location!);
    const state = location.searchParams.get('state')!;
    const cookie = (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('zv_oauth_state='))!
      .split(';')[0]!;
    return { state, cookie };
  }

  const callback = (
    state: string,
    cookie: string | undefined,
    code = ctx.google.codeFor(state),
  ) => {
    const req = api().get(`/api/v1/auth/google/callback?code=${code}&state=${state}`);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  it('creates a verified account for a new Google user and sends them to onboarding', async () => {
    const { state, cookie } = await start();
    const res = await callback(state, cookie).expect(302);
    const location = new URL(res.headers.location!);
    expect(location.origin + location.pathname).toBe('http://localhost:3000/auth/complete');
    expect(location.searchParams.get('next')).toBe('/onboarding');
    refreshCookieFrom(res.headers['set-cookie']);

    const user = await ctx.container.prisma.user.findUniqueOrThrow({
      where: { email: 'g.user@gmail.com' },
      include: { oauthAccounts: true, profile: true },
    });
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(user.passwordHash).toBeNull();
    expect(user.profile?.displayName).toBe('G User');
    expect(user.oauthAccounts[0]).toMatchObject({
      provider: 'google',
      providerAccountId: 'google-sub-1',
    });
  });

  it('returns existing users to the page they started from', async () => {
    const first = await start();
    await callback(first.state, first.cookie).expect(302);
    const second = await start('/app/settings');
    const res = await callback(second.state, second.cookie).expect(302);
    expect(new URL(res.headers.location!).searchParams.get('next')).toBe('/app/settings');
    expect(await ctx.container.prisma.user.count()).toBe(1);
  });

  it('links Google to an existing password account with the same verified email', async () => {
    await signUp(ctx, 'g.user@gmail.com', 'Existing');
    const { state, cookie } = await start();
    await callback(state, cookie).expect(302);
    const accounts = await ctx.container.prisma.oAuthAccount.findMany();
    expect(accounts).toHaveLength(1);
    expect(await ctx.container.prisma.user.count()).toBe(1);
  });

  it('rejects a callback whose state is not bound to this browser (login CSRF)', async () => {
    const { state } = await start();
    const res = await callback(state, 'zv_oauth_state=someone-elses-state').expect(302);
    expect(new URL(res.headers.location!).searchParams.get('error')).toBe('invalid_state');
    const noCookie = await callback(state, undefined).expect(302);
    expect(new URL(noCookie.headers.location!).searchParams.get('error')).toBe('invalid_state');
    expect(await ctx.container.prisma.user.count()).toBe(0);
  });

  it('rejects a replayed state', async () => {
    const { state, cookie } = await start();
    await callback(state, cookie).expect(302);
    const replay = await callback(state, cookie).expect(302);
    expect(new URL(replay.headers.location!).searchParams.get('error')).toBe('invalid_state');
  });

  it('refuses Google accounts whose email is not verified', async () => {
    ctx.google.identity = { ...ctx.google.identity, emailVerified: false };
    const { state, cookie } = await start();
    const res = await callback(state, cookie).expect(302);
    expect(new URL(res.headers.location!).searchParams.get('error')).toBe('email_unverified');
    ctx.google.identity = { ...ctx.google.identity, emailVerified: true };
  });

  it('never redirects off-site after login', async () => {
    const { state, cookie } = await start('//evil.example/phish');
    await signUp(ctx, 'g.user@gmail.com'); // existing user → uses `next`
    const res = await callback(state, cookie).expect(302);
    const location = new URL(res.headers.location!);
    expect(location.host).toBe('localhost:3000');
    expect(location.searchParams.get('next')).toBe('/app');
  });

  describe('profile photo from Google', () => {
    const PICTURE = 'https://lh3.googleusercontent.com/a/photo-id=s96-c';
    const googlePhoto = async () => ({
      body: await sharp({
        create: { width: 96, height: 96, channels: 3, background: '#3366cc' },
      })
        .jpeg()
        .toBuffer(),
      contentType: 'image/jpeg',
    });
    const signInWithGoogle = async () => {
      const { state, cookie } = await start();
      return callback(state, cookie).expect(302);
    };
    const avatarOf = (email: string) =>
      ctx.container.prisma.user
        .findUniqueOrThrow({
          where: { email },
          include: { profile: { include: { avatar: true } } },
        })
        .then((u) => u.profile?.avatar ?? null);

    beforeEach(async () => {
      ctx.google.identity = { ...ctx.google.identity, picture: PICTURE };
      ctx.images.image = await googlePhoto();
    });
    afterEach(() => {
      ctx.google.identity = { ...ctx.google.identity, picture: undefined };
    });

    it('stores the Google photo as the avatar of a new account (re-encoded, in our storage)', async () => {
      await signInWithGoogle();
      expect(ctx.images.requested).toEqual(['https://lh3.googleusercontent.com/a/photo-id=s512-c']);
      const avatar = await avatarOf('g.user@gmail.com');
      expect(avatar).toMatchObject({ kind: 'AVATAR', status: 'READY', detectedMime: 'image/jpeg' });
      const stored = ctx.storage.objects.get(avatar!.storageKey);
      expect((await sharp(stored!.body).metadata()).format).toBe('webp');
      expect(
        await ctx.container.prisma.auditLog.count({ where: { action: 'user.avatar_imported' } }),
      ).toBe(1);
    });

    it('lets the user replace it, and does not bring it back on later sign-ins', async () => {
      await signInWithGoogle();
      const user = await ctx.container.prisma.user.findUniqueOrThrow({
        where: { email: 'g.user@gmail.com' },
      });
      // The user removes the Google photo…
      await ctx.container.users.removeAvatar(user.id);
      // …and signs in with Google again: the photo stays removed.
      await signInWithGoogle();
      expect(await avatarOf('g.user@gmail.com')).toBeNull();
      expect(ctx.images.requested).toHaveLength(1);
    });

    it('fills in a missing photo when linking Google to an existing account', async () => {
      await signUp(ctx, 'g.user@gmail.com', 'Existing');
      await signInWithGoogle();
      expect(await avatarOf('g.user@gmail.com')).not.toBeNull();
    });

    it('never overrides a photo the user already chose', async () => {
      const { accessToken } = await signUp(ctx, 'g.user@gmail.com', 'Existing');
      await api()
        .put('/api/v1/me/avatar')
        .set('Authorization', `Bearer ${accessToken}`)
        .attach('avatar', (await googlePhoto()).body, {
          filename: 'me.jpg',
          contentType: 'image/jpeg',
        })
        .expect(200);
      const chosen = await avatarOf('g.user@gmail.com');
      await signInWithGoogle();
      expect((await avatarOf('g.user@gmail.com'))?.id).toBe(chosen!.id);
      expect(ctx.images.requested).toHaveLength(0);
    });

    it('still signs the user in when the photo cannot be downloaded', async () => {
      ctx.images.image = new Error('network down');
      const res = await signInWithGoogle();
      expect(new URL(res.headers.location!).searchParams.get('next')).toBe('/onboarding');
      expect(await avatarOf('g.user@gmail.com')).toBeNull();
    });

    it('ignores photo URLs that are not on Google hosts', async () => {
      ctx.google.identity = { ...ctx.google.identity, picture: 'https://169.254.169.254/latest' };
      await signInWithGoogle();
      expect(ctx.images.requested).toHaveLength(0);
      expect(await avatarOf('g.user@gmail.com')).toBeNull();
    });
  });

  it('reports provider availability', async () => {
    const res = await api().get('/api/v1/auth/providers').expect(200);
    expect(res.body).toEqual({ google: true });
  });
});
