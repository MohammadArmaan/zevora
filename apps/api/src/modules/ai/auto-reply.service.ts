import type { AiGate } from '../billing/ai-gate.js';
import { preferencesSchema, type MessageDto } from '@zevora/contracts';
import type { PrismaClient } from '@zevora/db';
import type { Redis } from 'ioredis';
import type { Logger } from '../../infra/logger.js';
import type { ChatSettings } from '../chat/conversations.service.js';
import type { MessagesService } from '../chat/messages.service.js';
import type { PresenceService } from '../presence/presence.service.js';
import { plainText, type AiService } from './ai.service.js';
import type { LlmProvider } from './llm.js';
import { autoReplyPrompt } from './prompts.js';
import { shutOut } from '../organizations/walls.js';

/** At most one automatic reply per chat in this long. */
const COOLDOWN_S = 120;
/** Writing in a chat yourself holds your auto-reply there for this long. */
const PAUSE_S = 600;

const pauseKey = (userId: string, conversationId: string) =>
  `auto:pause:${userId}:${conversationId}`;
const coolKey = (userId: string, conversationId: string) => `auto:cool:${userId}:${conversationId}`;

/** "Reply for me": answers for people who turned it on and are not around. */
export class AutoReplyService {
  constructor(
    private readonly redis: Redis,
    private readonly prisma: PrismaClient,
    private readonly presence: PresenceService,
    private readonly messages: MessagesService,
    private readonly ai: AiService,
    private readonly gate: AiGate,
    private readonly llm: LlmProvider | undefined,
    private readonly logger: Logger,
  ) {}

  /** Only messages typed by people reach this, so two auto-replies can never loop. */
  async onMessage(message: MessageDto): Promise<void> {
    const { conversationId, senderId, body } = message;
    if (!this.llm || !senderId || !body) return;
    try {
      await this.redis.set(pauseKey(senderId, conversationId), '1', 'EX', PAUSE_S);
      const conversation = await this.prisma.conversation.findUniqueOrThrow({
        where: { id: conversationId },
        select: {
          type: true,
          settings: true,
          members: {
            where: { leftAt: null },
            select: {
              userId: true,
              joinedAtSeq: true,
              user: {
                select: { profile: { select: { displayName: true, preferences: true } } },
              },
            },
          },
        },
      });
      if ((conversation.settings as ChatSettings).aiEnabled === false) return;
      const mentioned = new Set((message.metadata.mentions as string[] | undefined) ?? []);
      // What everyone here can see; the reply is visible to all of them.
      const floor = conversation.members.reduce(
        (max, m) => (m.joinedAtSeq > max ? m.joinedAtSeq : max),
        0n,
      );
      let sent = 0;
      const shut = await shutOut(this.prisma, conversationId);
      for (const member of conversation.members) {
        if (member.userId === senderId || sent >= 2 || shut.has(member.userId)) continue;
        const prefs = preferencesSchema.safeParse(member.user.profile?.preferences ?? {});
        if (!prefs.success) continue;
        const auto = prefs.data.autoReply;
        const override = auto.chats[conversationId];
        const direct = conversation.type === 'DIRECT';
        const on = override ? override === 'on' : auto.enabled && (direct || auto.groups);
        if (!on || (!direct && !mentioned.has(member.userId))) continue;
        if (auto.when === 'away' && (await this.presence.isActive(member.userId))) continue;
        if (await this.redis.exists(pauseKey(member.userId, conversationId))) continue;
        const claimed = await this.redis.set(
          coolKey(member.userId, conversationId),
          '1',
          'EX',
          COOLDOWN_S,
          'NX',
        );
        if (!claimed) continue;
        if ((await this.gate.take(member.userId)) !== 'ok') continue;

        const name = member.user.profile?.displayName ?? 'this person';
        const context = await this.ai.transcript(conversationId, member.userId, {
          floor,
          messages: 15,
          chars: 3_000,
        });
        const reply = await this.llm.generate({
          system: autoReplyPrompt(name, auto.instructions),
          user: `<chat>\n${context.text}\n</chat>\n\nAnswer the latest message.`,
          tier: 'smart',
          maxTokens: 700,
          temperature: 0.5,
        });
        await this.messages.postAutoReply(
          member.userId,
          conversationId,
          plainText(reply).slice(0, 1_000),
          message.id,
        );
        sent++;
      }
    } catch (error) {
      this.logger.warn({ err: error, conversationId }, 'auto-reply failed');
    }
  }
}
