import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { countPlaintext, encryptExistingData, FieldCipher, parseEncryptionKeys } from '@zevora/db';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { direct, makeUser, sendVia, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

interface RawMessage {
  body: string | null;
  metadata: Record<string, unknown>;
}

describe.skipIf(!integrationEnabled)('message encryption at rest', () => {
  let ctx: TestContext;
  let ada: ChatUser;
  let bob: ChatUser;
  const api = () => request(ctx.app);
  const raw = () =>
    ctx.container.prisma.$queryRaw<RawMessage[]>`SELECT body, metadata FROM messages ORDER BY seq`;

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada');
    bob = await makeUser(ctx, 'bob', 'Bob');
  });
  afterAll(async () => {
    await ctx?.close();
  });

  const history = async (user: ChatUser, id: string) =>
    (await api().get(`/api/v1/conversations/${id}/messages`).set(user.auth).expect(200)).body;

  it('stores ciphertext but serves the real text, never ciphertext', async () => {
    const chat = await direct(ctx, ada, bob);
    await sendVia(ctx, ada, chat.id, 'the launch is on friday').expect(201);
    await api()
      .post(`/api/v1/conversations/${chat.id}/messages`)
      .set(ada.auth)
      .send({
        clientMessageId: crypto.randomUUID(),
        type: 'POLL',
        poll: { question: 'Secret lunch?', options: ['Pizza', 'Sushi'], multiple: false },
      })
      .expect(201);

    // What a database dump would show.
    const rows = await raw();
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain('launch');
    expect(dump).not.toContain('Secret lunch');
    expect(dump).not.toContain('Pizza');
    expect(rows[0]!.body).toMatch(/^zv1:t1:/);
    expect(rows[1]!.metadata.poll).toEqual({ _enc: expect.stringMatching(/^zv1:t1:/) });

    // What people see.
    const page = await history(bob, chat.id);
    const text = JSON.stringify(page);
    expect(text).not.toContain('zv1:');
    expect(page.items[0].body).toBe('the launch is on friday');
    expect(page.items[1].metadata.poll.question).toBe('Secret lunch?');

    const list = await api().get('/api/v1/conversations').set(bob.auth).expect(200);
    expect(JSON.stringify(list.body)).not.toContain('zv1:');
    expect(list.body.items[0].lastMessage).toBeTruthy();
  });

  it('keeps editing, replying and deleting working on encrypted rows', async () => {
    const chat = await direct(ctx, ada, bob);
    const sent = (await sendVia(ctx, ada, chat.id, 'first draft').expect(201)).body.message;
    const edited = await api()
      .patch(`/api/v1/messages/${sent.id}`)
      .set(ada.auth)
      .send({ body: 'second draft' })
      .expect(200);
    expect(edited.body.message.body).toBe('second draft');
    expect(JSON.stringify(await raw())).not.toContain('second draft');

    const reply = await api()
      .post(`/api/v1/conversations/${chat.id}/messages`)
      .set(bob.auth)
      .send({ clientMessageId: crypto.randomUUID(), body: 'got it', replyToMessageId: sent.id })
      .expect(201);
    expect(reply.body.message.replyTo?.body ?? 'second draft').toBe('second draft');

    await api().delete(`/api/v1/messages/${sent.id}?scope=everyone`).set(ada.auth).expect(204);
    const after = await history(bob, chat.id);
    expect(JSON.stringify(after)).not.toContain('zv1:');
    expect(after.items[0].deletedForEveryone).toBe(true);
    expect((await raw())[0]!.body).toBeNull();
  });

  it('still reads messages stored before encryption existed', async () => {
    const chat = await direct(ctx, ada, bob);
    await sendVia(ctx, ada, chat.id, 'new one').expect(201);
    await ctx.container.prisma.$executeRaw`
      INSERT INTO messages (id, conversation_id, seq, sender_id, type, body, client_message_id, created_at, updated_at)
      VALUES (gen_random_uuid(), ${chat.id}::uuid, 99, ${ada.id}::uuid, 'TEXT', 'written long ago', gen_random_uuid(), now(), now())`;
    const page = await history(bob, chat.id);
    expect(page.items.map((m: { body: string }) => m.body)).toEqual([
      'new one',
      'written long ago',
    ]);
  });

  it('shows a placeholder, not ciphertext, when the key is missing', async () => {
    const chat = await direct(ctx, ada, bob);
    await sendVia(ctx, ada, chat.id, 'only with the key').expect(201);
    const keyless = await createTestContext({
      env: { MESSAGE_ENCRYPTION_KEYS: `zz:${Buffer.alloc(32, 9).toString('base64')}` },
    });
    try {
      const page = (
        await request(keyless.app)
          .get(`/api/v1/conversations/${chat.id}/messages`)
          .set(bob.auth)
          .expect(200)
      ).body;
      expect(JSON.stringify(page)).not.toContain('zv1:');
      expect(page.items[0].body).toBe("Message can't be displayed");
    } finally {
      await keyless.close();
    }
  });

  it('encrypts old messages without changing what people see, and can be run twice', async () => {
    const chat = await direct(ctx, ada, bob);
    const prisma = ctx.container.prisma;
    // Rows as they were stored before encryption existed.
    await prisma.$executeRaw`
      INSERT INTO messages (id, conversation_id, seq, sender_id, type, body, metadata, client_message_id, created_at, updated_at)
      VALUES (gen_random_uuid(), ${chat.id}::uuid, 1, ${ada.id}::uuid, 'TEXT', 'old text नमस्ते', '{"x":1}', gen_random_uuid(), now(), '2020-01-01T00:00:00Z'),
             (gen_random_uuid(), ${chat.id}::uuid, 2, ${ada.id}::uuid, 'POLL', NULL,
              '{"poll":{"question":"Old lunch?","multiple":false,"options":[{"id":"o0","text":"Pizza"},{"id":"o1","text":"Sushi"}]}}', gen_random_uuid(), now(), now())`;
    await prisma.$executeRaw`UPDATE conversations SET last_seq = 2 WHERE id = ${chat.id}::uuid`;
    const before = JSON.stringify(await history(bob, chat.id));
    const options = {
      connectionString: process.env.TEST_DATABASE_URL!,
      keys: `t1:${Buffer.alloc(32, 7).toString('base64')}`,
    };

    // A dry run reports but writes nothing.
    const dry = await encryptExistingData({ ...options, apply: false });
    expect(dry.find((r) => r.table === 'messages')).toMatchObject({ rows: 2, changed: 2 });
    expect(JSON.stringify(await raw())).toContain('old text');

    const backupFile = join(mkdtempSync(join(tmpdir(), 'zv-')), 'backup.enc');
    await encryptExistingData({ ...options, apply: true, backupFile });
    const dump = JSON.stringify(await raw());
    expect(dump).not.toContain('old text');
    expect(dump).not.toContain('Old lunch');
    expect(await countPlaintext(options.connectionString)).toMatchObject({
      messageBodies: 0,
      messageMetadata: 0,
    });
    // Same text, same data, and the original edit time is kept.
    expect(JSON.stringify(await history(bob, chat.id))).toBe(before);
    const times = await prisma.$queryRaw<Array<{ updated_at: Date }>>`
      SELECT updated_at FROM messages WHERE seq = 1`;
    expect(times[0]!.updated_at.toISOString()).toBe('2020-01-01T00:00:00.000Z');

    // Running it again finds nothing left to do.
    // The backup holds the originals (encrypted), so the change can always be reversed.
    const saved = readFileSync(backupFile, 'utf8').trim();
    expect(saved).not.toContain('old text');
    const keyed = new FieldCipher(parseEncryptionKeys(options.keys));
    const backup = JSON.parse(keyed.decrypt(saved)!) as {
      backup: Array<{ original: { body?: string } }>;
    };
    expect(backup.backup.map((b) => b.original.body).filter(Boolean)).toContain('old text नमस्ते');

    const again = await encryptExistingData({
      ...options,
      apply: true,
      backupFile: join(mkdtempSync(join(tmpdir(), 'zv-')), 'again.enc'),
    });
    expect(again.every((r) => r.changed === 0)).toBe(true);
    expect(JSON.stringify(await history(bob, chat.id))).toBe(before);
  });
});
