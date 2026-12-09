import type { AttachmentDto, MessageDto } from '@zevora/contracts';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { direct, makeUser, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

describe.skipIf(!integrationEnabled)('contacts, polls, events and downloads', () => {
  let ctx: TestContext;
  let ada: ChatUser;
  let bob: ChatUser;
  let cleo: ChatUser;
  let convo: { id: string };
  const api = () => request(ctx.app);
  const send = (user: ChatUser, body: Record<string, unknown>) =>
    api()
      .post(`/api/v1/conversations/${convo.id}/messages`)
      .set(user.auth)
      .send({ clientMessageId: crypto.randomUUID(), ...body });
  const respond = (user: ChatUser, messageId: string, values: string[]) =>
    api().put(`/api/v1/messages/${messageId}/response`).set(user.auth).send({ values });

  beforeAll(async () => {
    ctx = await createTestContext();
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada Lovelace');
    bob = await makeUser(ctx, 'bob', 'Bob');
    cleo = await makeUser(ctx, 'cleo', 'Cleo');
    convo = await direct(ctx, ada, bob);
  });
  afterAll(async () => ctx?.close());

  describe('contacts', () => {
    it('shares only public details of an existing person', async () => {
      const res = await send(ada, { type: 'CONTACT', contactUserId: cleo.id }).expect(201);
      expect(res.body.message.metadata.contact).toEqual({
        userId: cleo.id,
        username: 'cleo',
        displayName: 'Cleo',
      });
    });
    it('rejects people who do not exist', async () => {
      await send(ada, { type: 'CONTACT', contactUserId: crypto.randomUUID() }).expect(400);
    });
  });

  describe('polls', () => {
    const poll = { question: 'Lunch?', options: ['Pizza', 'Sushi'], multiple: false };

    it('creates options with ids and counts votes per option', async () => {
      const sent = (await send(ada, { type: 'POLL', poll }).expect(201)).body.message as MessageDto;
      expect(sent.metadata.poll).toMatchObject({
        question: 'Lunch?',
        multiple: false,
        options: [
          { id: 'o0', text: 'Pizza' },
          { id: 'o1', text: 'Sushi' },
        ],
      });
      await respond(bob, sent.id, ['o1']).expect(200);
      const after = (await respond(ada, sent.id, ['o1']).expect(200)).body.message as MessageDto;
      expect(after.responses).toEqual([{ value: 'o1', userIds: [bob.id, ada.id] }]);
    });

    it('changing a vote replaces it, and an empty list clears it', async () => {
      const sent = (await send(ada, { type: 'POLL', poll }).expect(201)).body.message as MessageDto;
      await respond(bob, sent.id, ['o0']).expect(200);
      const changed = (await respond(bob, sent.id, ['o1']).expect(200)).body.message as MessageDto;
      expect(changed.responses).toEqual([{ value: 'o1', userIds: [bob.id] }]);
      const cleared = (await respond(bob, sent.id, []).expect(200)).body.message as MessageDto;
      expect(cleared.responses).toEqual([]);
    });

    it('enforces single choice, valid options and at least two options', async () => {
      const sent = (await send(ada, { type: 'POLL', poll }).expect(201)).body.message as MessageDto;
      await respond(bob, sent.id, ['o0', 'o1']).expect(400);
      await respond(bob, sent.id, ['o9']).expect(400);
      await send(ada, { type: 'POLL', poll: { ...poll, options: ['Only one'] } }).expect(400);
    });

    it('allows several choices when the poll is multiple', async () => {
      const sent = (
        await send(ada, { type: 'POLL', poll: { ...poll, multiple: true } }).expect(201)
      ).body.message as MessageDto;
      const res = (await respond(bob, sent.id, ['o0', 'o1']).expect(200)).body
        .message as MessageDto;
      expect(res.responses.map((r) => r.value).sort()).toEqual(['o0', 'o1']);
    });

    it('hides the poll from people outside the chat', async () => {
      const sent = (await send(ada, { type: 'POLL', poll }).expect(201)).body.message as MessageDto;
      await respond(cleo, sent.id, ['o0']).expect(404);
    });
  });

  describe('events', () => {
    const event = { title: 'Launch party', startsAt: '2027-01-15T18:30:00+05:30', place: 'HQ' };

    it('stores the event and tracks one RSVP per person', async () => {
      const sent = (await send(ada, { type: 'EVENT', calendarEvent: event }).expect(201)).body
        .message as MessageDto;
      expect(sent.metadata.calendarEvent).toMatchObject({ title: 'Launch party', place: 'HQ' });
      await respond(bob, sent.id, ['MAYBE']).expect(200);
      const after = (await respond(bob, sent.id, ['GOING']).expect(200)).body.message as MessageDto;
      expect(after.responses).toEqual([{ value: 'GOING', userIds: [bob.id] }]);
    });

    it('rejects unknown responses and bad dates', async () => {
      const sent = (await send(ada, { type: 'EVENT', calendarEvent: event }).expect(201)).body
        .message as MessageDto;
      await respond(bob, sent.id, ['SURE']).expect(400);
      await send(ada, { type: 'EVENT', calendarEvent: { ...event, startsAt: 'tomorrow' } }).expect(
        400,
      );
    });

    it('cannot respond to an ordinary text message', async () => {
      const sent = (await send(ada, { type: 'TEXT', body: 'hi' }).expect(201)).body
        .message as MessageDto;
      await respond(bob, sent.id, ['GOING']).expect(400);
    });
  });

  it('forwarding a poll starts it fresh in the other chat, without votes', async () => {
    const sent = (
      await send(ada, {
        type: 'POLL',
        poll: { question: 'Q?', options: ['a', 'b'], multiple: false },
      }).expect(201)
    ).body.message as MessageDto;
    await respond(bob, sent.id, ['o0']).expect(200);
    const other = await direct(ctx, ada, cleo);
    const res = await api()
      .post(`/api/v1/messages/${sent.id}/forward`)
      .set(ada.auth)
      .send({ conversationIds: [other.id] })
      .expect(201);
    const copy = res.body.messages[0] as MessageDto;
    expect(copy.type).toBe('POLL');
    expect(copy.responses).toEqual([]);
    expect(copy.metadata.poll).toBeDefined();
  });

  describe('downloads', () => {
    it('gives images a "save as" link with a proper name, but only to members', async () => {
      const buffer = await sharp({
        create: { width: 20, height: 20, channels: 3, background: '#fff' },
      })
        .png()
        .toBuffer();
      const up = await api()
        .post(`/api/v1/conversations/${convo.id}/attachments`)
        .set(ada.auth)
        .attach('file', buffer, 'sunset.png')
        .expect(201);
      const attachment = up.body.attachment as AttachmentDto;
      const sent = await send(ada, { type: 'IMAGE', attachmentIds: [attachment.id] }).expect(201);
      expect(sent.body.message.attachments[0].url).not.toContain('download=');

      const dl = await api()
        .get(`/api/v1/media/${attachment.id}/url?download=1`)
        .set(bob.auth)
        .expect(200);
      expect(dl.body.attachment.url).toContain('download=sunset.jpg');
      await api().get(`/api/v1/media/${attachment.id}/url?download=1`).set(cleo.auth).expect(404);
    });
  });
});
