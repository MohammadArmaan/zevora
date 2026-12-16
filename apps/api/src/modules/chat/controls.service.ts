import type { ConversationDto } from '@zevora/contracts';
import type { PrismaClient } from '@zevora/db';
import { AppError } from '../../lib/app-error.js';
import { requireInside } from '../organizations/walls.js';
import type { RealtimeHub } from '../realtime/hub.js';
import type { ChatSettings, ConversationsService } from './conversations.service.js';
import type { MessagesService } from './messages.service.js';

/**
 * Looking after your own view of a chat (hide it, clear it) and the one setting that changes
 * what is kept for everybody: disappearing messages.
 */
export class ChatControlsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly conversations: ConversationsService,
    private readonly messages: MessagesService,
    private readonly hub: RealtimeHub,
  ) {}

  /** Hide a chat from the main list (or bring it back). Only changes your own view. */
  async setHidden(
    userId: string,
    conversationId: string,
    hidden: boolean,
  ): Promise<ConversationDto> {
    await this.conversations.requireMember(userId, conversationId);
    await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId, userId } },
      data: { archivedAt: hidden ? new Date() : null },
    });
    await this.conversations.announce(conversationId, [userId]);
    return this.conversations.get(userId, conversationId);
  }

  /**
   * Delete a chat for yourself: everything up to now disappears from your side only. A direct
   * chat also leaves your list until somebody writes in it again; a group stays (leave it to
   * go for good), but its history is cleared.
   */
  async deleteForMe(userId: string, conversationId: string): Promise<void> {
    await this.conversations.requireMember(userId, conversationId);
    const conversation = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { type: true, lastSeq: true },
    });
    await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId, userId } },
      data: {
        clearedAtSeq: conversation.lastSeq,
        unreadCount: 0,
        lastReadSeq: conversation.lastSeq,
        archivedAt: null,
      },
    });
    if (conversation.type === 'DIRECT') {
      this.hub.toUser(userId, 'conversation:removed', { conversationId });
    } else {
      await this.conversations.announce(conversationId, [userId]);
    }
  }

  /** Turn disappearing messages on or off. It only affects messages sent from now on. */
  async setDisappearing(
    userId: string,
    conversationId: string,
    seconds: number,
  ): Promise<ConversationDto> {
    const member = await this.conversations.requireMember(userId, conversationId);
    await requireInside(this.prisma, userId, conversationId);
    const conversation = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { type: true, settings: true },
    });
    const settings = conversation.settings as ChatSettings;
    if (settings.aiChat || settings.botChat || settings.notices) {
      throw new AppError(
        'VALIDATION_FAILED',
        'Private chats with Zevora AI and bots keep their messages',
      );
    }
    if (
      conversation.type !== 'DIRECT' &&
      member.role === 'MEMBER' &&
      settings.onlyAdminsEditInfo !== false
    ) {
      throw new AppError('FORBIDDEN', 'Only admins can change this');
    }
    if ((settings.disappearAfter ?? 0) === seconds)
      return this.conversations.get(userId, conversationId);
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: { settings: { ...settings, disappearAfter: seconds } },
    });
    await this.messages.recordEvent(userId, conversationId, { event: 'DISAPPEARING', seconds });
    const members = await this.prisma.conversationMember.findMany({
      where: { conversationId, leftAt: null },
      select: { userId: true },
    });
    await this.conversations.announce(
      conversationId,
      members.map((m) => m.userId),
    );
    return this.conversations.get(userId, conversationId);
  }
}
