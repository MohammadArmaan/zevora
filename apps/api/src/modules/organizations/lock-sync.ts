import type { PrismaClient } from '@zevora/db';
import type { Logger } from '../../infra/logger.js';
import type { CallsService } from '../calls/calls.service.js';
import type { GroupCallsService } from '../calls/group-calls.service.js';
import type { ConversationsService } from '../chat/conversations.service.js';
import type { RealtimeHub } from '../realtime/hub.js';
import { shutOutOf, unreachable } from './walls.js';

/**
 * Brings what is already open into line when somebody joins or leaves an organisation: live
 * subscriptions, calls, unread counts, presence and the chat list.
 */
export class LockSync {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly hub: RealtimeHub,
    private readonly conversations: ConversationsService,
    private readonly calls: CallsService,
    private readonly groupCalls: GroupCallsService,
    private readonly logger: Logger,
  ) {}

  /** Never throws: the membership has changed, and every request checks the lock for itself. */
  async apply(userId: string): Promise<void> {
    try {
      await this.hub.closeWorkspaces(userId);
      const chats = await this.prisma.conversation.findMany({
        where: { members: { some: { userId, leftAt: null } } },
        select: {
          id: true,
          type: true,
          lastSeq: true,
          members: { where: { leftAt: null }, select: { userId: true } },
        },
      });
      const shutChats = await shutOutOf(
        this.prisma,
        chats.map((c) => c.id),
      );
      const contacts = new Set<string>();
      for (const chat of chats) {
        const members = chat.members.map((m) => m.userId);
        for (const id of members) if (id !== userId) contacts.add(id);
        const closed = [...(shutChats.get(chat.id)?.keys() ?? [])];
        this.hub.leaveConversation(closed, chat.id);
        this.hub.joinConversation(
          members.filter((id) => !closed.includes(id)),
          chat.id,
        );
        if (closed.length > 0) {
          await this.prisma.conversationMember.updateMany({
            where: { conversationId: chat.id, userId: { in: closed } },
            data: { unreadCount: 0 },
          });
          for (const id of closed) {
            await this.groupCalls.evict(id, chat.id);
            await this.calls.endIn(id, chat.id);
          }
        }
        // An empty direct chat is still invisible to the other person.
        if (chat.type !== 'DIRECT' || chat.lastSeq > 0n) {
          await this.conversations.announce(chat.id, members);
        }
      }
      for (const id of await unreachable(this.prisma, userId, [...contacts])) {
        this.hub.unwatchPresence(userId, id);
        this.hub.unwatchPresence(id, userId);
      }
    } catch (error) {
      this.logger.error({ err: error, userId }, 'could not apply the organisation lock');
    }
  }
}
