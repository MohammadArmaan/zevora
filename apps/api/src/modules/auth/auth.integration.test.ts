import { importPKCS8, SignJWT } from 'jose';
import { generateKeyPairSync } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TEST_PRIVATE_KEY, TEST_PROXY_SECRET } from '../../__tests__/env.js';
import {
  createTestContext,
  csrf,
  integrationEnabled,
  login,
  PASSWORD,
  refreshCookieFrom,
  signUp,
  type TestContext,
} from '../../__tests__/integration.js';

describe.skipIf(!integrationEnabled)('auth', () => {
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

  describe('registration & email verification', () => {
    it('registers, emails a verification link, and blocks login until verified', async () => {
      await api()
        .post('/api/v1/auth/register')
        .send({ email: 'Ada@Example.com', password: PASSWORD, displayName: 'Ada' })
        .expect(202);

      expect(ctx.mailer.sent).toHaveLength(1);
      expect(ctx.mailer.sent[0]!.to).toBe('ada@example.com');
      expect(ctx.mailer.sent[0]!.text).toContain('http://localhost:3000/verify-email?token=');

      const blocked = await api()
        .post('/api/v1/auth/login')
        .send({ email: 'ada@example.com', password: PASSWORD })
        .expect(403);
      expect(blocked.body.error.code).toBe('EMAIL_NOT_VERIFIED');

      const token = ctx.mailer.lastToken('ada@example.com');
      await api().post('/api/v1/auth/verify-email').send({ token }).expect(200);
      // Single use
      await api().post('/api/v1/auth/verify-email').send({ token }).expect(400);

      await login(ctx, 'ada@example.com');
    });

    it('does not reveal whether an email is registered', async () => {
      await signUp(ctx, 'ada@example.com');
      ctx.mailer.clear();

      const again = await api()
        .post('/api/v1/auth/register')
        .send({
          email: 'ada@example.com',
          password: 'another password 123',
          displayName: 'Mallory',
        })
        .expect(202);
      expect(again.body).toEqual({ status: 'verification_sent' });
      expect(ctx.mailer.sent[0]!.subject).toMatch(/already have/i);
      expect(await ctx.container.prisma.user.count()).toBe(1);
    });

    it('stores only a hash of the password and of verification tokens', async () => {
      await api()
        .post('/api/v1/auth/register')
        .send({ email: 'ada@example.com', password: PASSWORD, displayName: 'Ada' })
        .expect(202);
      const user = await ctx.container.prisma.user.findFirstOrThrow();
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
      const token = ctx.mailer.lastToken('ada@example.com');
      const stored = await ctx.container.prisma.verificationToken.findFirstOrThrow();
      expect(stored.tokenHash).not.toBe(token);
      expect(stored.tokenHash).toHaveLength(64);
    });

    it('rejects weak or malformed input', async () => {
      const res = await api()
        .post('/api/v1/auth/register')
        .send({ email: 'not-an-email', password: 'short', displayName: '' })
        .expect(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      const paths = (res.body.error.details as { path: string }[]).map((d) => d.path);
      expect(paths).toEqual(expect.arrayContaining(['email', 'password', 'displayName']));
    });
  });

  describe('login', () => {
    it('returns an access token and an httpOnly refresh cookie', async () => {
      await signUp(ctx);
      const res = await api()
        .post('/api/v1/auth/login')
        .send({ email: 'ada@example.com', password: PASSWORD })
        .expect(200);
      expect(res.body.expiresIn).toBe(900);
      const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) =>
        c.startsWith('zv_rt='),
      )!;
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
      expect(cookie).toMatch(/SameSite=Lax/);
      expect(cookie).not.toMatch(/Domain=/);
    });

    it('gives the same error for a wrong password and an unknown account', async () => {
      await signUp(ctx);
      const wrong = await api()
        .post('/api/v1/auth/login')
        .send({ email: 'ada@example.com', password: 'wrong password!' })
        .expect(401);
      const unknown = await api()
        .post('/api/v1/auth/login')
        .send({ email: 'nobody@example.com', password: 'wrong password!' })
        .expect(401);
      expect(wrong.body.error).toMatchObject({ code: 'INVALID_CREDENTIALS' });
      expect(unknown.body.error.message).toBe(wrong.body.error.message);
    });

    it('rate limits repeated attempts against one account', async () => {
      await signUp(ctx);
      for (let i = 0; i < 7; i++) {
        await api()
          .post('/api/v1/auth/login')
          .send({ email: 'ada@example.com', password: 'nope nope nope' });
      }
      const limited = await api()
        .post('/api/v1/auth/login')
        .send({ email: 'ada@example.com', password: PASSWORD })
        .expect(429);
      expect(limited.body.error.code).toBe('RATE_LIMITED');
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('trusts the forwarded client IP only with the proxy secret', async () => {
      await signUp(ctx);
      await api()
        .post('/api/v1/auth/login')
        .set('x-zevora-client-ip', '203.0.113.7')
        .send({ email: 'ada@example.com', password: PASSWORD })
        .expect(200);
      await api()
        .post('/api/v1/auth/login')
        .set('x-zevora-client-ip', '198.51.100.9')
        .set('x-zevora-proxy-secret', TEST_PROXY_SECRET)
        .send({ email: 'ada@example.com', password: PASSWORD })
        .expect(200);
      const logins = await ctx.container.prisma.auditLog.findMany({
        where: { action: 'auth.login' },
        orderBy: { createdAt: 'asc' },
      });
      expect(logins.map((l) => l.ipAddress)).not.toContain('203.0.113.7');
      expect(logins.at(-1)!.ipAddress).toBe('198.51.100.9');
    });
  });

  describe('access tokens', () => {
    it('authenticates /me and rejects missing, tampered, foreign and expired tokens', async () => {
      const { accessToken } = await signUp(ctx);
      await api().get('/api/v1/me').set('Authorization', `Bearer ${accessToken}`).expect(200);
      await api().get('/api/v1/me').expect(401);

      const [h, p, s] = accessToken.split('.');
      const tampered = `${h}.${p}x.${s}`;
      await api().get('/api/v1/me').set('Authorization', `Bearer ${tampered}`).expect(401);

      const foreignKey = generateKeyPairSync('ed25519').privateKey;
      const foreign = await new SignJWT({ sid: 'x', did: 'y' })
        .setProtectedHeader({ alg: 'EdDSA' })
        .setSubject('someone')
        .setIssuer('zevora-api')
        .setAudience('zevora')
        .setExpirationTime('5m')
        .sign(foreignKey);
      await api().get('/api/v1/me').set('Authorization', `Bearer ${foreign}`).expect(401);

      const key = await importPKCS8(TEST_PRIVATE_KEY, 'EdDSA');
      const expired = await new SignJWT({ sid: 'x', did: 'y' })
        .setProtectedHeader({ alg: 'EdDSA' })
        .setSubject('someone')
        .setIssuer('zevora-api')
        .setAudience('zevora')
        .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
        .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
        .sign(key);
      const res = await api()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${expired}`)
        .expect(401);
      expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    });
  });

  describe('refresh rotation', () => {
    it('requires the CSRF header and an allowed Origin', async () => {
      const { cookie } = await signUp(ctx);
      await api().post('/api/v1/auth/refresh').set('Cookie', cookie).expect(403);
      await api()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie)
        .set({ 'x-zevora-csrf': '1', origin: 'https://evil.example' })
        .expect(403);
    });

    it('rotates the refresh token on every use', async () => {
      const { cookie } = await signUp(ctx);
      const res = await api()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie)
        .set(csrf)
        .expect(200);
      const next = refreshCookieFrom(res.headers['set-cookie']);
      expect(next).not.toBe(cookie);
      await api()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${res.body.accessToken}`)
        .expect(200);
      await api().post('/api/v1/auth/refresh').set('Cookie', next).set(csrf).expect(200);
    });

    it('treats an immediate second use as a benign race (409), not theft', async () => {
      const { cookie } = await signUp(ctx);
      await api().post('/api/v1/auth/refresh').set('Cookie', cookie).set(csrf).expect(200);
      const race = await api()
        .post('/api/v1/auth/refresh')
        .set('Cookie', cookie)
        .set(csrf)
        .expect(409);
      expect(race.body.error.code).toBe('CONFLICT');
    });

    it('revokes the whole session when a rotated token is replayed later', async () => {
      const { cookie: stolen, accessToken } = await signUp(ctx);
      const res = await api()
        .post('/api/v1/auth/refresh')
        .set('Cookie', stolen)
        .set(csrf)
        .expect(200);
      const legit = refreshCookieFrom(res.headers['set-cookie']);

      // Move the rotation outside the grace window.
      await ctx.container.prisma.authSession.updateMany({
        where: { revokedReason: 'ROTATED' },
        data: { revokedAt: new Date(Date.now() - 60_000) },
      });

      await api().post('/api/v1/auth/refresh').set('Cookie', stolen).set(csrf).expect(401);
      // The legitimate holder is signed out too, and existing access tokens stop working.
      await api().post('/api/v1/auth/refresh').set('Cookie', legit).set(csrf).expect(401);
      await api().get('/api/v1/me').set('Authorization', `Bearer ${accessToken}`).expect(401);
      expect(
        await ctx.container.prisma.auditLog.count({
          where: { action: 'auth.refresh_reuse_detected' },
        }),
      ).toBe(1);
    });
  });

  describe('logout & sessions', () => {
    it('logout kills the refresh token and the access token immediately', async () => {
      const { cookie, accessToken } = await signUp(ctx);
      await api().post('/api/v1/auth/logout').set('Cookie', cookie).set(csrf).expect(204);
      await api().post('/api/v1/auth/refresh').set('Cookie', cookie).set(csrf).expect(401);
      await api().get('/api/v1/me').set('Authorization', `Bearer ${accessToken}`).expect(401);
    });

    it('lists sessions per device and revokes one or all others', async () => {
      const laptop = await signUp(ctx);
      const phone = await login(ctx, 'ada@example.com');
      const tablet = await login(ctx, 'ada@example.com');

      const list = await api()
        .get('/api/v1/auth/sessions')
        .set('Authorization', `Bearer ${laptop.accessToken}`)
        .expect(200);
      expect(list.body.items).toHaveLength(3);
      expect(list.body.items.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

      const phoneSession = (
        await api().get('/api/v1/auth/sessions').set('Authorization', `Bearer ${phone.accessToken}`)
      ).body.items.find((s: { current: boolean }) => s.current);
      await api()
        .delete(`/api/v1/auth/sessions/${phoneSession.id}`)
        .set('Authorization', `Bearer ${laptop.accessToken}`)
        .expect(204);
      await api().get('/api/v1/me').set('Authorization', `Bearer ${phone.accessToken}`).expect(401);

      const all = await api()
        .delete('/api/v1/auth/sessions')
        .set('Authorization', `Bearer ${laptop.accessToken}`)
        .expect(200);
      expect(all.body.revoked).toBe(1);
      await api()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${tablet.accessToken}`)
        .expect(401);
      await api()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${laptop.accessToken}`)
        .expect(200);
    });

    it("cannot revoke another user's session", async () => {
      const ada = await signUp(ctx, 'ada@example.com');
      const bob = await signUp(ctx, 'bob@example.com', 'Bob');
      const bobSession = (
        await api().get('/api/v1/auth/sessions').set('Authorization', `Bearer ${bob.accessToken}`)
      ).body.items[0];
      await api()
        .delete(`/api/v1/auth/sessions/${bobSession.id}`)
        .set('Authorization', `Bearer ${ada.accessToken}`)
        .expect(404);
      await api().get('/api/v1/me').set('Authorization', `Bearer ${bob.accessToken}`).expect(200);
    });
  });

  describe('password reset & change', () => {
    it('resets via emailed token, signs out everywhere, and the token is single-use', async () => {
      const { accessToken } = await signUp(ctx);
      await api()
        .post('/api/v1/auth/password/forgot')
        .send({ email: 'ada@example.com' })
        .expect(202);
      const token = ctx.mailer.lastToken('ada@example.com');

      await api()
        .post('/api/v1/auth/password/reset')
        .send({ token, newPassword: 'a brand new passphrase' })
        .expect(200);
      await api().get('/api/v1/me').set('Authorization', `Bearer ${accessToken}`).expect(401);
      await api()
        .post('/api/v1/auth/password/reset')
        .send({ token, newPassword: 'yet another passphrase' })
        .expect(400);

      await api()
        .post('/api/v1/auth/login')
        .send({ email: 'ada@example.com', password: PASSWORD })
        .expect(401);
      await login(ctx, 'ada@example.com', 'a brand new passphrase');
    });

    it('answers forgot-password identically for unknown emails and sends nothing', async () => {
      const res = await api()
        .post('/api/v1/auth/password/forgot')
        .send({ email: 'ghost@example.com' })
        .expect(202);
      expect(res.body).toEqual({ status: 'reset_sent' });
      expect(ctx.mailer.sent).toHaveLength(0);
    });

    it('rejects expired reset tokens', async () => {
      await signUp(ctx);
      await api()
        .post('/api/v1/auth/password/forgot')
        .send({ email: 'ada@example.com' })
        .expect(202);
      const token = ctx.mailer.lastToken('ada@example.com');
      await ctx.container.prisma.verificationToken.updateMany({
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await api()
        .post('/api/v1/auth/password/reset')
        .send({ token, newPassword: 'a brand new passphrase' })
        .expect(400);
    });

    it('changes password with the current one and keeps only this device signed in', async () => {
      const current = await signUp(ctx);
      const other = await login(ctx, 'ada@example.com');
      await api()
        .post('/api/v1/auth/password/change')
        .set('Authorization', `Bearer ${current.accessToken}`)
        .send({ currentPassword: 'not my password', newPassword: 'a brand new passphrase' })
        .expect(401);
      await api()
        .post('/api/v1/auth/password/change')
        .set('Authorization', `Bearer ${current.accessToken}`)
        .send({ currentPassword: PASSWORD, newPassword: 'a brand new passphrase' })
        .expect(200);
      await api()
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${current.accessToken}`)
        .expect(200);
      await api().get('/api/v1/me').set('Authorization', `Bearer ${other.accessToken}`).expect(401);
    });
  });
});
