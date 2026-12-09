import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@zevora/db';
import {
  MESSAGE_DELETE_EVERYONE_WINDOW_MS,
  MESSAGE_EDIT_WINDOW_MS,
  type DeleteMessageInput,
  type EditMessageInput,
  type ForwardInput,
  type MessageDto,
  type MessagePage,
  type MessageType,
  type ReactInput,
  type SendMessageInput,
} from '@zevora/contracts';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';
import type { RealtimeHub } from '../realtime/hub.js';
import type { ConversationsService } from './conversations.service.js';
import { messageInclude, toMessageDto, type MessageRow } from './mappers.js';

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export interface SendResult {
  message: MessageDto;
  /** True when this `clientMessageId` had already been stored (a retry); nothing is re-broadcast. */
  duplicate: boolean;
}

/** Everything needed to store one message; the sender always comes from the verified session. */
interface StoreInput {
  conversationId: string;
  type: MessageType;
  body: string;
  clientMessageId: string;
  replyToMessageId?: string | undefined;
  metadata?: Prisma.InputJsonObject;
  forwarded?: boolean;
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

    const mentions = await this.validMentions(input.conversationId, input.mentions);
    try {
      const stored = await this.store(userId, {
        conversationId: input.conversationId,
        type: input.type,
        body: input.body,
        clientMessageId: input.clientMessageId,
        replyToMessageId: input.replyToMessageId,
        ...(mentions.length ? { metadata: { mentions } } : {}),
      });
      const dto = toMessageDto(stored.message);
      await this.publish(stored.conversationType, dto, userId);
      return { message: dto, duplicate: false };
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Two sends with the same clientMessageId raced; the other one won.
        const winner = await this.findDuplicate(userId, input);
        if (winner) return { message: winner, duplicate: true };
      }
      throw error;
    }
  }

  /** Keeps only ids that are current members, so a client can't "mention" outsiders. */
  private async validMentions(conversationId: string, ids: string[] | undefined) {
    const wanted = [...new Set(ids ?? [])];
    if (wanted.length === 0) return [];
    const members = await this.prisma.conversationMember.findMany({
      where: { conversationId, leftAt: null, userId: { in: wanted } },
      select: { userId: true },
    });
    return members.map((m) => m.userId);
  }

  private async store(userId: string, input: StoreInput) {
    return this.prisma.$transaction(async (tx) => {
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
          forwarded: input.forwarded ?? false,
          ...(input.metadata ? { metadata: input.metadata } : {}),
        },
        include: messageInclude,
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
  }

  private async findDuplicate(userId: string, input: SendMessageInput): Promise<MessageDto | null> {
    const row = await this.prisma.message.findUnique({
      where: {
        senderId_clientMessageId: { senderId: userId, clientMessageId: input.clientMessageId },
      },
      include: messageInclude,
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

  // ── Reads ──────────────────────────────────────────────────────────────────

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
      where: { conversationId, seq, hiddenFor: { none: { userId } } },
      orderBy: { seq: forward ? 'asc' : 'desc' },
      take: query.limit + 1,
      include: messageInclude,
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    if (!forward) page.reverse();
    return { items: page.map(toMessageDto), hasMore };
  }

  /** Loads a message the user is allowed to see, or throws NOT_FOUND. */
  private async visibleMessage(userId: string, messageId: string): Promise<MessageRow> {
    const row = await this.prisma.message.findUnique({
      where: { id: messageId },
      include: messageInclude,
    });
    if (!row) throw new AppError('NOT_FOUND', 'Message not found');
    const member = await this.conversations.requireMember(userId, row.conversationId);
    const floor =
      member.joinedAtSeq > member.clearedAtSeq ? member.joinedAtSeq : member.clearedAtSeq;
    const hidden = await this.prisma.messageHidden.findUnique({
      where: { messageId_userId: { messageId, userId } },
    });
    if (row.seq <= floor || hidden) throw new AppError('NOT_FOUND', 'Message not found');
    return row;
  }

  private async reload(messageId: string): Promise<MessageDto> {
    const row = await this.prisma.message.findUniqueOrThrow({
      where: { id: messageId },
      include: messageInclude,
    });
    return toMessageDto(row);
  }

  private broadcastUpdate(message: MessageDto) {
    this.hub.toConversation(message.conversationId, 'message:updated', { message });
  }

  // ── Edit / delete / react / forward ────────────────────────────────────────

  async edit(userId: string, input: EditMessageInput): Promise<MessageDto> {
    const row = await this.visibleMessage(userId, input.messageId);
    if (row.senderId !== userId) throw new AppError('NOT_FOUND', 'Message not found');
    if (row.type !== 'TEXT' || row.deletedForEveryone) {
      throw new AppError('VALIDATION_FAILED', 'This message cannot be edited');
    }
    if (Date.now() - row.createdAt.getTime() > MESSAGE_EDIT_WINDOW_MS) {
      throw new AppError('VALIDATION_FAILED', 'Messages can only be edited for 15 minutes');
    }
    if (row.body === input.body) return toMessageDto(row);
    await this.prisma.message.update({
      where: { id: row.id },
      data: { body: input.body, editedAt: new Date() },
    });
    const dto = await this.reload(row.id);
    this.broadcastUpdate(dto);
    return dto;
  }

  async remove(userId: string, input: DeleteMessageInput): Promise<void> {
    const row = await this.visibleMessage(userId, input.messageId);
    if (row.type === 'SYSTEM') throw new AppError('VALIDATION_FAILED', 'This cannot be deleted');

    if (input.scope === 'me') {
      await this.prisma.messageHidden.upsert({
        where: { messageId_userId: { messageId: row.id, userId } },
        create: { messageId: row.id, userId },
        update: {},
      });
      this.hub.toUser(userId, 'message:removed', {
        conversationId: row.conversationId,
        messageId: row.id,
      });
      return;
    }

    if (row.senderId !== userId) throw new AppError('NOT_FOUND', 'Message not found');
    if (row.deletedForEveryone) return;
    if (Date.now() - row.createdAt.getTime() > MESSAGE_DELETE_EVERYONE_WINDOW_MS) {
      throw new AppError('VALIDATION_FAILED', 'Too old to delete for everyone');
    }
    // The content is wiped for real, not just hidden: a tombstone keeps only the sequence slot.
    await this.prisma.$transaction([
      this.prisma.messageReaction.deleteMany({ where: { messageId: row.id } }),
      this.prisma.message.update({
        where: { id: row.id },
        data: { deletedForEveryone: true, deletedAt: new Date(), body: null, metadata: {} },
      }),
    ]);
    this.broadcastUpdate(await this.reload(row.id));
  }

  async react(userId: string, input: ReactInput): Promise<MessageDto> {
    const row = await this.visibleMessage(userId, input.messageId);
    if (row.type === 'SYSTEM' || row.deletedForEveryone) {
      throw new AppError('VALIDATION_FAILED', 'You cannot react to this message');
    }
    if (input.emoji === null) {
      await this.prisma.messageReaction.deleteMany({
        where: { messageId: row.id, userId },
      });
    } else {
      await this.prisma.messageReaction.upsert({
        where: { messageId_userId: { messageId: row.id, userId } },
        create: { messageId: row.id, userId, emoji: input.emoji },
        update: { emoji: input.emoji, createdAt: new Date() },
      });
    }
    const dto = await this.reload(row.id);
    this.broadcastUpdate(dto);
    return dto;
  }

  /** Copies a message into up to five other conversations. All targets are checked first. */
  async forward(userId: string, input: ForwardInput): Promise<MessageDto[]> {
    const source = await this.visibleMessage(userId, input.messageId);
    if (source.type === 'SYSTEM' || source.deletedForEveryone) {
      throw new AppError('VALIDATION_FAILED', 'This message cannot be forwarded');
    }
    const targets = [...new Set(input.conversationIds)];
    for (const id of targets) await this.conversations.requireMember(userId, id);

    const sent: MessageDto[] = [];
    for (const conversationId of targets) {
      const stored = await this.store(userId, {
        conversationId,
        type: source.type,
        body: source.body ?? '',
        clientMessageId: randomUUID(),
        forwarded: true,
        // Attachments travel with the message; mentions and system data do not.
        metadata: stripForwardMetadata(source.metadata),
      });
      const dto = toMessageDto(stored.message);
      await this.publish(stored.conversationType, dto, userId);
      sent.push(dto);
    }
    return sent;
  }

  // ── Receipts ───────────────────────────────────────────────────────────────

  private emitReceipt(
    conversationId: string,
    userId: string,
    deliveredSeq: bigint,
    readSeq: bigint,
  ) {
    this.hub.toConversation(conversationId, 'receipt:update', {
      conversationId,
      userId,
      deliveredSeq: Number(deliveredSeq),
      readSeq: Number(readSeq),
    });
  }

  /** The device has received messages up to `upToSeq`. Never moves backwards, never past the end. */
  async markDelivered(userId: string, conversationId: string, upToSeq: number): Promise<void> {
    const member = await this.conversations.requireMember(userId, conversationId);
    const { lastSeq } = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { lastSeq: true },
    });
    const requested = BigInt(upToSeq);
    const target = requested > lastSeq ? lastSeq : requested;
    if (target <= member.lastDeliveredSeq) return;
    await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId, userId } },
      data: { lastDeliveredSeq: target },
    });
    this.emitReceipt(conversationId, userId, target, member.lastReadSeq);
  }

  /** A device just connected: everything waiting for it counts as delivered. */
  async markAllDelivered(userId: string): Promise<void> {
    const changed = await this.prisma.$queryRaw<
      Array<{ conversation_id: string; last_seq: bigint; last_read_seq: bigint }>
    >`
      UPDATE conversation_members m
      SET last_delivered_seq = c.last_seq
      FROM conversations c
      WHERE m.conversation_id = c.id
        AND m.user_id = ${userId}::uuid
        AND m.left_at IS NULL
        AND m.last_delivered_seq < c.last_seq
      RETURNING m.conversation_id, c.last_seq, m.last_read_seq`;
    for (const row of changed) {
      this.emitReceipt(row.conversation_id, userId, row.last_seq, row.last_read_seq);
    }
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
    const deliveredUpTo = member.lastDeliveredSeq > readUpTo ? member.lastDeliveredSeq : readUpTo;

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
      data: { lastReadSeq: readUpTo, lastDeliveredSeq: deliveredUpTo, unreadCount },
    });
    this.hub.toUser(userId, 'unread:changed', { conversationId, unreadCount });
    if (readUpTo > member.lastReadSeq || deliveredUpTo > member.lastDeliveredSeq) {
      this.emitReceipt(conversationId, userId, deliveredUpTo, readUpTo);
    }
    return unreadCount;
  }
}

function stripForwardMetadata(metadata: unknown): Prisma.InputJsonObject {
  const {
    mentions: _mentions,
    event: _event,
    actorId: _actor,
    ...rest
  } = (metadata ?? {}) as Record<string, unknown>;
  return rest as Prisma.InputJsonObject;
}
