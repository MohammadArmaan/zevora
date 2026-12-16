import { randomUUID } from 'node:crypto';
import { Prisma, type MediaKind, type PrismaClient } from '@zevora/db';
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
  type RespondInput,
  RSVP_VALUES,
  type SendMessageInput,
  type StoryReference,
} from '@zevora/contracts';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { AppError } from '../../lib/app-error.js';
import type { RealtimeHub } from '../realtime/hub.js';
import type { ChatSettings, ConversationsService } from './conversations.service.js';
import { firstUrl, type LinkPreviewService } from './link-preview.js';
import { messageInclude, toMessageDto, type MessageRow } from './mappers.js';
import { requireNotBlocked } from '../safety/blocks.js';
import { canReach, shutFor, shutOut } from '../organizations/walls.js';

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
  body: string | null;
  clientMessageId: string;
  replyToMessageId?: string | undefined;
  metadata?: Prisma.InputJsonObject;
  forwarded?: boolean;
  /** Freshly uploaded files: must belong to the sender and this conversation, and be unused. */
  attachmentIds?: string[] | undefined;
  /** Files of a message being forwarded: shared by reference, already vetted. */
  forwardAssetIds?: string[];
  linkPreviewId?: string | null;
}

export class MessagesService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly conversations: ConversationsService,
    private readonly hub: RealtimeHub,
    private readonly storage: ObjectStorage | undefined,
    private readonly links: LinkPreviewService,
    private readonly logger: Logger,
    private readonly observer?: {
      onMessage(conversationId: string, senderId: string, memberIds: string[]): Promise<void>;
      onRead(userId: string, conversationId: string): Promise<void>;
    },
  ) {}

  /** Set at composition time: the AI assistant listens for "@zevora". */
  assistant?: (message: MessageDto) => Promise<void>;
  /** Set at composition time: sends push notifications. */
  notify?: (message: MessageDto, senderId: string) => Promise<void>;

  /**
   * The one implementation of "send a message" (REST and sockets both call it).
   * The sender comes from the verified session, never from the payload.
   */
  async send(
    userId: string,
    input: SendMessageInput,
    /** Set by other services, never from a request: what the message is answering. */
    story?: StoryReference,
  ): Promise<SendResult> {
    await this.conversations.requireMember(userId, input.conversationId);

    const existing = await this.findDuplicate(userId, input);
    if (existing) return { message: existing, duplicate: true };

    const mentions = await this.validMentions(input.conversationId, input.mentions);
    try {
      const metadata: Prisma.InputJsonObject = {
        ...(story ? { story } : {}),
        ...(mentions.length ? { mentions } : {}),
        ...(input.location ? { location: input.location } : {}),
        ...(input.poll
          ? {
              poll: {
                question: input.poll.question,
                multiple: input.poll.multiple,
                options: input.poll.options.map((text, i) => ({ id: `o${i}`, text })),
              },
            }
          : {}),
        ...(input.calendarEvent ? { calendarEvent: input.calendarEvent } : {}),
        ...(input.contactUserId
          ? { contact: await this.contactCard(userId, input.contactUserId) }
          : {}),
      };
      const sticker =
        input.type === 'STICKER' ? await this.ownSticker(userId, input.stickerId) : null;
      const stored = await this.store(userId, {
        ...(sticker ? { forwardAssetIds: [sticker.assetId] } : {}),
        conversationId: input.conversationId,
        type: input.type,
        body: input.body || null,
        clientMessageId: input.clientMessageId,
        replyToMessageId: input.replyToMessageId,
        attachmentIds: input.attachmentIds,
        ...(Object.keys(metadata).length ? { metadata } : {}),
      });
      const dto = await toMessageDto(stored.message, this.storage);
      await this.publish(stored.conversationType, dto, userId);
      if (input.type === 'TEXT') this.scheduleLinkPreview(dto.id, dto.body);
      // Pictures and documents can be asked about too ("how many calories is this?").
      if (
        (input.type === 'TEXT' || input.type === 'IMAGE' || input.type === 'DOCUMENT') &&
        !story?.reaction
      ) {
        void this.assistant?.(dto);
      }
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

  private async ownSticker(userId: string, id: string | undefined) {
    const sticker = await this.prisma.sticker.findFirst({ where: { id, ownerId: userId } });
    if (!sticker) throw new AppError('VALIDATION_FAILED', 'That sticker was not found');
    return sticker;
  }

  /** The public bits of a person, the same ones search already exposes. */
  private async contactCard(viewerId: string, userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, status: 'ACTIVE', username: { not: null } },
      select: { id: true, username: true, profile: { select: { displayName: true } } },
    });
    if (!user || !(await canReach(this.prisma, viewerId, userId))) {
      throw new AppError('VALIDATION_FAILED', 'That person was not found');
    }
    return {
      userId: user.id,
      username: user.username,
      displayName: user.profile?.displayName ?? user.username ?? 'Zevora user',
    };
  }

  /** Poll votes and event RSVPs. Replaces what this person answered before. */
  async respond(userId: string, input: RespondInput): Promise<MessageDto> {
    const row = await this.visibleMessage(userId, input.messageId);
    await requireNotBlocked(this.prisma, userId, row.conversationId);
    if (row.deletedForEveryone) throw new AppError('VALIDATION_FAILED', 'This message was deleted');
    const values = [...new Set(input.values)];
    const meta = (row.metadata ?? {}) as Record<string, unknown>;

    if (row.type === 'POLL') {
      const poll = meta.poll as { options: Array<{ id: string }>; multiple: boolean } | undefined;
      const valid = new Set(poll?.options.map((o) => o.id));
      if (!values.every((v) => valid.has(v)) || (!poll?.multiple && values.length > 1)) {
        throw new AppError('VALIDATION_FAILED', 'That is not a valid choice');
      }
    } else if (row.type === 'EVENT') {
      const allowed: readonly string[] = RSVP_VALUES;
      if (values.length > 1 || !values.every((v) => allowed.includes(v))) {
        throw new AppError('VALIDATION_FAILED', 'That is not a valid response');
      }
    } else {
      throw new AppError('VALIDATION_FAILED', 'This message cannot be answered');
    }

    await this.prisma.$transaction([
      this.prisma.messageResponse.deleteMany({ where: { messageId: row.id, userId } }),
      this.prisma.messageResponse.createMany({
        data: values.map((value) => ({ messageId: row.id, userId, value })),
      }),
    ]);
    const dto = await this.reload(row.id);
    this.broadcastUpdate(dto);
    return dto;
  }

  /** A line written by Zevora itself in a chat only it writes in (see organisation invitations). */
  async postNotice(conversationId: string, metadata: Prisma.InputJsonObject): Promise<void> {
    const stored = await this.prisma.$transaction(async (tx) => {
      const conversation = await tx.conversation.update({
        where: { id: conversationId },
        data: { lastSeq: { increment: 1 }, lastMessageAt: new Date() },
        select: { lastSeq: true, type: true },
      });
      const message = await tx.message.create({
        data: {
          conversationId,
          seq: conversation.lastSeq,
          senderId: null,
          type: 'SYSTEM',
          clientMessageId: randomUUID(),
          metadata,
        },
        include: messageInclude,
      });
      await tx.conversationMember.updateMany({
        where: { conversationId, leftAt: null },
        data: { unreadCount: { increment: 1 } },
      });
      return { message, type: conversation.type };
    });
    await this.publish(stored.type, await toMessageDto(stored.message, this.storage), '');
  }

  /** Adds a finished call to the chat history (a system line like "Missed video call"). */
  async recordCall(
    callerId: string,
    conversationId: string,
    call: {
      callKind: 'VOICE' | 'VIDEO';
      outcome: string;
      durationMs: number;
      group?: boolean;
      participants?: number;
    },
  ): Promise<void> {
    const stored = await this.store(callerId, {
      conversationId,
      type: 'SYSTEM',
      body: null,
      clientMessageId: randomUUID(),
      metadata: { event: 'CALL', actorId: callerId, ...call },
    });
    await this.publish(
      stored.conversationType,
      await toMessageDto(stored.message, this.storage),
      callerId,
    );
  }

  /** A reply from Zevora AI. It has no sender account; `requestedBy` may delete it. */
  async postAssistant(
    conversationId: string,
    input: {
      body: string;
      /** The message being answered, if any (call notes answer none). */
      replyToMessageId?: string | undefined;
      requestedBy: string;
      /** Set when a user-made bot is answering rather than Zevora AI. */
      bot?: { id: string; name: string; emoji: string } | undefined;
      /** Extra data for a card in the bubble, such as a purchase. */
      metadata?: Record<string, unknown> | undefined;
    },
  ): Promise<void> {
    const stored = await this.prisma.$transaction(async (tx) => {
      const conversation = await tx.conversation.update({
        where: { id: conversationId },
        data: { lastSeq: { increment: 1 }, lastMessageAt: new Date() },
        select: { lastSeq: true, type: true },
      });
      const message = await tx.message.create({
        data: {
          conversationId,
          seq: conversation.lastSeq,
          senderId: null,
          type: 'TEXT',
          body: input.body,
          clientMessageId: randomUUID(),
          replyToMessageId: input.replyToMessageId ?? null,
          metadata: {
            ai: true,
            requestedBy: input.requestedBy,
            ...(input.bot ? { bot: input.bot } : {}),
            ...(input.metadata as Prisma.InputJsonObject | undefined),
          },
        },
        include: messageInclude,
      });
      await tx.conversationMember.updateMany({
        where: {
          conversationId,
          leftAt: null,
          userId: { notIn: [...(await shutOut(tx, conversationId)).keys()] },
        },
        data: { unreadCount: { increment: 1 } },
      });
      return { message, type: conversation.type };
    });
    // The person who asked is the "sender" for notification purposes: no email to them.
    await this.publish(
      stored.type,
      await toMessageDto(stored.message, this.storage),
      input.requestedBy,
    );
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
        select: { lastSeq: true, type: true, settings: true },
      });
      if (input.type !== 'SYSTEM') await this.requireCanPost(tx, userId, input.conversationId);
      const assetIds = input.forwardAssetIds ?? input.attachmentIds ?? [];
      const disappearAfter = (conversation.settings as ChatSettings).disappearAfter ?? 0;
      if (input.attachmentIds) {
        const assets = await tx.mediaAsset.findMany({
          where: {
            id: { in: input.attachmentIds },
            ownerId: userId,
            conversationId: input.conversationId,
            status: 'READY',
            deletedAt: null,
            // Each upload can be used once; sharing happens by forwarding.
            attachments: { none: {} },
          },
          select: { kind: true },
        });
        if (assets.length !== input.attachmentIds.length) {
          throw new AppError(
            'VALIDATION_FAILED',
            'An attachment was not found or was already sent',
          );
        }
        const allowed = attachmentKindsFor(input.type);
        if (!assets.every((a) => allowed.includes(a.kind))) {
          throw new AppError('VALIDATION_FAILED', 'These files do not match the message type');
        }
      }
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
          linkPreviewId: input.linkPreviewId ?? null,
          // Disappearing chats: the timer in force right now is stamped on the message.
          ...(input.type !== 'SYSTEM' && disappearAfter > 0
            ? { expiresAt: new Date(Date.now() + disappearAfter * 1000) }
            : {}),
          ...(input.metadata ? { metadata: input.metadata } : {}),
          attachments: {
            create: assetIds.map((assetId, position) => ({ assetId, position })),
          },
        },
        include: messageInclude,
      });
      await tx.conversationMember.updateMany({
        where: {
          conversationId: input.conversationId,
          leftAt: null,
          userId: { not: userId, notIn: [...(await shutOut(tx, input.conversationId)).keys()] },
        },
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

  /** In an announcement group only admins may write. */
  private async requireCanPost(
    db: Pick<
      PrismaClient,
      'conversationMember' | 'userBlock' | 'organizationMember' | 'conversation'
    >,
    userId: string,
    conversationId: string,
  ): Promise<void> {
    await requireNotBlocked(db, userId, conversationId);
    const member = await db.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId } },
      select: { role: true, conversation: { select: { type: true, settings: true } } },
    });
    if ((member?.conversation.settings as ChatSettings | undefined)?.notices) {
      throw new AppError('FORBIDDEN', 'Only Zevora writes in this chat');
    }
    if (
      member &&
      member.role === 'MEMBER' &&
      member.conversation.type !== 'DIRECT' &&
      (member.conversation.settings as { onlyAdminsSend?: boolean }).onlyAdminsSend
    ) {
      throw new AppError('FORBIDDEN', 'Only admins can send messages in this group');
    }
  }

  /** A line like "Ada removed Bob" in the chat history. */
  async recordEvent(
    actorId: string,
    conversationId: string,
    metadata: Prisma.InputJsonObject,
  ): Promise<void> {
    const stored = await this.store(actorId, {
      conversationId,
      type: 'SYSTEM',
      body: null,
      clientMessageId: randomUUID(),
      metadata: { actorId, ...metadata },
    });
    await this.publish(
      stored.conversationType,
      await toMessageDto(stored.message, this.storage),
      actorId,
    );
  }

  /**
   * Written by Zevora AI on someone's behalf and labelled as such. Unlike a normal send it
   * leaves their own unread count alone: they have not seen what it is answering.
   */
  async postAutoReply(
    ownerId: string,
    conversationId: string,
    body: string,
    replyToMessageId: string,
  ): Promise<void> {
    const stored = await this.prisma.$transaction(async (tx) => {
      await this.requireCanPost(tx, ownerId, conversationId);
      const conversation = await tx.conversation.update({
        where: { id: conversationId },
        data: { lastSeq: { increment: 1 }, lastMessageAt: new Date() },
        select: { lastSeq: true, type: true },
      });
      const message = await tx.message.create({
        data: {
          conversationId,
          seq: conversation.lastSeq,
          senderId: ownerId,
          type: 'TEXT',
          body,
          clientMessageId: randomUUID(),
          replyToMessageId,
          metadata: { auto: true },
        },
        include: messageInclude,
      });
      await tx.conversationMember.updateMany({
        where: {
          conversationId,
          leftAt: null,
          userId: { not: ownerId, notIn: [...(await shutOut(tx, conversationId)).keys()] },
        },
        data: { unreadCount: { increment: 1 } },
      });
      return { message, type: conversation.type };
    });
    await this.publish(stored.type, await toMessageDto(stored.message, this.storage), ownerId);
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
    return toMessageDto(row, this.storage);
  }

  /** Fan-out after the commit. A failure here must never fail the (already stored) send. */
  private async publish(
    type: 'DIRECT' | 'GROUP' | 'CHANNEL',
    message: MessageDto,
    senderId: string,
  ): Promise<void> {
    try {
      const shut = await shutOut(this.prisma, message.conversationId);
      // Whoever the organisation lock closes out must not be listening when this goes out.
      this.hub.leaveConversation([...shut.keys()], message.conversationId);
      const members = (
        await this.prisma.conversationMember.findMany({
          where: { conversationId: message.conversationId, leftAt: null },
          select: { userId: true, unreadCount: true },
        })
      ).filter((m) => !shut.has(m.userId));
      // First message of a DM: only now does the recipient's chat list learn about it.
      if (type === 'DIRECT' && message.seq === 1) {
        const others = members.map((m) => m.userId).filter((id) => id !== senderId);
        this.hub.joinConversation(others, message.conversationId);
        await this.conversations.announce(message.conversationId, others);
      }
      this.hub.toConversation(message.conversationId, 'message:new', { message });
      if (message.type !== 'SYSTEM') {
        void this.notify?.(message, senderId).catch((error: unknown) =>
          this.logger.warn({ err: error }, 'push notification failed'),
        );
        void this.observer
          ?.onMessage(
            message.conversationId,
            senderId,
            members.map((m) => m.userId),
          )
          .catch((error: unknown) => this.logger.warn({ err: error }, 'message observer failed'));
      }
      for (const member of members) {
        if (member.userId === message.senderId) continue;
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

    const shut = await shutFor(this.prisma, userId, conversationId);
    const rows = await this.prisma.message.findMany({
      where: {
        conversationId,
        seq,
        // A chat closed by the organisation lock keeps only what came before it.
        ...(shut ? { createdAt: { lt: shut.since } } : {}),
        hiddenFor: { none: { userId } },
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      orderBy: { seq: forward ? 'asc' : 'desc' },
      take: query.limit + 1,
      include: messageInclude,
    });
    const hasMore = rows.length > query.limit;
    const page = rows.slice(0, query.limit);
    if (!forward) page.reverse();
    return { items: await Promise.all(page.map((r) => toMessageDto(r, this.storage))), hasMore };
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
    const shut = await shutFor(this.prisma, userId, row.conversationId);
    if (row.seq <= floor || hidden || (shut && row.createdAt >= shut.since)) {
      throw new AppError('NOT_FOUND', 'Message not found');
    }
    return row;
  }

  private async reload(messageId: string): Promise<MessageDto> {
    const row = await this.prisma.message.findUniqueOrThrow({
      where: { id: messageId },
      include: messageInclude,
    });
    return toMessageDto(row, this.storage);
  }

  private broadcastUpdate(message: MessageDto) {
    this.hub.toConversation(message.conversationId, 'message:updated', { message });
  }

  // ── Edit / delete / react / forward ────────────────────────────────────────

  async edit(userId: string, input: EditMessageInput): Promise<MessageDto> {
    const row = await this.visibleMessage(userId, input.messageId);
    await requireNotBlocked(this.prisma, userId, row.conversationId);
    if (row.senderId !== userId) throw new AppError('NOT_FOUND', 'Message not found');
    if (row.type !== 'TEXT' || row.deletedForEveryone) {
      throw new AppError('VALIDATION_FAILED', 'This message cannot be edited');
    }
    if (Date.now() - row.createdAt.getTime() > MESSAGE_EDIT_WINDOW_MS) {
      throw new AppError('VALIDATION_FAILED', 'Messages can only be edited for 15 minutes');
    }
    if (row.body === input.body) return toMessageDto(row, this.storage);
    await this.requireCanPost(this.prisma, userId, row.conversationId);
    await this.prisma.message.update({
      where: { id: row.id },
      data: {
        body: input.body,
        editedAt: new Date(),
        // The old link card no longer matches the text; a new one is fetched below if needed.
        linkPreviewId: null,
      },
    });
    const dto = await this.reload(row.id);
    this.broadcastUpdate(dto);
    this.scheduleLinkPreview(row.id, input.body);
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
    await requireNotBlocked(this.prisma, userId, row.conversationId);

    const metadata = row.metadata as { requestedBy?: string; ai?: boolean };
    const assistant = metadata.ai === true && row.senderId === null;
    if (assistant) {
      // An AI answer belongs to the chat: whoever asked, either side of a 1:1 chat, or a group
      // admin may take it down, at any time.
      const member = await this.conversations.requireMember(userId, row.conversationId);
      const conversation = await this.prisma.conversation.findUniqueOrThrow({
        where: { id: row.conversationId },
        select: { type: true },
      });
      const allowed =
        metadata.requestedBy === userId ||
        conversation.type === 'DIRECT' ||
        member.role !== 'MEMBER';
      if (!allowed) throw new AppError('NOT_FOUND', 'Message not found');
    } else if (row.senderId !== userId) {
      throw new AppError('NOT_FOUND', 'Message not found');
    }
    if (row.deletedForEveryone) return;
    if (!assistant && Date.now() - row.createdAt.getTime() > MESSAGE_DELETE_EVERYONE_WINDOW_MS) {
      throw new AppError('VALIDATION_FAILED', 'Too old to delete for everyone');
    }
    // The content is wiped for real, not just hidden: a tombstone keeps only the sequence slot.
    const assetIds = row.attachments.map((a) => a.assetId);
    await this.prisma.$transaction([
      this.prisma.messageReaction.deleteMany({ where: { messageId: row.id } }),
      this.prisma.messageAttachment.deleteMany({ where: { messageId: row.id } }),
      this.prisma.message.update({
        where: { id: row.id },
        data: {
          deletedForEveryone: true,
          deletedAt: new Date(),
          body: null,
          metadata: {},
          linkPreviewId: null,
        },
      }),
    ]);
    this.broadcastUpdate(await this.reload(row.id));
    await this.deleteOrphanedFiles(assetIds);
  }

  async react(userId: string, input: ReactInput): Promise<MessageDto> {
    const row = await this.visibleMessage(userId, input.messageId);
    await requireNotBlocked(this.prisma, userId, row.conversationId);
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
        body: source.body,
        clientMessageId: randomUUID(),
        forwarded: true,
        // Files are shared by reference and the location/link card travel with the message;
        // mentions and system data do not.
        forwardAssetIds: source.attachments.map((a) => a.assetId),
        linkPreviewId: source.linkPreviewId,
        metadata: stripForwardMetadata(source.metadata),
      });
      const dto = await toMessageDto(stored.message, this.storage);
      await this.publish(stored.conversationType, dto, userId);
      sent.push(dto);
    }
    return sent;
  }

  /** Removes stored files that no message references any more (after "delete for everyone"). */
  private async deleteOrphanedFiles(assetIds: string[]): Promise<void> {
    if (!this.storage || assetIds.length === 0) return;
    try {
      const orphans = await this.prisma.mediaAsset.findMany({
        // A sticker stays in its owner's library after the messages are gone.
        where: { id: { in: assetIds }, attachments: { none: {} }, stickers: { none: {} } },
        select: { id: true, storageKey: true, thumbKey: true },
      });
      for (const asset of orphans) {
        await this.storage.delete(asset.storageKey);
        if (asset.thumbKey) await this.storage.delete(asset.thumbKey);
      }
      await this.prisma.mediaAsset.updateMany({
        where: { id: { in: orphans.map((o) => o.id) } },
        data: { status: 'DELETED', deletedAt: new Date() },
      });
    } catch (error) {
      this.logger.warn({ err: error }, 'failed to clean up files of a deleted message');
    }
  }

  /**
   * Disappearing chats: wipes messages whose time is up, for everyone. Like "delete for
   * everyone" the content is destroyed for real (text, files, reactions); only an empty
   * sequence slot stays. Returns how many messages went.
   */
  async expireDue(limit = 200): Promise<number> {
    const due = await this.prisma.message.findMany({
      where: { expiresAt: { lte: new Date() }, deletedForEveryone: false },
      orderBy: { expiresAt: 'asc' },
      take: limit,
      select: { id: true, conversationId: true, attachments: { select: { assetId: true } } },
    });
    for (const row of due) {
      await this.prisma.$transaction([
        this.prisma.messageReaction.deleteMany({ where: { messageId: row.id } }),
        this.prisma.messageAttachment.deleteMany({ where: { messageId: row.id } }),
        this.prisma.message.update({
          where: { id: row.id },
          data: {
            deletedForEveryone: true,
            deletedAt: new Date(),
            body: null,
            metadata: {},
            linkPreviewId: null,
          },
        }),
      ]);
      this.hub.toConversation(row.conversationId, 'message:removed', {
        conversationId: row.conversationId,
        messageId: row.id,
      });
      await this.deleteOrphanedFiles(row.attachments.map((a) => a.assetId));
    }
    return due.length;
  }

  /**
   * Builds the link card for a message in the background: fetching someone else's website
   * must never slow down or fail a send. The card arrives as a `message:updated`.
   */
  private scheduleLinkPreview(messageId: string, body: string | null): void {
    const url = firstUrl(body);
    if (!url) return;
    void (async () => {
      try {
        const preview = await this.links.resolve(url);
        if (!preview) return;
        const current = await this.prisma.message.findUnique({
          where: { id: messageId },
          select: { body: true, linkPreviewId: true, deletedForEveryone: true },
        });
        // The message may have been edited or deleted while we were fetching.
        if (!current || current.deletedForEveryone || current.linkPreviewId === preview.id) return;
        if (firstUrl(current.body) !== url) return;
        await this.prisma.message.update({
          where: { id: messageId },
          data: { linkPreviewId: preview.id },
        });
        this.broadcastUpdate(await this.reload(messageId));
      } catch (error) {
        this.logger.warn({ err: error, messageId }, 'link preview failed');
      }
    })();
  }

  // ── Receipts ───────────────────────────────────────────────────────────────

  private async emitReceipt(
    conversationId: string,
    userId: string,
    deliveredSeq: bigint,
    readSeq: bigint,
    shareRead: boolean,
  ) {
    // Reading a closed chat is private: the people in it hear nothing.
    if (await shutFor(this.prisma, userId, conversationId)) return;
    this.hub.toConversation(conversationId, 'receipt:update', {
      conversationId,
      userId,
      deliveredSeq: Number(deliveredSeq),
      // With read receipts off, others only ever learn that messages were delivered.
      readSeq: shareRead ? Number(readSeq) : 0,
    });
  }

  private async sharesReadReceipts(userId: string): Promise<boolean> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: { readReceiptsEnabled: true },
    });
    return profile?.readReceiptsEnabled !== false;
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
    await this.emitReceipt(
      conversationId,
      userId,
      target,
      member.lastReadSeq,
      await this.sharesReadReceipts(userId),
    );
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
    const share = changed.length ? await this.sharesReadReceipts(userId) : true;
    for (const row of changed) {
      await this.emitReceipt(row.conversation_id, userId, row.last_seq, row.last_read_seq, share);
    }
  }

  /** Reads every chat with unread messages (also ones the client has not loaded). */
  async markAllRead(userId: string): Promise<number> {
    const members = await this.prisma.conversationMember.findMany({
      where: { userId, leftAt: null, unreadCount: { gt: 0 } },
      select: { conversationId: true, conversation: { select: { lastSeq: true } } },
    });
    for (const member of members) {
      await this.markRead(userId, member.conversationId, Number(member.conversation.lastSeq));
    }
    return members.length;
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
    if (unreadCount === 0 && readUpTo > member.lastReadSeq) {
      await this.observer
        ?.onRead(userId, conversationId)
        .catch((error: unknown) => this.logger.warn({ err: error }, 'read observer failed'));
    }
    if (readUpTo > member.lastReadSeq || deliveredUpTo > member.lastDeliveredSeq) {
      await this.emitReceipt(
        conversationId,
        userId,
        deliveredUpTo,
        readUpTo,
        await this.sharesReadReceipts(userId),
      );
    }
    return unreadCount;
  }
}

function stripForwardMetadata(metadata: unknown): Prisma.InputJsonObject {
  const {
    mentions: _mentions,
    event: _event,
    actorId: _actor,
    ai: _ai,
    requestedBy: _requestedBy,
    bot: _bot,
    auto: _auto,
    story: _story,
    ...rest
  } = (metadata ?? {}) as Record<string, unknown>;
  return rest as Prisma.InputJsonObject;
}

/** Which stored file kinds each message type may carry. */
function attachmentKindsFor(type: MessageType): MediaKind[] {
  switch (type) {
    case 'IMAGE':
    case 'VIDEO':
      return ['IMAGE', 'VIDEO'];
    case 'AUDIO':
    case 'VOICE_NOTE':
      return ['AUDIO'];
    case 'DOCUMENT':
      return ['DOCUMENT'];
    default:
      return [];
  }
}
