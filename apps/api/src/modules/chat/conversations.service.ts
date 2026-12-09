import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@zevora/db';
import type { ConversationDto, CreateGroupInput, UserSummary } from '@zevora/contracts';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { AppError } from '../../lib/app-error.js';
import type { RealtimeHub } from '../realtime/hub.js';
import { messageInclude, toMessageDto, toUserSummary, userSummaryInclude } from './mappers.js';

const LIST_LIMIT = 200;

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

const directKeyOf = (a: string, b: string) => [a, b].sort().join(':');

/** Conversations the user can see: groups, DMs with messages, and DMs they started. */
const visibleTo = (userId: string, since?: Date): Prisma.ConversationMemberWhereInput => ({
  userId,
  leftAt: null,
  conversation: {
    deletedAt: null,
    OR: [{ type: { not: 'DIRECT' } }, { lastSeq: { gt: 0 } }, { createdById: userId }],
    ...(since ? { updatedAt: { gt: since } } : {}),
  },
});

export class ConversationsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: ObjectStorage | undefined,
    private readonly hub: RealtimeHub,
    private readonly logger: Logger,
  ) {}

  // ── Reads ──────────────────────────────────────────────────────────────────

  /** Builds per-user DTOs for the given conversations in a fixed number of queries. */
  async dtosFor(userId: string, conversationIds: string[]): Promise<ConversationDto[]> {
    if (conversationIds.length === 0) return [];
    const rows = await this.prisma.conversation.findMany({
      where: { id: { in: conversationIds }, deletedAt: null },
      include: {
        members: {
          where: { leftAt: null },
          include: { user: { include: userSummaryInclude } },
          orderBy: { joinedAt: 'asc' },
        },
      },
    });
    const lastMessages = await this.prisma.message.findMany({
      where: {
        OR: rows
          .filter((c) => c.lastSeq > 0n)
          .map((c) => ({ conversationId: c.id, seq: c.lastSeq })),
      },
      include: messageInclude,
    });
    const lastDtos = await Promise.all(lastMessages.map((m) => toMessageDto(m, this.storage)));
    const lastByConversation = new Map(lastDtos.map((m) => [m.conversationId, m]));

    const dtos = await Promise.all(
      rows.map(async (conversation): Promise<ConversationDto | null> => {
        const mine = conversation.members.find((m) => m.userId === userId);
        if (!mine) return null;
        const members = await Promise.all(
          conversation.members.map(async (m) => ({
            user: await toUserSummary(m.user, this.storage),
            role: m.role,
            lastDeliveredSeq: Number(m.lastDeliveredSeq),
            lastReadSeq: Number(m.lastReadSeq),
          })),
        );
        const peer: UserSummary | null =
          conversation.type === 'DIRECT'
            ? (members.find((m) => m.user.id !== userId)?.user ?? null)
            : null;
        const last = lastByConversation.get(conversation.id);
        return {
          id: conversation.id,
          type: conversation.type,
          context: conversation.context,
          title: conversation.title,
          description: conversation.description,
          peer,
          members,
          lastSeq: Number(conversation.lastSeq),
          lastMessage: last ?? null,
          unreadCount: mine.unreadCount,
          mutedUntil: mine.mutedUntil?.toISOString() ?? null,
          pinnedAt: mine.pinnedAt?.toISOString() ?? null,
          createdAt: conversation.createdAt.toISOString(),
          updatedAt: conversation.updatedAt.toISOString(),
        };
      }),
    );
    return dtos.filter((d): d is ConversationDto => d !== null);
  }

  async list(userId: string, since?: Date): Promise<ConversationDto[]> {
    const memberships = await this.prisma.conversationMember.findMany({
      where: visibleTo(userId, since),
      select: { conversationId: true },
      orderBy: { conversation: { lastMessageAt: { sort: 'desc', nulls: 'last' } } },
      take: LIST_LIMIT,
    });
    const dtos = await this.dtosFor(
      userId,
      memberships.map((m) => m.conversationId),
    );
    const order = new Map(memberships.map((m, index) => [m.conversationId, index]));
    return dtos.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  }

  async get(userId: string, conversationId: string): Promise<ConversationDto> {
    const [dto] = await this.dtosFor(userId, [conversationId]);
    if (!dto) throw new AppError('NOT_FOUND', 'Conversation not found');
    return dto;
  }

  /** Throws NOT_FOUND (never FORBIDDEN) so ids of other people's conversations can't be probed. */
  async requireMember(userId: string, conversationId: string) {
    const member = await this.prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
    });
    if (!member || member.leftAt) throw new AppError('NOT_FOUND', 'Conversation not found');
    return member;
  }

  /** Conversation ids to subscribe a freshly connected socket to. */
  async roomIdsFor(userId: string): Promise<string[]> {
    const rows = await this.prisma.conversationMember.findMany({
      where: visibleTo(userId),
      select: { conversationId: true },
      take: 1000,
    });
    return rows.map((r) => r.conversationId);
  }

  // ── Writes ─────────────────────────────────────────────────────────────────

  /** Idempotent: the same two people always share one DM (enforced by `directKey`). */
  async createDirect(userId: string, otherUserId: string): Promise<ConversationDto> {
    if (userId === otherUserId) {
      throw new AppError('VALIDATION_FAILED', 'You cannot start a chat with yourself');
    }
    const other = await this.prisma.user.findFirst({
      where: { id: otherUserId, status: 'ACTIVE', username: { not: null } },
      select: { id: true },
    });
    if (!other) throw new AppError('NOT_FOUND', 'User not found');

    const directKey = directKeyOf(userId, otherUserId);
    let conversationId = (
      await this.prisma.conversation.findUnique({ where: { directKey }, select: { id: true } })
    )?.id;

    if (!conversationId) {
      try {
        const created = await this.prisma.conversation.create({
          data: {
            type: 'DIRECT',
            directKey,
            createdById: userId,
            members: { create: [{ userId }, { userId: otherUserId }] },
          },
          select: { id: true },
        });
        conversationId = created.id;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        // Both people started the chat at the same moment; use the one that won.
        conversationId = (
          await this.prisma.conversation.findUniqueOrThrow({
            where: { directKey },
            select: { id: true },
          })
        ).id;
      }
    }
    // Only the creator's devices join now. The other person is brought in by the first
    // message, so nobody can fill someone's chat list with empty conversations.
    this.hub.joinConversation([userId], conversationId);
    return this.get(userId, conversationId);
  }

  async createGroup(userId: string, input: CreateGroupInput): Promise<ConversationDto> {
    const memberIds = [...new Set(input.memberIds)].filter((id) => id !== userId);
    if (memberIds.length === 0) {
      throw new AppError('VALIDATION_FAILED', 'Add at least one other person');
    }
    const found = await this.prisma.user.count({
      where: { id: { in: memberIds }, status: 'ACTIVE', username: { not: null } },
    });
    if (found !== memberIds.length)
      throw new AppError('VALIDATION_FAILED', 'One or more people were not found');

    const conversation = await this.prisma.$transaction(async (tx) => {
      const created = await tx.conversation.create({
        data: {
          type: 'GROUP',
          title: input.title,
          createdById: userId,
          lastSeq: 1,
          lastMessageAt: new Date(),
          members: {
            create: [
              { userId, role: 'OWNER', lastReadSeq: 1, lastDeliveredSeq: 1 },
              ...memberIds.map((id) => ({ userId: id, lastReadSeq: 1, lastDeliveredSeq: 1 })),
            ],
          },
        },
        select: { id: true },
      });
      await tx.message.create({
        data: {
          conversationId: created.id,
          seq: 1,
          senderId: null,
          type: 'SYSTEM',
          clientMessageId: randomUUID(),
          metadata: { event: 'GROUP_CREATED', actorId: userId },
        },
      });
      return created;
    });

    const everyone = [userId, ...memberIds];
    this.hub.joinConversation(everyone, conversation.id);
    await this.announce(conversation.id, everyone);
    return this.get(userId, conversation.id);
  }

  /** Tells each member's devices about a conversation they just became part of. */
  async announce(conversationId: string, userIds: string[]): Promise<void> {
    try {
      await Promise.all(
        userIds.map(async (id) => {
          const [dto] = await this.dtosFor(id, [conversationId]);
          if (dto) this.hub.toUser(id, 'conversation:joined', { conversation: dto });
        }),
      );
    } catch (error) {
      // The conversation exists; clients still pick it up on their next list/sync fetch.
      this.logger.warn({ err: error, conversationId }, 'failed to announce conversation');
    }
  }
}
