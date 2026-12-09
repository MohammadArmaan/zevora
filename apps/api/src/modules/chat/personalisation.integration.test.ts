import type { AttachmentDto, ConversationDto, MeDto } from '@zevora/contracts';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { direct, makeUser, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

describe.skipIf(!integrationEnabled)('personalisation', () => {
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

  const patchProfile = (user: ChatUser, body: Record<string, unknown>) =>
    api().patch('/api/v1/me/profile').set(user.auth).send(body);
  const patchPrefs = (user: ChatUser, body: Record<string, unknown>) =>
    api().patch('/api/v1/me/preferences').set(user.auth).send(body);
  const setLook = (user: ChatUser, body: Record<string, unknown>) =>
    api().put(`/api/v1/conversations/${convo.id}/appearance`).set(user.auth).send(body);
  const view = async (user: ChatUser) =>
    (await api().get(`/api/v1/conversations/${convo.id}`).set(user.auth).expect(200))
      .body as ConversationDto;
  const png = (color: string, w = 200, h = 120) =>
    sharp({ create: { width: w, height: h, channels: 3, background: color } })
      .png()
      .toBuffer();

  describe('profile: motto and built-in avatars', () => {
    it('saves a motto and a built-in avatar, which others see as a preset link', async () => {
      const res = await patchProfile(ada, { motto: 'Stay curious', avatarPreset: 'p07' }).expect(
        200,
      );
      expect((res.body as MeDto).profile).toMatchObject({
        motto: 'Stay curious',
        avatarPreset: 'p07',
        avatarUrl: 'preset:p07',
      });
      expect((await view(bob)).peer).toMatchObject({
        avatarUrl: 'preset:p07',
        motto: 'Stay curious',
      });
    });

    it('rejects unknown avatars and over-long mottos', async () => {
      await patchProfile(ada, { avatarPreset: 'p99' }).expect(400);
      await patchProfile(ada, { avatarPreset: 'evil' }).expect(400);
      await patchProfile(ada, { motto: 'x'.repeat(61) }).expect(400);
    });

    it('uploading a photo replaces the built-in avatar, and choosing one replaces the photo', async () => {
      await patchProfile(ada, { avatarPreset: 'p03' }).expect(200);
      const up = await api()
        .put('/api/v1/me/avatar')
        .set(ada.auth)
        .attach('avatar', await png('#0099ff', 64, 64), 'me.png')
        .expect(200);
      expect(up.body.profile.avatarPreset).toBeNull();
      expect(up.body.profile.avatarUrl).toMatch(/^https?:/);
      const back = await patchProfile(ada, { avatarPreset: 'p12' }).expect(200);
      expect(back.body.profile.avatarUrl).toBe('preset:p12');
      expect(ctx.storage.objects.size).toBe(0);
    });
  });

  describe('preferences', () => {
    it('starts with defaults and merges updates', async () => {
      const first = (await api().get('/api/v1/me').set(ada.auth).expect(200)).body as MeDto;
      expect(first.profile.preferences).toMatchObject({
        accent: 'ultramarine',
        fontSize: 'md',
        enterToSend: true,
        desktopNotifications: false,
      });
      await patchPrefs(ada, { accent: 'teal' }).expect(200);
      const second = (await patchPrefs(ada, { fontSize: 'lg', messageSounds: false }).expect(200))
        .body as MeDto;
      expect(second.profile.preferences).toMatchObject({
        accent: 'teal',
        fontSize: 'lg',
        messageSounds: false,
      });
    });

    it('rejects unknown values, empty updates, and pictures as the app default', async () => {
      await patchPrefs(ada, { accent: 'neon' }).expect(400);
      await patchPrefs(ada, {}).expect(400);
      await patchPrefs(ada, {
        defaultWallpaper: { kind: 'image', assetId: crypto.randomUUID() },
      }).expect(400);
      await patchPrefs(ada, { defaultWallpaper: { kind: 'color', value: '#102030' } }).expect(200);
    });
  });

  describe('per-chat appearance', () => {
    it('is private to the person who set it', async () => {
      const res = await setLook(ada, {
        wallpaper: { kind: 'color', value: '#112233' },
        accent: 'rose',
      }).expect(200);
      expect((res.body as ConversationDto).appearance).toEqual({
        wallpaper: { kind: 'color', value: '#112233' },
        accent: 'rose',
      });
      expect((await view(bob)).appearance).toBeNull();
    });

    it('clears back to the app defaults', async () => {
      await setLook(ada, { wallpaper: { kind: 'preset', id: 'dusk' }, accent: null }).expect(200);
      const cleared = (await setLook(ada, { wallpaper: null, accent: null }).expect(200))
        .body as ConversationDto;
      expect(cleared.appearance).toBeNull();
    });

    it('rejects bad colours and non-members', async () => {
      await setLook(ada, { wallpaper: { kind: 'color', value: 'red' }, accent: null }).expect(400);
      const cleo = await makeUser(ctx, 'cleo', 'Cleo');
      await setLook(cleo, { wallpaper: null, accent: 'teal' }).expect(404);
    });

    it('uses an uploaded picture, signs its url, and frees the old one when replaced', async () => {
      const upload = async (color: string) =>
        (
          await api()
            .post(`/api/v1/conversations/${convo.id}/attachments`)
            .set(ada.auth)
            .attach('file', await png(color), 'bg.png')
            .expect(201)
        ).body.attachment as AttachmentDto;

      const first = await upload('#336699');
      const set = (
        await setLook(ada, {
          wallpaper: { kind: 'image', assetId: first.id },
          accent: null,
        }).expect(200)
      ).body as ConversationDto;
      expect(set.appearance?.wallpaper).toMatchObject({ kind: 'image', assetId: first.id });
      expect(set.appearance?.wallpaper).toHaveProperty('url');
      const before = ctx.storage.objects.size;

      const second = await upload('#993366');
      await setLook(ada, { wallpaper: { kind: 'image', assetId: second.id }, accent: null }).expect(
        200,
      );
      // The first picture (and its thumbnail) are gone; the second one replaced them.
      expect(ctx.storage.objects.size).toBe(before);

      await setLook(ada, { wallpaper: null, accent: null }).expect(200);
      expect(ctx.storage.objects.size).toBe(0);
    });

    it("won't use someone else's upload", async () => {
      const theirs = (
        await api()
          .post(`/api/v1/conversations/${convo.id}/attachments`)
          .set(bob.auth)
          .attach('file', await png('#ffffff', 20, 20), 'x.png')
          .expect(201)
      ).body.attachment as AttachmentDto;
      await setLook(ada, { wallpaper: { kind: 'image', assetId: theirs.id }, accent: null }).expect(
        400,
      );
    });
  });

  describe('read receipts setting', () => {
    it('hides when you read from other people', async () => {
      await patchProfile(bob, { readReceiptsEnabled: false }).expect(200);
      await api()
        .post(`/api/v1/conversations/${convo.id}/messages`)
        .set(ada.auth)
        .send({ clientMessageId: crypto.randomUUID(), type: 'TEXT', body: 'hi' })
        .expect(201);
      await api()
        .post(`/api/v1/conversations/${convo.id}/read`)
        .set(bob.auth)
        .send({ upToSeq: 1 })
        .expect(200);

      const bobMember = (await view(ada)).members.find((m) => m.user.id === bob.id)!;
      expect(bobMember.lastReadSeq).toBe(0);
      // Bob's own view still knows what he has read.
      const bobsView = await view(bob);
      expect(bobsView.members.find((m) => m.user.id === bob.id)!.lastReadSeq).toBe(1);
      expect(bobsView.unreadCount).toBe(0);
    });
  });
});
