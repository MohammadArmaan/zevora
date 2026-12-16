import {
  GROUP_MEMBER_MAX,
  type ChatBotSettings,
  type ConversationDto,
  type UpdateGroupInput,
} from '@zevora/contracts';
import type { ConversationMember, PrismaClient } from '@zevora/db';
import { AppError } from '../../lib/app-error.js';
import { allTogether, requireInside, shutOut } from '../organizations/walls.js';
import type { RealtimeHub } from '../realtime/hub.js';
import type { ChatSettings, ConversationsService } from './conversations.service.js';
import type { MessagesService } from './messages.service.js';

const isAdmin = (member: Pick<ConversationMember, 'role'>) => member.role !== 'MEMBER';

const TEAM_PREFIX = 'org-general:';
/** The unique key of an organisation's group for everyone. */
export const teamKey = (organizationId: string) => `${TEAM_PREFIX}${organizationId}`;

/** Running a group: its details, who is in it, who is in charge, and per-chat bot behaviour. */
export class GroupsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly conversations: ConversationsService,
    private readonly messages: MessagesService,
    private readonly hub: RealtimeHub,
    /** Ends a removed person's place in an ongoing group call. */
    private readonly onRemoved: (userId: string, conversationId: string) => Promise<void>,
  ) {}

  private async group(userId: string, conversationId: string) {
    const member = await this.conversations.requireMember(userId, conversationId);
    const conversation = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: {
        type: true,
        title: true,
        description: true,
        settings: true,
        lastSeq: true,
        directKey: true,
      },
    });
    if (conversation.type !== 'GROUP') {
      throw new AppError('VALIDATION_FAILED', 'This only applies to groups');
    }
    return { member, conversation, settings: conversation.settings as ChatSettings };
  }

  /**
   * Makes the organisation's group exist and hold exactly these roles. Adds whoever is missing;
   * taking people out is `expel`'s job. Safe to call again and again.
   */
  async syncTeam(team: {
    organizationId: string;
    title: string;
    ownerId: string;
    members: Array<{ userId: string; role: ConversationMember['role'] }>;
  }): Promise<string> {
    const directKey = teamKey(team.organizationId);
    const select = {
      id: true,
      title: true,
      lastSeq: true,
      members: { select: { userId: true, role: true, leftAt: true } },
    } as const;
    let chat = await this.prisma.conversation.findUnique({ where: { directKey }, select });
    const created = !chat;
    if (!chat) {
      try {
        chat = await this.prisma.conversation.create({
          data: {
            type: 'GROUP',
            directKey,
            title: team.title,
            createdById: team.ownerId,
            members: { create: team.members },
          },
          select,
        });
      } catch {
        // Made twice at once: use the one that won.
        chat = await this.prisma.conversation.findUniqueOrThrow({ where: { directKey }, select });
      }
    }
    const { id } = chat;
    const current = new Map(chat.members.map((m) => [m.userId, m]));
    const missing = team.members.filter((m) => {
      const row = current.get(m.userId);
      return !row || row.leftAt;
    });
    for (const { userId, role } of missing) {
      // Like any new member, they see what is said from now on.
      const fresh = {
        role,
        leftAt: null,
        joinedAt: new Date(),
        joinedAtSeq: chat.lastSeq,
        lastReadSeq: chat.lastSeq,
        lastDeliveredSeq: chat.lastSeq,
        unreadCount: 0,
      };
      await this.prisma.conversationMember.upsert({
        where: { conversationId_userId: { conversationId: id, userId } },
        create: { conversationId: id, userId, ...fresh },
        update: fresh,
      });
    }
    let changed = created || missing.length > 0;
    for (const { userId, role } of team.members) {
      const row = current.get(userId);
      if (!row || row.leftAt || row.role === role) continue;
      await this.prisma.conversationMember.update({
        where: { conversationId_userId: { conversationId: id, userId } },
        data: { role },
      });
      changed = true;
    }
    if (chat.title !== team.title) {
      await this.prisma.conversation.update({ where: { id }, data: { title: team.title } });
      changed = true;
    }
    if (!changed) return id;
    const everyone = team.members.map((m) => m.userId);
    this.hub.joinConversation(everyone, id);
    if (created) {
      await this.messages.postNotice(id, { event: 'GROUP_CREATED', actorId: team.ownerId });
    } else if (missing.length > 0) {
      const profiles = await this.prisma.userProfile.findMany({
        where: { userId: { in: missing.map((m) => m.userId) } },
        select: { displayName: true },
      });
      await this.messages.postNotice(id, {
        event: 'MEMBERS_ADDED',
        actorId: team.ownerId,
        targetIds: missing.map((m) => m.userId),
        names: profiles.map((p) => p.displayName),
      });
    }
    await this.conversations.announce(id, everyone);
    return id;
  }

  private forbid(message: string): never {
    throw new AppError('FORBIDDEN', message);
  }

  async update(
    userId: string,
    conversationId: string,
    input: UpdateGroupInput,
  ): Promise<ConversationDto> {
    const { member, conversation, settings } = await this.group(userId, conversationId);
    await requireInside(this.prisma, userId, conversationId);
    const { title, description, ...permissions } = input;
    if (Object.keys(permissions).length > 0 && !isAdmin(member)) {
      this.forbid('Only admins can change group permissions');
    }
    if (
      (title !== undefined || description !== undefined) &&
      !isAdmin(member) &&
      settings.onlyAdminsEditInfo !== false
    ) {
      this.forbid('Only admins can edit this group');
    }
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        ...(title !== undefined ? { title } : {}),
        ...(description !== undefined ? { description: description || null } : {}),
        settings: { ...settings, ...permissions },
      },
    });
    if (title !== undefined && title !== conversation.title) {
      await this.messages.recordEvent(userId, conversationId, { event: 'GROUP_RENAMED', title });
    }
    if (
      permissions.onlyAdminsSend !== undefined &&
      permissions.onlyAdminsSend !== !!settings.onlyAdminsSend
    ) {
      await this.messages.recordEvent(userId, conversationId, {
        event: 'SEND_RESTRICTED',
        onlyAdmins: permissions.onlyAdminsSend,
      });
    }
    await this.refresh(conversationId);
    return this.conversations.get(userId, conversationId);
  }

  async addMembers(userId: string, conversationId: string, ids: string[]): Promise<void> {
    const { member, conversation, settings } = await this.group(userId, conversationId);
    if (!isAdmin(member) && settings.onlyAdminsAdd !== false) {
      this.forbid('Only admins can add people here');
    }
    await requireInside(this.prisma, userId, conversationId);
    const current = await this.prisma.conversationMember.findMany({
      where: { conversationId, leftAt: null },
      select: { userId: true },
    });
    const present = new Set(current.map((m) => m.userId));
    const users = await this.prisma.user.findMany({
      where: {
        id: { in: ids.filter((id) => !present.has(id)) },
        status: 'ACTIVE',
        username: { not: null },
        // Someone who blocked you can't be pulled into your group.
        blocking: { none: { blockedId: userId } },
      },
      select: { id: true, profile: { select: { displayName: true } } },
    });
    // Everyone who can still take part must be able to deal with everyone being added.
    const shut = await shutOut(this.prisma, conversationId);
    const inside = [...present].filter((id) => !shut.has(id));
    const together = await allTogether(this.prisma, [...inside, ...users.map((u) => u.id)]);
    if (users.length === 0 || !together) {
      throw new AppError('VALIDATION_FAILED', 'Nobody new to add');
    }
    if (present.size + users.length > GROUP_MEMBER_MAX) {
      throw new AppError('VALIDATION_FAILED', `Groups hold up to ${GROUP_MEMBER_MAX} people`);
    }
    // New members see only what is said from now on.
    const fresh = {
      role: 'MEMBER' as const,
      leftAt: null,
      joinedAt: new Date(),
      joinedAtSeq: conversation.lastSeq,
      lastReadSeq: conversation.lastSeq,
      lastDeliveredSeq: conversation.lastSeq,
      unreadCount: 0,
    };
    await this.prisma.$transaction(
      users.map((u) =>
        this.prisma.conversationMember.upsert({
          where: { conversationId_userId: { conversationId, userId: u.id } },
          create: { conversationId, userId: u.id, ...fresh },
          update: fresh,
        }),
      ),
    );
    const added = users.map((u) => u.id);
    this.hub.joinConversation(added, conversationId);
    await this.messages.recordEvent(userId, conversationId, {
      event: 'MEMBERS_ADDED',
      targetIds: added,
      names: users.map((u) => u.profile?.displayName ?? 'Someone'),
    });
    await this.refresh(conversationId);
  }

  /** Removing someone else, or leaving (when `targetId` is yourself). */
  async removeMember(userId: string, conversationId: string, targetId: string): Promise<void> {
    const { member, conversation } = await this.group(userId, conversationId);
    if (conversation.directKey?.startsWith(TEAM_PREFIX)) {
      // Only while the organisation still exists: a deleted one leaves an ordinary group.
      const organization = await this.prisma.organization.findUnique({
        where: { id: conversation.directKey.slice(TEAM_PREFIX.length) },
        select: { id: true },
      });
      if (organization) this.forbid('Everyone in the organisation is in this group');
    }
    const leaving = userId === targetId;
    const target = leaving
      ? member
      : await this.conversations.requireMember(targetId, conversationId);
    if (!leaving) {
      await requireInside(this.prisma, userId, conversationId);
      if (!isAdmin(member)) this.forbid('Only admins can remove people');
      if (target.role === 'OWNER') this.forbid('The group owner cannot be removed');
    }
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId: targetId },
      select: { displayName: true },
    });
    await this.messages.recordEvent(userId, conversationId, {
      event: leaving ? 'MEMBER_LEFT' : 'MEMBER_REMOVED',
      targetId,
      targetName: profile?.displayName ?? 'Someone',
    });
    await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId, userId: targetId } },
      data: { leftAt: new Date(), role: 'MEMBER', unreadCount: 0 },
    });
    // Their bots go with them, so they can't keep steering what gets said here.
    await this.prisma.conversationBot.deleteMany({
      where: { conversationId, bot: { ownerId: targetId } },
    });
    this.hub.leaveConversation([targetId], conversationId);
    this.hub.toUser(targetId, 'conversation:removed', { conversationId });
    await this.onRemoved(targetId, conversationId);
    if (target.role === 'OWNER') await this.passOwnership(conversationId);
    await this.refresh(conversationId);
  }

  /** Takes someone who has left an organisation out of one of its groups. */
  async expel(actorId: string, conversationId: string, targetId: string): Promise<void> {
    const target = await this.conversations.requireMember(targetId, conversationId);
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId: targetId },
      select: { displayName: true },
    });
    await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId, userId: targetId } },
      data: { leftAt: new Date(), role: 'MEMBER', unreadCount: 0 },
    });
    await this.prisma.conversationBot.deleteMany({
      where: { conversationId, bot: { ownerId: targetId } },
    });
    this.hub.leaveConversation([targetId], conversationId);
    this.hub.toUser(targetId, 'conversation:removed', { conversationId });
    await this.onRemoved(targetId, conversationId);
    if (target.role === 'OWNER') await this.passOwnership(conversationId);
    await this.messages.postNotice(conversationId, {
      event: targetId === actorId ? 'MEMBER_LEFT' : 'MEMBER_REMOVED',
      actorId,
      targetId,
      targetName: profile?.displayName ?? 'Someone',
    });
    await this.refresh(conversationId);
  }

  async setRole(
    userId: string,
    conversationId: string,
    targetId: string,
    role: 'ADMIN' | 'MEMBER',
  ): Promise<void> {
    const { member } = await this.group(userId, conversationId);
    if (!isAdmin(member)) this.forbid('Only admins can change who is an admin');
    await requireInside(this.prisma, userId, conversationId);
    const target = await this.conversations.requireMember(targetId, conversationId);
    if (target.role === 'OWNER') this.forbid('The group owner is always an admin');
    if (target.role === role) return;
    await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId, userId: targetId } },
      data: { role },
    });
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId: targetId },
      select: { displayName: true },
    });
    await this.messages.recordEvent(userId, conversationId, {
      event: role === 'ADMIN' ? 'ADMIN_ADDED' : 'ADMIN_REMOVED',
      targetId,
      targetName: profile?.displayName ?? 'Someone',
    });
    await this.refresh(conversationId);
  }

  /** Extra instructions for a bot (or "zevora") in this chat only. */
  async setBotSettings(
    userId: string,
    conversationId: string,
    botId: string,
    input: ChatBotSettings,
  ): Promise<void> {
    const member = await this.conversations.requireMember(userId, conversationId);
    const conversation = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { type: true, settings: true, bots: { select: { botId: true } } },
    });
    if (conversation.type !== 'DIRECT' && !isAdmin(member)) {
      this.forbid('Only admins can set up bots here');
    }
    await requireInside(this.prisma, userId, conversationId);
    if (botId !== 'zevora' && !conversation.bots.some((b) => b.botId === botId)) {
      throw new AppError('NOT_FOUND', 'That bot is not in this chat');
    }
    const settings = conversation.settings as ChatSettings;
    await this.prisma.conversation.update({
      where: { id: conversationId },
      data: {
        settings: {
          ...settings,
          botSettings: { ...settings.botSettings, [botId]: input },
        },
      },
    });
    await this.refresh(conversationId);
  }

  /** The longest-standing admin, or failing that member, takes over. */
  private async passOwnership(conversationId: string): Promise<void> {
    const rest = await this.prisma.conversationMember.findMany({
      where: { conversationId, leftAt: null },
      orderBy: { joinedAt: 'asc' },
    });
    const heir = rest.find((m) => m.role === 'ADMIN') ?? rest[0];
    if (!heir) return;
    await this.prisma.conversationMember.update({
      where: { conversationId_userId: { conversationId, userId: heir.userId } },
      data: { role: 'OWNER' },
    });
  }

  private async refresh(conversationId: string): Promise<void> {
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
