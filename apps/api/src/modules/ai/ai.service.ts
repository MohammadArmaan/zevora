import type { AiGate } from '../billing/ai-gate.js';
import {
  ASSISTANT_ID,
  ASSISTANT_MENTION,
  ASSISTANT_NAME,
  preferencesSchema,
  type AiSuggestDto,
  type AiSummaryDto,
  type ConversationDto,
  type MessageDto,
} from '@zevora/contracts';
import type { Bot, PrismaClient } from '@zevora/db';
import { extractText, getDocumentProxy } from 'unpdf';
import sharp from 'sharp';
import { z } from 'zod';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { AppError } from '../../lib/app-error.js';
import type { ChatSettings, ConversationsService } from '../chat/conversations.service.js';
import type { MessagesService } from '../chat/messages.service.js';
import type { RealtimeHub } from '../realtime/hub.js';
import type { LlmProvider } from './llm.js';
import {
  botPrompt,
  DOCUMENT_RULE,
  PICTURE_RULE,
  privatePrompt,
  replyPrompt,
  suggestPrompt,
  summaryPrompt,
  type AiTone,
  withChatNotes,
} from './prompts.js';
import { canReach, requireInside } from '../organizations/walls.js';

/** Context budgets in characters (about 4 per token), sized for Groq's free tier. */
const REPLY_CONTEXT = { messages: 40, chars: 6_000 };
const SUMMARY_CONTEXT = { messages: 300, chars: 14_000 };
const SUGGEST_CONTEXT = { messages: 15, chars: 3_000 };
const REPLY_MAX_CHARS = 1_500;
const BOT_REPLY_MAX_CHARS = 3_500;

class PictureError extends Error {}
class DocumentError extends Error {}

const DOC_TEXT_MAX = 24_000;
const TEXT_MIMES = /^(text\/|application\/(json|xml|csv))/;

const suggestionsSchema = z.object({ suggestions: z.array(z.string()) });

const oneLine = (text: string) => text.replace(/\s+/g, ' ').replace(/[<>]/g, '').trim();

/** Bubbles show plain text: drop markdown bold, but leave code blocks exactly as written. */
export const plainText = (text: string) =>
  text
    .split(/(```[\s\S]*?```)/)
    .map((part, i) => (i % 2 ? part : part.replace(/\*\*([^*\n]+)\*\*/g, '$1')))
    .join('');

export class AiService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly conversations: ConversationsService,
    private readonly messages: MessagesService,
    private readonly hub: RealtimeHub,
    private readonly gate: AiGate,
    private readonly llm: LlmProvider | undefined,
    private readonly logger: Logger,
    /** Needed to read pictures people ask about. */
    private readonly storage?: ObjectStorage,
  ) {}

  // ── "@zevora" and bots in a chat ──────────────────────────────────────────

  /** Answers a message that calls the assistant or a bot. Never throws: the message is sent. */
  async onMessage(message: MessageDto): Promise<void> {
    const { conversationId, senderId } = message;
    // A picture may arrive with no words at all (the caption is optional).
    const text = message.body ?? '';
    if (!this.llm || !senderId) return;
    if (!text && message.type !== 'IMAGE' && message.type !== 'DOCUMENT') return;
    try {
      const settings = await this.settings(conversationId);
      // In a private chat with a bot or Zevora AI, every message gets an answer.
      if (settings.botChat || settings.aiChat) {
        return await this.answerPrivately(message, senderId, text, settings);
      }
      if (!text.includes('@') && !message.replyToMessageId && !text.trim().endsWith('?')) return;
      if (settings.aiEnabled === false) return;
      for (const responder of await this.responders(message, text, settings)) {
        // A bot from outside the asker's organisation stays quiet.
        if (responder && !(await canReach(this.prisma, senderId, responder.ownerId))) continue;
        if ((await this.gate.take(senderId)) !== 'ok') return;
        const notes = settings.botSettings?.[responder?.id ?? 'zevora']?.notes;
        await this.reply(message, senderId, text, responder, notes);
      }
    } catch (error) {
      this.logger.error({ err: error, conversationId }, 'assistant failed');
    }
  }

  /** The private chat with Zevora AI, made the first time it is asked for. */
  openChat(userId: string): Promise<ConversationDto> {
    if (!this.llm) throw new AppError('AI_UNAVAILABLE', 'Zevora AI is not set up on this server');
    return this.conversations.openSolo(userId, {
      key: `ai:${userId}`,
      title: ASSISTANT_NAME,
      settings: { aiChat: true },
    });
  }

  private async answerPrivately(
    message: MessageDto,
    senderId: string,
    body: string,
    settings: ChatSettings,
  ): Promise<void> {
    const { conversationId } = message;
    let bot: Bot | null = null;
    if (settings.botChat) {
      const installed = await this.prisma.conversationBot.findFirst({
        where: { conversationId, botId: settings.botChat },
        select: { bot: true },
      });
      bot = installed?.bot ?? null;
    }
    const gone = !!settings.botChat && !bot;
    const hidden =
      !!bot &&
      bot.ownerId !== senderId &&
      (!bot.published || !(await canReach(this.prisma, senderId, bot.ownerId)));
    const allowed = gone || hidden ? 'ok' : await this.gate.take(senderId);
    // Silence would look broken here, so say why there is no real answer.
    const excuse = gone
      ? 'This bot is no longer available.'
      : hidden
        ? 'This bot is not public right now.'
        : allowed === 'busy'
          ? 'That is a lot at once. Ask me again in a few minutes.'
          : allowed === 'spent'
            ? "You've used today's AI allowance. It resets at midnight UTC."
            : null;
    if (excuse) {
      await this.messages.postAssistant(conversationId, {
        body: excuse,
        replyToMessageId: message.id,
        requestedBy: senderId,
      });
      return;
    }
    await this.reply(message, senderId, body, bot, undefined, true);
  }

  /** What the bot sells, so prices and stock come from the database and not from the model. */
  private async catalogue(botId: string): Promise<string> {
    const listings = await this.prisma.listing.findMany({
      where: { botId, active: true },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    if (listings.length === 0) return '';
    const lines = listings.map((item) => {
      const when = item.startsAt
        ? `, on ${item.startsAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST`
        : '';
      const where = item.venue ? `, at ${item.venue}` : '';
      const details = item.details ? ` (${item.details})` : '';
      return `- ${item.title}: ₹${item.pricePaise / 100}, ${item.quantity} available${when}${where}${details}`;
    });
    return [
      '',
      'What is on sale now. These are the only correct prices and stock, whatever your job says:',
      ...lines,
      'Customers buy by tapping the Buy button under the chat, when it is shown. Never ask for card or payment details, never say anything is booked or paid, and if they want to buy, tell them to tap Buy.',
    ].join('\n');
  }

  /** Who was called: by "@handle", or by replying to something they said. `null` is Zevora AI. */
  private async responders(
    message: MessageDto,
    body: string,
    settings: ChatSettings,
  ): Promise<Array<Bot | null>> {
    const installed = await this.prisma.conversationBot.findMany({
      where: { conversationId: message.conversationId },
      select: { bot: true },
    });
    const target = message.replyToMessageId
      ? await this.prisma.message.findUnique({
          where: { id: message.replyToMessageId },
          select: { metadata: true },
        })
      : null;
    const repliedTo = target?.metadata as { ai?: boolean; bot?: { id: string } } | undefined;

    const called: Array<Bot | null> = [];
    if (ASSISTANT_MENTION.test(body) || (repliedTo?.ai && !repliedTo.bot)) called.push(null);
    for (const { bot } of installed) {
      // Handles are [a-z0-9_] only, so they are safe inside a pattern.
      const mention = new RegExp(`(^|\\s)@${bot.handle}(?![a-z0-9_]|\\.[a-z0-9_])`, 'i');
      if (mention.test(body) || repliedTo?.bot?.id === bot.id) called.push(bot);
    }
    // Nobody was named: a bot set to take questions here answers them.
    if (called.length === 0 && body.trim().endsWith('?')) {
      const helper = installed.find(({ bot }) => settings.botSettings?.[bot.id]?.answersQuestions);
      if (helper) called.push(helper.bot);
    }
    return called.slice(0, 2);
  }

  private async reply(
    message: MessageDto,
    senderId: string,
    body: string,
    bot: Bot | null,
    notes: string | undefined,
    solo = false,
  ) {
    const { conversationId } = message;
    const typing = (isTyping: boolean) =>
      this.hub.toConversation(conversationId, 'typing:update', {
        conversationId,
        userId: ASSISTANT_ID,
        isTyping,
      });
    typing(true);
    let answer: string;
    try {
      // A picture sent with the question, or the one it replies to ("@zevora what is this?").
      const picture = await this.picture(message);
      if (message.type === 'IMAGE' && !picture) {
        throw new PictureError();
      }
      // The answer is visible to everyone, so it may only draw on what everyone can see:
      // otherwise someone added later would learn what was said before they joined.
      const { _max } = await this.prisma.conversationMember.aggregate({
        where: { conversationId, leftAt: null },
        _max: { joinedAtSeq: true, clearedAtSeq: true },
      });
      const joined = _max.joinedAtSeq ?? 0n;
      // Alone with it, "clear chat" also makes it forget what was cleared.
      const cleared = solo ? (_max.clearedAtSeq ?? 0n) : 0n;
      const context = await this.transcript(conversationId, senderId, {
        ...REPLY_CONTEXT,
        floor: cleared > joined ? cleared : joined,
      });
      const system = bot
        ? botPrompt(bot) + (await this.catalogue(bot.id))
        : (solo ? privatePrompt : replyPrompt)(await this.tone(senderId));
      const file = picture ? null : await this.document(message);
      if (message.type === 'DOCUMENT' && !file) throw new DocumentError();
      const framed = picture
        ? `${system}\n${PICTURE_RULE}`
        : file
          ? `${system}\n${DOCUMENT_RULE}`
          : system;
      answer = await this.llm!.generate({
        system: notes ? withChatNotes(framed, notes) : framed,
        user:
          `<chat>\n${context.text}\n</chat>\n\n` +
          (file
            ? `<document name="${file.name.replace(/"/g, "'")}">\n${file.text}\n</document>\n\n`
            : '') +
          `The request to answer: ${
            oneLine(body) ||
            (file ? 'Summarise this document.' : 'Look at the picture and tell me about it.')
          }`,
        ...(picture ? { images: [picture] } : {}),
        tier: 'smart',
        // Bots get more room: explanations and code need it.
        maxTokens: bot || solo ? 1_800 : 900,
        temperature: bot || solo ? 0.7 : 0.9,
      });
    } catch (error) {
      this.logger.warn({ err: error, conversationId }, 'assistant reply failed');
      answer =
        error instanceof PictureError
          ? 'I could not open that picture. Try sending it again.'
          : error instanceof DocumentError
            ? 'I can read PDFs and text files (txt, csv, json, md) that contain real text. ' +
              'This one is a scan, empty, or a type I cannot open.'
            : 'My brain just buffered. Hit me again in a minute.';
    } finally {
      typing(false);
    }
    await this.messages.postAssistant(conversationId, {
      // Chat bubbles show plain text, so drop the markdown emphasis models like to add.
      body: plainText(answer).slice(0, bot || solo ? BOT_REPLY_MAX_CHARS : REPLY_MAX_CHARS),
      replyToMessageId: message.id,
      requestedBy: senderId,
      ...(bot ? { bot: { id: bot.id, name: bot.name, emoji: bot.emoji } } : {}),
    });
  }

  /**
   * The picture a request is about: one sent with it, or the one it replies to. Shrunk to a
   * small JPEG, which is all the model needs and keeps the request light.
   */
  private async picture(message: MessageDto): Promise<{ mime: string; base64: string } | null> {
    if (!this.storage) return null;
    try {
      let messageId: string | null = message.type === 'IMAGE' ? message.id : null;
      if (!messageId && message.replyToMessageId) {
        const target = await this.prisma.message.findFirst({
          where: {
            id: message.replyToMessageId,
            conversationId: message.conversationId,
            type: 'IMAGE',
            deletedForEveryone: false,
          },
          select: { id: true },
        });
        messageId = target?.id ?? null;
      }
      if (!messageId) return null;
      const link = await this.prisma.messageAttachment.findFirst({
        where: { messageId, asset: { kind: 'IMAGE', status: 'READY', deletedAt: null } },
        orderBy: { position: 'asc' },
        select: { asset: { select: { storageKey: true } } },
      });
      if (!link) return null;
      const small = await sharp(await this.storage.get(link.asset.storageKey))
        .rotate()
        .resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 80 })
        .toBuffer();
      return { mime: 'image/jpeg', base64: small.toString('base64') };
    } catch (error) {
      this.logger.warn({ err: error, messageId: message.id }, 'could not read the picture');
      return null;
    }
  }

  /**
   * The document a request is about (sent with it, or replied to): its text, cut to a size the
   * model can take. Reads PDFs and plain-text types; scans without text give nothing.
   */
  private async document(message: MessageDto): Promise<{ name: string; text: string } | null> {
    if (!this.storage) return null;
    try {
      let messageId: string | null = message.type === 'DOCUMENT' ? message.id : null;
      if (!messageId && message.replyToMessageId) {
        const target = await this.prisma.message.findFirst({
          where: {
            id: message.replyToMessageId,
            conversationId: message.conversationId,
            type: 'DOCUMENT',
            deletedForEveryone: false,
          },
          select: { id: true },
        });
        messageId = target?.id ?? null;
      }
      if (!messageId) return null;
      const link = await this.prisma.messageAttachment.findFirst({
        where: { messageId, asset: { kind: 'DOCUMENT', status: 'READY', deletedAt: null } },
        orderBy: { position: 'asc' },
        select: {
          asset: {
            select: { storageKey: true, fileName: true, declaredMime: true, detectedMime: true },
          },
        },
      });
      if (!link) return null;
      const { asset } = link;
      const mime = asset.detectedMime ?? asset.declaredMime;
      const bytes = await this.storage.get(asset.storageKey);
      let text = '';
      if (mime === 'application/pdf') {
        const pdf = await getDocumentProxy(new Uint8Array(bytes));
        text = (await extractText(pdf, { mergePages: true })).text;
      } else if (TEXT_MIMES.test(mime)) {
        text = bytes.toString('utf8');
      }
      text = text
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (!text) return null;
      return { name: asset.fileName ?? 'document', text: text.slice(0, DOC_TEXT_MAX) };
    } catch (error) {
      this.logger.warn({ err: error, messageId: message.id }, 'could not read the document');
      return null;
    }
  }

  // ── Private help (only the person asking sees it) ─────────────────────────

  async summarise(
    userId: string,
    conversationId: string,
    afterSeq?: number,
  ): Promise<AiSummaryDto> {
    const { llm, floor } = await this.authorise(userId, conversationId);
    const after = BigInt(afterSeq ?? 0);
    const context = await this.transcript(conversationId, userId, {
      ...SUMMARY_CONTEXT,
      floor: after > floor ? after : floor,
    });
    if (context.count === 0) return { summary: 'Nothing to catch up on.', messageCount: 0 };
    const summary = await llm.generate({
      system: summaryPrompt(await this.tone(userId)),
      user: `<chat>\n${context.text}\n</chat>`,
      tier: 'smart',
      maxTokens: 1_500,
      temperature: 0.4,
    });
    return { summary, messageCount: context.count };
  }

  async suggest(userId: string, conversationId: string, draft: string): Promise<AiSuggestDto> {
    const { llm, floor } = await this.authorise(userId, conversationId);
    const context = await this.transcript(conversationId, userId, { ...SUGGEST_CONTEXT, floor });
    const typed = draft.trim();
    const raw = await llm.generate({
      system: suggestPrompt(await this.tone(userId), typed.length > 0),
      user: `<chat>\n${context.text}\n</chat>${typed ? `\n\nTyped so far: ${typed}` : ''}`,
      tier: 'fast',
      maxTokens: 700,
      temperature: 0.8,
      json: true,
    });
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = undefined;
    }
    const result = suggestionsSchema.safeParse(parsed);
    if (!result.success) {
      throw new AppError('AI_INVALID_OUTPUT', 'Zevora AI mumbled. Try again.');
    }
    return {
      suggestions: result.data.suggestions
        .map((s) => s.trim().slice(0, REPLY_MAX_CHARS))
        .filter(Boolean)
        .slice(0, 3),
    };
  }

  /** Each person in a DM, or a group's admins, can switch the assistant off for that chat. */
  async setEnabled(userId: string, conversationId: string, enabled: boolean): Promise<void> {
    const member = await this.conversations.requireMember(userId, conversationId);
    await requireInside(this.prisma, userId, conversationId);
    const conversation = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { type: true, settings: true, members: { where: { leftAt: null } } },
    });
    if (conversation.type !== 'DIRECT' && member.role === 'MEMBER') {
      throw new AppError('FORBIDDEN', 'Only group admins can change this');
    }
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { settings: { ...(conversation.settings as object), aiEnabled: enabled } },
    });
    await this.conversations.announce(
      conversationId,
      conversation.members.map((m) => m.userId),
    );
  }

  // ── Shared ────────────────────────────────────────────────────────────────

  private async authorise(userId: string, conversationId: string) {
    const member = await this.conversations.requireMember(userId, conversationId);
    await requireInside(this.prisma, userId, conversationId);
    if (!this.llm) throw new AppError('AI_UNAVAILABLE', 'Zevora AI is not set up on this server');
    if (!(await this.enabled(conversationId))) {
      throw new AppError('AI_NOT_PERMITTED', 'Zevora AI is turned off in this chat');
    }
    await this.gate.require(userId, 'Give Zevora AI a few minutes before asking again');
    const floor =
      member.joinedAtSeq > member.clearedAtSeq ? member.joinedAtSeq : member.clearedAtSeq;
    return { llm: this.llm, floor };
  }

  private async settings(conversationId: string): Promise<ChatSettings> {
    const row = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { settings: true },
    });
    return (row?.settings ?? {}) as ChatSettings;
  }

  private async enabled(conversationId: string): Promise<boolean> {
    return (await this.settings(conversationId)).aiEnabled !== false;
  }

  private async tone(userId: string): Promise<AiTone> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: { preferences: true },
    });
    const parsed = preferencesSchema.safeParse(profile?.preferences ?? {});
    return parsed.success ? parsed.data.aiTone : 'roast';
  }

  /** The newest messages `viewerId` may see, oldest first, within the size budget. */
  async transcript(
    conversationId: string,
    viewerId: string,
    options: { floor: bigint; messages: number; chars: number },
  ): Promise<{ text: string; count: number }> {
    const rows = await this.prisma.message.findMany({
      where: {
        conversationId,
        seq: { gt: options.floor },
        deletedForEveryone: false,
        type: { not: 'SYSTEM' },
        hiddenFor: { none: { userId: viewerId } },
      },
      orderBy: { seq: 'desc' },
      take: options.messages,
      select: {
        senderId: true,
        type: true,
        body: true,
        metadata: true,
        createdAt: true,
        sender: { select: { profile: { select: { displayName: true } } } },
      },
    });
    const lines: string[] = [];
    let size = 0;
    for (const row of rows) {
      const meta = row.metadata as {
        bot?: { name?: string };
        poll?: { question?: string };
        calendarEvent?: { title?: string; startsAt?: string };
      };
      const name = row.senderId
        ? oneLine(row.sender?.profile?.displayName ?? 'Someone')
        : oneLine(meta.bot?.name ?? ASSISTANT_NAME);
      const extra =
        row.type === 'TEXT'
          ? ''
          : row.type === 'POLL'
            ? `[poll: ${meta.poll?.question ?? ''}] `
            : row.type === 'EVENT'
              ? `[event: ${meta.calendarEvent?.title ?? ''} at ${meta.calendarEvent?.startsAt ?? ''}] `
              : `[${row.type.toLowerCase().replace('_', ' ')}] `;
      const when = row.createdAt.toISOString().slice(5, 16).replace('T', ' ');
      const line = `${when} ${name}${row.senderId === viewerId ? ' (me)' : ''}: ${extra}${oneLine(row.body ?? '').slice(0, 500)}`;
      if (size + line.length > options.chars && lines.length > 0) break;
      size += line.length;
      lines.push(line);
    }
    return { text: lines.reverse().join('\n'), count: lines.length };
  }
}
