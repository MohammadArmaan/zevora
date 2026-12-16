import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@zevora/db';
import {
  ASSISTANT_ID,
  ASSISTANT_NAME,
  groupSettingsSchema,
  wallpaperInputSchema,
  type ChatAppearanceDto,
  type ChatAppearanceInput,
  type ConversationDto,
  type CreateGroupInput,
  type UserSummary,
} from '@zevora/contracts';
import { z } from 'zod';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { AppError } from '../../lib/app-error.js';
import type { RealtimeHub } from '../realtime/hub.js';
import { aliasesOf } from '../safety/blocks.js';
import { allTogether, canReach, shutOutOf } from '../organizations/walls.js';
import { messageInclude, toMessageDto, toUserSummary, userSummaryInclude } from './mappers.js';

/** Shape of `conversations.settings`. */
export interface ChatSettings {
  /** The bot this private chat is with. */
  botChat?: string;
  /** This is a private chat with Zevora AI. */
  aiChat?: boolean;
  /** Only Zevora writes here: organisation invitations. */
  notices?: boolean;
  aiEnabled?: boolean;
  onlyAdminsSend?: boolean;
  onlyAdminsEditInfo?: boolean;
  onlyAdminsAdd?: boolean;
  /** Keyed by bot id, or "zevora" for the built-in assistant. */
  botSettings?: Record<string, { notes: string; answersQuestions: boolean }>;
  /** Seconds until new messages disappear; absent or 0 means they stay. */
  disappearAfter?: number;
}

const LIST_LIMIT = 200;
const WALLPAPER_URL_TTL_SECONDS = 12 * 3600;
const storedAppearanceSchema = z.object({
  wallpaper: wallpaperInputSchema.nullable().default(null),
  accent: z.string().nullable().default(null),
});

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
        bots: { include: { bot: true }, orderBy: { createdAt: 'asc' } },
      },
    });
    const lastMessages = await this.prisma.message.findMany({
      where: {
        OR: rows
          .filter((c) => c.lastSeq > 0n)
          .map((c) => ({ conversationId: c.id, seq: c.lastSeq })),
        // A message that has run out never shows as the chat's preview.
        AND: [{ OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }],
      },
      include: messageInclude,
    });
    const lastDtos = await Promise.all(lastMessages.map((m) => toMessageDto(m, this.storage)));
    const lastByConversation = new Map(lastDtos.map((m) => [m.conversationId, m]));

    // Chats the organisation lock has closed for this person show nothing newer than that.
    const shutChats = await shutOutOf(
      this.prisma,
      rows.map((c) => c.id),
    );
    for (const [id, chat] of shutChats) {
      const shut = chat.get(userId);
      const last = lastByConversation.get(id);
      if (!shut || !last || new Date(last.createdAt) < shut.since) continue;
      const earlier = await this.prisma.message.findFirst({
        where: {
          conversationId: id,
          createdAt: { lt: shut.since },
          hiddenFor: { none: { userId } },
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
        orderBy: { seq: 'desc' },
        include: messageInclude,
      });
      if (earlier) lastByConversation.set(id, await toMessageDto(earlier, this.storage));
      else lastByConversation.delete(id);
    }

    // Chat wallpapers that are pictures: resolve every asset in one query.
    const imageIds = rows.flatMap((c) => {
      const mine = c.members.find((m) => m.userId === userId);
      const parsed = storedAppearanceSchema.safeParse(mine?.appearance ?? {});
      return parsed.success && parsed.data.wallpaper?.kind === 'image'
        ? [parsed.data.wallpaper.assetId]
        : [];
    });
    const images = new Map(
      (imageIds.length
        ? await this.prisma.mediaAsset.findMany({
            where: { id: { in: imageIds }, status: 'READY', deletedAt: null },
            select: { id: true, storageKey: true },
          })
        : []
      ).map((a) => [a.id, a.storageKey]),
    );

    // Your private nicknames and blocks.
    const peopleIds = [...new Set(rows.flatMap((c) => c.members.map((m) => m.userId)))];
    const aliases = await aliasesOf(this.prisma, userId, peopleIds);
    const blocked = new Set(
      (
        await this.prisma.userBlock.findMany({
          where: { blockerId: userId, blockedId: { in: peopleIds } },
          select: { blockedId: true },
        })
      ).map((b) => b.blockedId),
    );

    const dtos = await Promise.all(
      rows.map(async (conversation): Promise<ConversationDto | null> => {
        const mine = conversation.members.find((m) => m.userId === userId);
        if (!mine) return null;
        const members = await Promise.all(
          conversation.members.map(async (m) => ({
            user: await toUserSummary(m.user, this.storage),
            role: m.role,
            lastDeliveredSeq: Number(m.lastDeliveredSeq),
            // Someone who turned read receipts off never shows as having read anything.
            lastReadSeq:
              m.userId === userId || m.user.profile?.readReceiptsEnabled !== false
                ? Number(m.lastReadSeq)
                : 0,
          })),
        );
        const other: UserSummary | null =
          conversation.type === 'DIRECT'
            ? (members.find((m) => m.user.id !== userId)?.user ?? null)
            : null;
        const contact = other
          ? {
              realName: other.displayName,
              alias: aliases.get(other.id) ?? null,
              blocked: blocked.has(other.id),
            }
          : null;
        for (const m of members) {
          const alias = aliases.get(m.user.id);
          if (alias) m.user = { ...m.user, displayName: alias };
        }
        const peer = other ? (members.find((m) => m.user.id === other.id)?.user ?? null) : null;
        const last = lastByConversation.get(conversation.id);
        const settings = conversation.settings as ChatSettings;
        const botId = settings.botChat;
        const locked = !!shutChats.get(conversation.id)?.has(userId);
        const bot = botId ? conversation.bots.find((b) => b.botId === botId)?.bot : undefined;
        const assistant = settings.aiChat
          ? {
              id: ASSISTANT_ID,
              name: ASSISTANT_NAME,
              handle: 'zevora',
              emoji: '✨',
              about: 'Your private chat with Zevora AI',
            }
          : null;
        const botChat = botId
          ? {
              id: botId,
              name: bot?.name ?? conversation.title ?? 'Bot',
              handle: bot?.handle ?? '',
              emoji: bot?.emoji ?? '🤖',
              about: bot ? bot.about : 'This bot was deleted',
            }
          : settings.notices
            ? {
                id: ASSISTANT_ID,
                name: conversation.title ?? 'Zevora',
                handle: 'zevora',
                emoji: '🏢',
                about: 'Invitations from organisations. Only Zevora writes here.',
              }
            : assistant;
        const manages = conversation.type === 'DIRECT' || mine.role !== 'MEMBER';
        return {
          id: conversation.id,
          type: conversation.type,
          context: conversation.context,
          title: conversation.title,
          description: conversation.description,
          botChat,
          peer,
          contact,
          members,
          lastSeq: Number(conversation.lastSeq),
          lastMessage: last ?? null,
          unreadCount: locked ? 0 : mine.unreadCount,
          locked,
          notices: !!settings.notices,
          mutedUntil: mine.mutedUntil?.toISOString() ?? null,
          pinnedAt: mine.pinnedAt?.toISOString() ?? null,
          hidden: mine.archivedAt !== null,
          disappearAfter: settings.disappearAfter ?? 0,
          aiEnabled: settings.aiEnabled !== false,
          groupSettings: groupSettingsSchema.parse(conversation.settings ?? {}),
          assistantNotes: manages ? (settings.botSettings?.zevora?.notes ?? '') : '',
          bots: conversation.bots.map(({ bot }) => ({
            notes: manages ? (settings.botSettings?.[bot.id]?.notes ?? '') : '',
            answersQuestions: settings.botSettings?.[bot.id]?.answersQuestions ?? false,
            id: bot.id,
            name: bot.name,
            handle: bot.handle,
            emoji: bot.emoji,
            mine: bot.ownerId === userId,
          })),
          appearance: await this.appearanceDto(mine.appearance, images),
          createdAt: conversation.createdAt.toISOString(),
          updatedAt: conversation.updatedAt.toISOString(),
        };
      }),
    );
    return dtos.filter((d): d is ConversationDto => d !== null);
  }

  /**
   * A private chat between one person and something that is not a person (a bot, Zevora AI),
   * made the first time they ask for it.
   */
  async openSolo(
    userId: string,
    chat: { key: string; title: string; settings: ChatSettings; botId?: string },
  ): Promise<ConversationDto> {
    const existing = () =>
      this.prisma.conversation.findUnique({ where: { directKey: chat.key }, select: { id: true } });
    let id = (await existing())?.id;
    if (!id) {
      try {
        const created = await this.prisma.conversation.create({
          data: {
            type: 'DIRECT',
            directKey: chat.key,
            title: chat.title,
            createdById: userId,
            settings: chat.settings as Prisma.InputJsonObject,
            members: { create: [{ userId }] },
            ...(chat.botId ? { bots: { create: [{ botId: chat.botId }] } } : {}),
          },
          select: { id: true },
        });
        id = created.id;
      } catch (error) {
        // Opened twice at once: use the one that won.
        if (!isUniqueViolation(error)) throw error;
        id = (await existing())!.id;
      }
    }
    this.hub.joinConversation([userId], id);
    return this.get(userId, id);
  }

  private async appearanceDto(
    stored: unknown,
    images: Map<string, string>,
  ): Promise<ChatAppearanceDto | null> {
    const parsed = storedAppearanceSchema.safeParse(stored ?? {});
    if (!parsed.success) return null;
    const { wallpaper, accent } = parsed.data;
    let resolved: ChatAppearanceDto['wallpaper'] = null;
    if (wallpaper?.kind === 'image') {
      const key = images.get(wallpaper.assetId);
      if (key && this.storage) {
        resolved = {
          kind: 'image',
          assetId: wallpaper.assetId,
          url: await this.storage.signedGetUrl(key, WALLPAPER_URL_TTL_SECONDS),
        };
      }
    } else if (wallpaper) {
      resolved = wallpaper;
    }
    if (!resolved && !accent) return null;
    return { wallpaper: resolved, accent: accent as ChatAppearanceDto['accent'] };
  }

  /** Your own look for one chat. Never visible to the other people in it. */
  async setAppearance(
    userId: string,
    conversationId: string,
    input: ChatAppearanceInput,
  ): Promise<ConversationDto> {
    const member = await this.requireMember(userId, conversationId);
    const previous = storedAppearanceSchema.safeParse(member.appearance ?? {});
    const oldImageId =
      previous.success && previous.data.wallpaper?.kind === 'image'
        ? previous.data.wallpaper.assetId
        : null;

    if (input.wallpaper?.kind === 'image') {
      const asset = await this.prisma.mediaAsset.findFirst({
        where: {
          id: input.wallpaper.assetId,
          ownerId: userId,
          conversationId,
          kind: 'IMAGE',
          status: 'READY',
          deletedAt: null,
          attachments: { none: {} },
        },
        select: { id: true },
      });
      if (!asset) throw new AppError('VALIDATION_FAILED', 'Upload a picture for this chat first');
    }
    const empty = !input.wallpaper && !input.accent;
    await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId, userId } },
      data: {
        appearance: empty ? Prisma.DbNull : { wallpaper: input.wallpaper, accent: input.accent },
      },
    });

    // A replaced or removed picture is no longer needed anywhere: free the storage.
    const keepsOld = input.wallpaper?.kind === 'image' && input.wallpaper.assetId === oldImageId;
    if (oldImageId && !keepsOld) {
      const old = await this.prisma.mediaAsset.findUnique({ where: { id: oldImageId } });
      if (old && old.ownerId === userId) {
        await this.prisma.mediaAsset.update({
          where: { id: old.id },
          data: { status: 'DELETED', deletedAt: new Date() },
        });
        for (const key of [old.storageKey, old.thumbKey]) {
          if (key) await this.storage?.delete(key).catch(() => undefined);
        }
      }
    }
    return this.get(userId, conversationId);
  }

  async list(userId: string, since?: Date): Promise<ConversationDto[]> {
    let memberships = await this.prisma.conversationMember.findMany({
      where: visibleTo(userId, since),
      select: {
        conversationId: true,
        clearedAtSeq: true,
        conversation: { select: { type: true, lastSeq: true } },
      },
      orderBy: { conversation: { lastMessageAt: { sort: 'desc', nulls: 'last' } } },
      take: LIST_LIMIT,
    });
    // A direct chat you deleted stays gone until somebody writes in it again.
    memberships = memberships.filter(
      (m) =>
        !(
          m.conversation.type === 'DIRECT' &&
          m.clearedAtSeq > 0n &&
          m.clearedAtSeq >= m.conversation.lastSeq
        ),
    );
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

  /** Which of these chats the organisation lock has closed for this person. */
  async lockedAmong(userId: string, conversationIds: string[]): Promise<Set<string>> {
    const shut = await shutOutOf(this.prisma, conversationIds);
    return new Set(conversationIds.filter((id) => shut.get(id)?.has(userId)));
  }

  /** Conversation ids to subscribe a freshly connected socket to. */
  async roomIdsFor(userId: string): Promise<string[]> {
    const rows = await this.prisma.conversationMember.findMany({
      where: visibleTo(userId),
      select: { conversationId: true },
      take: 1000,
    });
    const ids = rows.map((r) => r.conversationId);
    const locked = await this.lockedAmong(userId, ids);
    return ids.filter((id) => !locked.has(id));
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
    if (!other || !(await canReach(this.prisma, userId, otherUserId))) {
      throw new AppError('NOT_FOUND', 'User not found');
    }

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
      where: {
        id: { in: memberIds },
        status: 'ACTIVE',
        username: { not: null },
        blocking: { none: { blockedId: userId } },
      },
    });
    if (found !== memberIds.length || !(await allTogether(this.prisma, [userId, ...memberIds])))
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
