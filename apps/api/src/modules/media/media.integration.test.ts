import type { AttachmentDto, MessageDto } from '@zevora/contracts';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  direct,
  makeUser,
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

const png = (width = 120, height = 80) =>
  sharp({ create: { width, height, channels: 3, background: '#2255ee' } })
    .png()
    .toBuffer();

describe.skipIf(!integrationEnabled)('media, locations and link cards', () => {
  let ctx: TestContext;
  let sockets: SocketHarness;
  let ada: ChatUser;
  let bob: ChatUser;
  let cleo: ChatUser;
  let convo: { id: string };
  const api = () => request(ctx.app);

  const upload = (
    user: ChatUser,
    conversationId: string,
    file: Buffer,
    name: string,
    fields: Record<string, string> = {},
  ) => {
    const req = api().post(`/api/v1/conversations/${conversationId}/attachments`).set(user.auth);
    for (const [key, value] of Object.entries(fields)) req.field(key, value);
    return req.attach('file', file, name);
  };
  const uploadOk = async (
    user: ChatUser,
    conversationId: string,
    file: Buffer,
    name: string,
    fields = {},
  ) =>
    (await upload(user, conversationId, file, name, fields).expect(201)).body
      .attachment as AttachmentDto;
  const send = (user: ChatUser, conversationId: string, body: Record<string, unknown>) =>
    api()
      .post(`/api/v1/conversations/${conversationId}/messages`)
      .set(user.auth)
      .send({ clientMessageId: crypto.randomUUID(), ...body });
  const history = async (user: ChatUser, conversationId: string) =>
    (await api().get(`/api/v1/conversations/${conversationId}/messages`).set(user.auth).expect(200))
      .body.items as MessageDto[];

  beforeAll(async () => {
    ctx = await createTestContext();
    sockets = await startSockets(ctx);
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada Lovelace');
    bob = await makeUser(ctx, 'bob', 'Bob');
    cleo = await makeUser(ctx, 'cleo', 'Cleo');
    convo = await direct(ctx, ada, bob);
  });
  afterAll(async () => {
    await sockets?.close();
    await ctx?.close();
  });

  describe('uploading images', () => {
    it('re-encodes to JPEG, makes a thumbnail and records the size', async () => {
      const attachment = await uploadOk(ada, convo.id, await png(4000, 3000), 'photo.png');
      expect(attachment).toMatchObject({
        kind: 'IMAGE',
        mimeType: 'image/jpeg',
        fileName: 'photo.png',
      });
      // Capped at 2048 on the long edge, aspect ratio kept.
      expect(attachment.width).toBe(2048);
      expect(attachment.height).toBe(1536);
      expect(attachment.thumbUrl).toContain('.thumb.webp');
      const keys = [...ctx.storage.objects.keys()];
      expect(keys).toHaveLength(2);
      const stored = ctx.storage.objects.get(keys.find((k) => !k.includes('thumb'))!)!;
      expect(stored.contentType).toBe('image/jpeg');
    });

    it('keeps transparent pictures as WebP so the transparency survives', async () => {
      const transparent = await sharp({
        create: {
          width: 40,
          height: 40,
          channels: 4,
          background: { r: 0, g: 0, b: 255, alpha: 0.5 },
        },
      })
        .png()
        .toBuffer();
      const attachment = await uploadOk(ada, convo.id, transparent, 'logo.png');
      expect(attachment.mimeType).toBe('image/webp');
    });

    it('strips EXIF metadata such as GPS and copyright', async () => {
      const withExif = await sharp({
        create: { width: 50, height: 50, channels: 3, background: '#fff' },
      })
        .jpeg()
        .withExif({ IFD0: { Copyright: 'private owner' } })
        .toBuffer();
      expect((await sharp(withExif).metadata()).exif).toBeDefined();
      await uploadOk(ada, convo.id, withExif, 'selfie.jpg');
      const stored = [...ctx.storage.objects.values()].find((o) => o.contentType === 'image/jpeg')!;
      expect((await sharp(stored.body).metadata()).exif).toBeUndefined();
    });

    it('trusts bytes, not the filename', async () => {
      // A "picture" that is really text, and a real picture with a document name.
      await upload(ada, convo.id, Buffer.from('<html>not an image</html>'), 'evil.jpg').expect(415);
      const real = await uploadOk(ada, convo.id, await png(), 'report.pdf');
      expect(real.kind).toBe('IMAGE');
    });
  });

  describe('rejecting unsafe or unknown files', () => {
    it('refuses programs however they are named or detected', async () => {
      const exe = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]);
      await upload(ada, convo.id, exe, 'holiday.pdf').expect(415);
      await upload(ada, convo.id, Buffer.from('echo hi'), 'run.sh').expect(415);
      await upload(ada, convo.id, Buffer.from('anything'), 'setup.EXE').expect(415);
    });

    it('refuses unrecognisable binary data and empty uploads', async () => {
      await upload(ada, convo.id, Buffer.from([1, 2, 3, 0, 255, 254, 0, 9]), 'data.bin').expect(
        415,
      );
      await api().post(`/api/v1/conversations/${convo.id}/attachments`).set(ada.auth).expect(400);
    });

    it('enforces per-kind size limits', async () => {
      const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(26 * 1024 * 1024)]);
      await upload(ada, convo.id, big, 'huge.pdf').expect(413);
    });
  });

  describe('documents, audio and text', () => {
    it('stores a PDF as a download and a text file as a document', async () => {
      const pdf = await uploadOk(
        ada,
        convo.id,
        Buffer.from('%PDF-1.4\n%%EOF'),
        'Quarterly report.pdf',
      );
      expect(pdf).toMatchObject({ kind: 'DOCUMENT', mimeType: 'application/pdf' });
      expect(pdf.url).toContain('download=Quarterly%20report.pdf'); // forced "save as"
      const txt = await uploadOk(
        ada,
        convo.id,
        Buffer.from('plain notes\nsecond line'),
        'notes.txt',
      );
      expect(txt).toMatchObject({ kind: 'DOCUMENT', mimeType: 'text/plain' });
    });

    it('cleans hostile file names', async () => {
      const a = await uploadOk(ada, convo.id, Buffer.from('hello'), '../../etc/pass wd.txt');
      expect(a.fileName).toBe('pass wd.txt');
    });

    it('accepts voice notes recorded as WebM and clamps the duration', async () => {
      // A minimal EBML header is enough for type detection.
      const webm = Buffer.concat([
        Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01]),
        Buffer.from([0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84]),
        Buffer.from('webm'),
        Buffer.alloc(100),
      ]);
      const note = await uploadOk(ada, convo.id, webm, 'voice.webm', {
        voice: '1',
        durationMs: '999999999',
      });
      expect(note.kind).toBe('AUDIO');
      expect(note.mimeType).toBe('audio/webm');
      expect(note.durationMs).toBe(5 * 60 * 1000);
    });
  });

  describe('access control', () => {
    it('only members can upload', async () => {
      await upload(cleo, convo.id, await png(), 'x.png').expect(404);
    });

    it('uploads are unattached and unreadable by others until sent', async () => {
      const file = await uploadOk(ada, convo.id, await png(), 'x.png');
      await api().get(`/api/v1/media/${file.id}/url`).set(cleo.auth).expect(404);
      await api().get(`/api/v1/media/${file.id}/url`).set(bob.auth).expect(200); // same conversation
    });

    it("cannot send someone else's upload, reuse one, or mix kinds", async () => {
      const mine = await uploadOk(ada, convo.id, await png(), 'a.png');
      await send(bob, convo.id, { type: 'IMAGE', attachmentIds: [mine.id] }).expect(400);
      await send(ada, convo.id, { type: 'IMAGE', attachmentIds: [mine.id] }).expect(201);
      await send(ada, convo.id, { type: 'IMAGE', attachmentIds: [mine.id] }).expect(400); // reuse
      const doc = await uploadOk(ada, convo.id, Buffer.from('words'), 'w.txt');
      await send(ada, convo.id, { type: 'IMAGE', attachmentIds: [doc.id] }).expect(400); // wrong kind
      const other = await direct(ctx, ada, cleo);
      const elsewhere = await uploadOk(ada, other.id, await png(), 'b.png');
      await send(ada, convo.id, { type: 'IMAGE', attachmentIds: [elsewhere.id] }).expect(400);
    });
  });

  describe('media messages', () => {
    it('sends an image album with a caption, visible to the recipient', async () => {
      const first = await uploadOk(ada, convo.id, await png(100, 100), 'one.png');
      const second = await uploadOk(ada, convo.id, await png(200, 100), 'two.png');
      const sent = await send(ada, convo.id, {
        type: 'IMAGE',
        body: 'Look!',
        attachmentIds: [first.id, second.id],
      }).expect(201);
      expect(sent.body.message.body).toBe('Look!');
      expect(sent.body.message.attachments.map((a: AttachmentDto) => a.id)).toEqual([
        first.id,
        second.id,
      ]);
      const seen = (await history(bob, convo.id))[0]!;
      expect(seen.attachments).toHaveLength(2);
      expect(seen.attachments[0]!.url).toMatch(/^https:\/\/storage\.test\/chat\//);
    });

    it('validates the shape of each message type', async () => {
      await send(ada, convo.id, { type: 'IMAGE' }).expect(400); // needs a file
      await send(ada, convo.id, { type: 'TEXT' }).expect(400); // needs text
      await send(ada, convo.id, { body: 'hi', attachmentIds: [crypto.randomUUID()] }).expect(400);
      await send(ada, convo.id, { type: 'LOCATION' }).expect(400);
    });

    it('sends a voice note', async () => {
      const webm = Buffer.concat([
        Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81, 0x01]),
        Buffer.from([0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84]),
        Buffer.from('webm'),
        Buffer.alloc(50),
      ]);
      const note = await uploadOk(ada, convo.id, webm, 'v.webm', {
        voice: '1',
        durationMs: '4200',
      });
      const sent = await send(ada, convo.id, {
        type: 'VOICE_NOTE',
        attachmentIds: [note.id],
      }).expect(201);
      expect(sent.body.message).toMatchObject({ type: 'VOICE_NOTE', body: null });
      expect(sent.body.message.attachments[0].durationMs).toBe(4200);
    });
  });

  describe('locations', () => {
    it('sends a location and rejects impossible coordinates', async () => {
      const sent = await send(ada, convo.id, {
        type: 'LOCATION',
        location: { latitude: 51.5007, longitude: -0.1246, accuracy: 12, label: 'Big Ben' },
      }).expect(201);
      expect(sent.body.message.metadata.location).toEqual({
        latitude: 51.5007,
        longitude: -0.1246,
        accuracy: 12,
        label: 'Big Ben',
      });
      await send(ada, convo.id, {
        type: 'LOCATION',
        location: { latitude: 91, longitude: 0 },
      }).expect(400);
      await send(ada, convo.id, {
        type: 'LOCATION',
        location: { latitude: 0, longitude: 181 },
      }).expect(400);
    });
  });

  describe('forwarding and deleting files', () => {
    it('shares the stored file by reference and removes it only when the last copy goes', async () => {
      const target = await direct(ctx, ada, cleo);
      const file = await uploadOk(ada, convo.id, await png(), 'pic.png');
      const original = (
        await send(ada, convo.id, { type: 'IMAGE', attachmentIds: [file.id] }).expect(201)
      ).body.message as MessageDto;
      const objectsBefore = ctx.storage.objects.size;

      const forwarded = (
        await api()
          .post(`/api/v1/messages/${original.id}/forward`)
          .set(ada.auth)
          .send({ conversationIds: [target.id] })
          .expect(201)
      ).body.messages[0] as MessageDto;
      expect(forwarded.attachments[0]!.id).toBe(file.id); // same file, no copy
      expect(ctx.storage.objects.size).toBe(objectsBefore);

      await api()
        .delete(`/api/v1/messages/${original.id}?scope=everyone`)
        .set(ada.auth)
        .expect(204);
      expect(ctx.storage.objects.size).toBe(objectsBefore); // still referenced by the forward
      expect((await history(cleo, target.id))[0]!.attachments).toHaveLength(1);

      await api()
        .delete(`/api/v1/messages/${forwarded.id}?scope=everyone`)
        .set(ada.auth)
        .expect(204);
      expect(ctx.storage.objects.size).toBe(0); // last reference gone: bytes deleted
      const row = await ctx.container.prisma.mediaAsset.findUniqueOrThrow({
        where: { id: file.id },
      });
      expect(row.status).toBe('DELETED');
    });

    it('forwards a location', async () => {
      const target = await direct(ctx, ada, cleo);
      const sent = (
        await send(ada, convo.id, {
          type: 'LOCATION',
          location: { latitude: 10, longitude: 20 },
        }).expect(201)
      ).body.message as MessageDto;
      const forwarded = (
        await api()
          .post(`/api/v1/messages/${sent.id}/forward`)
          .set(ada.auth)
          .send({ conversationIds: [target.id] })
          .expect(201)
      ).body.messages[0] as MessageDto;
      expect(forwarded.metadata.location).toEqual({ latitude: 10, longitude: 20 });
    });

    it('tombstones show no files', async () => {
      const file = await uploadOk(ada, convo.id, await png(), 'pic.png');
      const sent = (
        await send(ada, convo.id, { type: 'IMAGE', attachmentIds: [file.id] }).expect(201)
      ).body.message as MessageDto;
      await api().delete(`/api/v1/messages/${sent.id}?scope=everyone`).set(ada.auth).expect(204);
      expect((await history(bob, convo.id))[0]).toMatchObject({
        attachments: [],
        deletedForEveryone: true,
      });
    });
  });

  describe('link cards', () => {
    const page = `<meta property="og:title" content="Great Article"><meta property="og:description" content="Worth reading">
      <meta property="og:site_name" content="Example"><meta property="og:image" content="https://cdn.example.com/cover.png">`;

    it('adds a card in the background, re-hosting the image', async () => {
      ctx.links.pages.set('https://example.com/post', page);
      ctx.links.images.set('https://cdn.example.com/cover.png', await png(800, 400));
      const watcher = await sockets.ready(bob.token);
      const updated = next(watcher, 'message:updated', 4000);

      const sent = (
        await send(ada, convo.id, { body: 'read https://example.com/post please' }).expect(201)
      ).body.message as MessageDto;
      expect(sent.linkPreview).toBeNull(); // sending never waits on someone else's website

      const card = (await updated).message.linkPreview!;
      expect(card).toMatchObject({
        url: 'https://example.com/post',
        title: 'Great Article',
        description: 'Worth reading',
        siteName: 'Example',
      });
      // The reader gets OUR copy of the image, never the third-party URL.
      expect(card.imageUrl).toMatch(/^https:\/\/storage\.test\/previews\//);
      expect(card.imageUrl).not.toContain('cdn.example.com');
      expect((await history(bob, convo.id))[0]!.linkPreview?.title).toBe('Great Article');
    });

    it('caches by URL so a link is fetched once', async () => {
      ctx.links.pages.set('https://example.com/post', page);
      const watcher = await sockets.ready(bob.token);
      const first = next(watcher, 'message:updated', 4000);
      await send(ada, convo.id, { body: 'https://example.com/post' }).expect(201);
      await first;
      const second = next(watcher, 'message:updated', 4000);
      await send(ada, convo.id, { body: 'again https://example.com/post' }).expect(201);
      await second;
      expect(ctx.links.pagesRequested).toHaveLength(1);
    });

    it('does nothing for plain text and for pages without metadata', async () => {
      await send(ada, convo.id, { body: 'no links' }).expect(201);
      await send(ada, convo.id, { body: 'https://example.com/empty' }).expect(201);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect((await history(bob, convo.id)).every((m) => m.linkPreview === null)).toBe(true);
    });

    it('refuses private addresses at the service level', async () => {
      const { LinkPreviewService, SafeLinkFetcher } = await import('../chat/link-preview.js');
      const service = new LinkPreviewService(
        ctx.container.prisma,
        ctx.storage,
        new SafeLinkFetcher(),
        ctx.container.logger,
      );
      expect(await service.resolve('http://169.254.169.254/latest/meta-data/')).toBeNull();
      expect(await service.resolve('http://localhost:3000/admin')).toBeNull();
      expect(await service.resolve('file:///etc/passwd')).toBeNull();
    });

    it('drops the card when an edit removes the link', async () => {
      ctx.links.pages.set('https://example.com/post', page);
      const watcher = await sockets.ready(bob.token);
      const carded = next(watcher, 'message:updated', 4000);
      const sent = (await send(ada, convo.id, { body: 'https://example.com/post' }).expect(201))
        .body.message as MessageDto;
      await carded;
      const edited = await api()
        .patch(`/api/v1/messages/${sent.id}`)
        .set(ada.auth)
        .send({ body: 'never mind' })
        .expect(200);
      expect(edited.body.message.linkPreview).toBeNull();
    });
  });
});
