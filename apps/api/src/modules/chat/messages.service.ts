import { Prisma, type PrismaClient } from '@zevora/db';
import type { MessageDto, MessagePage, SendMessageInput } from '@zevora/contracts';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';
import type { RealtimeHub } from '../realtime/hub.js';
import type { ConversationsService } from './conversations.service.js';
import { toMessageDto } from './mappers.js';

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export interface SendResult {
  message: MessageDto;
  /** True when this `clientMessageId` had already been stored (a retry); nothing is re-broadcast. */
  duplicate: boolean;
}

export class MessagesService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly conversations: ConversationsService,
    private readonly hub: RealtimeHub,
    private readonly logger: Logger,
  ) {}

  /**
   * The one implementation of "send a message" (REST and sockets both call it).
   * The sender comes from the verified session, never from the payload.
   */
  async send(userId: string, input: SendMessageInput): Promise<SendResult> {
    await this.conversations.requireMember(userId, input.conversationId);

    const existing = await this.findDuplicate(userId, input);
    if (existing) return { message: existing, duplicate: true };

    let stored;
    try {
      stored = await this.prisma.$transaction(async (tx) => {
        if (input.replyToMessageId) {
          const target = await tx.message.findFirst({
            where: { id: input.replyToMessageId, conversationId: input.conversationId },
            select: { id: true },
          });
          if (!target)
            throw new AppError('VALIDATION_FAILED', 'The message you replied to was not found');
        }
        // Incrementing lastSeq takes a row lock on the conversation, so concurrent sends are
        // serialised and every message gets the next number with no gaps or duplicates.
        const conversation = await tx.conversation.update({
          where: { id: input.conversationId },
          data: { lastSeq: { increment: 1 }, lastMessageAt: new Date() },
          select: { lastSeq: true, type: true },
        });
        const message = await tx.message.create({
          data: {
            conversationId: input.conversationId,
            seq: conversation.lastSeq,
            senderId: userId,
            type: input.type,
            body: input.body,
            clientMessageId: input.clientMessageId,
            replyToMessageId: input.replyToMessageId ?? null,
          },
        });
        await tx.conversationMember.updateMany({
          where: { conversationId: input.conversationId, leftAt: null, userId: { not: userId } },
          data: { unreadCount: { increment: 1 } },
        });
        // The sender has, by definition, read and received everything up to their own message.
        await tx.conversationMember.update({
          where: { conversationId_userId: { conversationId: input.conversationId, userId } },
          data: {
            lastReadSeq: conversation.lastSeq,
            lastDeliveredSeq: conversation.lastSeq,
            unreadCount: 0,
          },
        });
        return { message, conversationType: conversation.type };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Two sends with the same clientMessageId raced; the other one won.
        const winner = await this.findDuplicate(userId, input);
        if (winner) return { message: winner, duplicate: true };
      }
      throw error;
    }

    const dto = toMessageDto(stored.message);
    await this.publish(stored.conversationType, dto, userId);
    return { message: dto, duplicate: false };
  }

  private async findDuplicate(userId: string, input: SendMessageInput): Promise<MessageDto | null> {
    const row = await this.prisma.message.findUnique({
      where: {
        senderId_clientMessageId: { senderId: userId, clientMessageId: input.clientMessageId },
      },
    });
    if (!row) return null;
    if (row.conversationId !== input.conversationId) {
      throw new AppError(
        'CONFLICT',
        'This clientMessageId was already used in another conversation',
      );
    }
    return toMessageDto(row);
  }

  /** Fan-out after the commit. A failure here must never fail the (already stored) send. */
  private async publish(
    type: 'DIRECT' | 'GROUP' | 'CHANNEL',
    message: MessageDto,
    senderId: string,
  ): Promise<void> {
    try {
      const members = await this.prisma.conversationMember.findMany({
        where: { conversationId: message.conversationId, leftAt: null },
        select: { userId: true, unreadCount: true },
      });
      // First message of a DM: only now does the recipient's chat list learn about it.
      if (type === 'DIRECT' && message.seq === 1) {
        const others = members.map((m) => m.userId).filter((id) => id !== senderId);
        this.hub.joinConversation(others, message.conversationId);
        await this.conversations.announce(message.conversationId, others);
      }
      this.hub.toConversation(message.conversationId, 'message:new', { message });
      for (const member of members) {
        if (member.userId === senderId) continue;
        this.hub.toUser(member.userId, 'unread:changed', {
          conversationId: message.conversationId,
          unreadCount: member.unreadCount,
        });
      }
    } catch (error) {
      this.logger.error({ err: error, messageId: message.id }, 'failed to publish message');
    }
  }

  /** History, oldest → newest within the page. Members only see messages from when they joined. */
  async history(
    userId: string,
    conversationId: string,
    query: { beforeSeq?: number | undefined; afterSeq?: number | undefined; limit: number },
  ): Promise<MessagePage> {
    const member = await this.conversations.requireMember(userId, conversationId);
    const floor =
      member.joinedAtSeq > member.clearedAtSeq ? member.joinedAtSeq : member.clearedAtSeq;
    const forward = query.afterSeq !== undefined;

    const seq: Prisma.BigIntFilter = { gt: floor };
    if (query.beforeSeq !== undefined) seq.lt = BigInt(query.beforeSeq);
    if (forward) seq.gt = BigInt(Math.max(query.afterSeq!, Number(floor)));

    const rows = await this.prisma.message.findMany({
      where: { conversationId, seq },
      orderBy: { seq: forward ? 'asc' : 'desc' },
      take: query.limit + 1,
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    if (!forward) page.reverse();
    return { items: page.map(toMessageDto), hasMore };
  }

  /** Marks everything up to `upToSeq` as read; the unread count is recomputed, not trusted. */
  async markRead(userId: string, conversationId: string, upToSeq: number): Promise<number> {
    const member = await this.conversations.requireMember(userId, conversationId);
    const conversation = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { lastSeq: true },
    });
    const requested = BigInt(upToSeq);
    const capped = requested > conversation.lastSeq ? conversation.lastSeq : requested;
    const readUpTo = capped > member.lastReadSeq ? capped : member.lastReadSeq;

    const unreadCount = await this.prisma.message.count({
      where: {
        conversationId,
        seq: { gt: readUpTo },
        OR: [{ senderId: { not: userId } }, { senderId: null }],
        type: { not: 'SYSTEM' },
      },
    });
    await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId, userId } },
      data: {
        lastReadSeq: readUpTo,
        lastDeliveredSeq: member.lastDeliveredSeq > readUpTo ? member.lastDeliveredSeq : readUpTo,
        unreadCount,
      },
    });
    this.hub.toUser(userId, 'unread:changed', { conversationId, unreadCount });
    return unreadCount;
  }
}
