import {
  BOTS_PER_CHAT,
  BOTS_PER_USER,
  botInputSchema,
  type BotDto,
  type BotInput,
} from '@zevora/contracts';
import { Prisma, type PrismaClient } from '@zevora/db';
import { z } from 'zod';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { AppError } from '../../lib/app-error.js';
import { RULES } from '../../middleware/rate-limit.js';
import type { LlmProvider } from '../ai/llm.js';
import { botDraftPrompt, botPrompt } from '../ai/prompts.js';
import type { ConversationsService } from '../chat/conversations.service.js';

const select = {
  id: true,
  name: true,
  handle: true,
  emoji: true,
  about: true,
  instructions: true,
} as const;

const draftSchema = z.object({
  name: z.string(),
  handle: z.string(),
  emoji: z.string(),
  about: z.string(),
  instructions: z.string(),
});

/** Turns whatever the model proposed into something that passes validation. */
function tidyDraft(draft: z.infer<typeof draftSchema>): BotInput {
  const name =
    draft.name
      .replace(/zevora/gi, '')
      .trim()
      .slice(0, 40) || 'My bot';
  const stem =
    draft.handle
      .toLowerCase()
      .replace(/[^a-z0-9_]|zevora/g, '')
      .replace(/^[^a-z]+|_?bot$/g, '')
      .slice(0, 24) || 'my';
  return {
    name: name.length < 2 ? 'My bot' : name,
    handle: `${stem}_bot`,
    emoji: draft.emoji.trim().slice(0, 8) || '🤖',
    about: draft.about.trim().slice(0, 160),
    instructions: draft.instructions.trim().slice(0, 2000),
  };
}

export class BotsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly conversations: ConversationsService,
    private readonly limiter: RateLimiter,
    private readonly llm: LlmProvider | undefined,
  ) {}

  list(userId: string): Promise<BotDto[]> {
    return this.prisma.bot.findMany({
      where: { ownerId: userId },
      select,
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(userId: string, input: BotInput): Promise<BotDto> {
    if ((await this.prisma.bot.count({ where: { ownerId: userId } })) >= BOTS_PER_USER) {
      throw new AppError('PLAN_LIMIT_REACHED', `You can have up to ${BOTS_PER_USER} bots`);
    }
    return this.unique(() =>
      this.prisma.bot.create({ data: { ...input, ownerId: userId }, select }),
    );
  }

  async update(userId: string, botId: string, input: BotInput): Promise<BotDto> {
    await this.own(userId, botId);
    const bot = await this.unique(() =>
      this.prisma.bot.update({ where: { id: botId }, data: input, select }),
    );
    await this.refreshChats(await this.chatsOf(botId));
    return bot;
  }

  async remove(userId: string, botId: string): Promise<void> {
    await this.own(userId, botId);
    const chats = await this.chatsOf(botId);
    await this.prisma.bot.delete({ where: { id: botId } });
    await this.refreshChats(chats);
  }

  /** "Describe what you want" → a ready-to-edit bot. */
  async draft(userId: string, description: string): Promise<BotInput> {
    const llm = await this.requireModel(userId);
    const raw = await llm.generate({
      system: botDraftPrompt,
      user: description,
      tier: 'smart',
      maxTokens: 1_500,
      temperature: 0.7,
      json: true,
    });
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = undefined;
    }
    const draft = draftSchema.safeParse(parsed);
    const result = draft.success ? botInputSchema.safeParse(tidyDraft(draft.data)) : undefined;
    if (!result?.success) {
      throw new AppError('AI_INVALID_OUTPUT', 'That did not come out right. Try again.');
    }
    return result.data;
  }

  /** Lets the owner try a bot before putting it in a chat. */
  async test(userId: string, botId: string, message: string): Promise<string> {
    const bot = await this.own(userId, botId);
    const llm = await this.requireModel(userId);
    return llm.generate({
      system: botPrompt(bot),
      user: `<chat>\n</chat>\n\nThe request to answer: ${message}`,
      tier: 'smart',
      maxTokens: 900,
      temperature: 0.7,
    });
  }

  async addToChat(userId: string, conversationId: string, botId: string): Promise<void> {
    await this.requireManager(userId, conversationId);
    await this.own(userId, botId);
    const present = await this.prisma.conversationBot.findMany({ where: { conversationId } });
    if (present.some((p) => p.botId === botId)) return;
    if (present.length >= BOTS_PER_CHAT) {
      throw new AppError('VALIDATION_FAILED', `A chat can have up to ${BOTS_PER_CHAT} bots`);
    }
    await this.prisma.conversationBot.create({ data: { conversationId, botId } });
    await this.refreshChats([conversationId]);
  }

  /** The bot's owner, or whoever can manage the chat, may take it out. */
  async removeFromChat(userId: string, conversationId: string, botId: string): Promise<void> {
    await this.conversations.requireMember(userId, conversationId);
    const bot = await this.prisma.bot.findUnique({ where: { id: botId } });
    if (bot?.ownerId !== userId) await this.requireManager(userId, conversationId);
    await this.prisma.conversationBot.deleteMany({ where: { conversationId, botId } });
    await this.refreshChats([conversationId]);
  }

  /** Either person in a DM, or a group's admins. */
  private async requireManager(userId: string, conversationId: string) {
    const member = await this.conversations.requireMember(userId, conversationId);
    const { type } = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { type: true },
    });
    if (type !== 'DIRECT' && member.role === 'MEMBER') {
      throw new AppError('FORBIDDEN', 'Only group admins can manage bots here');
    }
  }

  private async own(userId: string, botId: string) {
    const bot = await this.prisma.bot.findFirst({ where: { id: botId, ownerId: userId } });
    if (!bot) throw new AppError('NOT_FOUND', 'Bot not found');
    return bot;
  }

  private async requireModel(userId: string): Promise<LlmProvider> {
    if (!this.llm) throw new AppError('AI_UNAVAILABLE', 'Zevora AI is not set up on this server');
    if (!(await this.limiter.consume(RULES.aiRequest, userId)).allowed) {
      throw new AppError('RATE_LIMITED', 'Give Zevora AI a few minutes before asking again');
    }
    return this.llm;
  }

  private async unique<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError('CONFLICT', 'That handle is taken. Try another one.');
      }
      throw error;
    }
  }

  private async chatsOf(botId: string): Promise<string[]> {
    const rows = await this.prisma.conversationBot.findMany({ where: { botId } });
    return rows.map((r) => r.conversationId);
  }

  private async refreshChats(conversationIds: string[]): Promise<void> {
    for (const conversationId of conversationIds) {
      const members = await this.prisma.conversationMember.findMany({
        where: { conversationId, leftAt: null },
        select: { userId: true },
      });
      await this.conversations.announce(
        conversationId,
        members.map((m) => m.userId),
      );
    }
  }
}
