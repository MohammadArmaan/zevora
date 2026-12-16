import {
  ORG_SEATS,
  type OrganizationDto,
  type OrganizationsOverview,
  type OrgRole,
} from '@zevora/contracts';
import { Prisma, type OrganizationRole, type PrismaClient } from '@zevora/db';
import type { Env } from '../../config/env.js';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';
import type { AuditAction, AuditService } from '../audit/audit.service.js';
import { ORGANIZATION_PLAN, type EntitlementsService } from '../billing/entitlements.service.js';
import type { ConversationsService } from '../chat/conversations.service.js';
import { teamKey, type GroupsService } from '../chat/groups.service.js';
import type { MessagesService } from '../chat/messages.service.js';
import type { EmailQueue } from '../mail/email-queue.js';
import { organizationInviteMessage } from '../mail/templates.js';
import type { LockSync } from './lock-sync.js';

const INVITE_MS = 14 * 86_400_000;
const PENDING_INVITES_MAX = 50;

const toRole = (role: OrganizationRole) => role.toLowerCase() as OrgRole;
const isManager = (role: OrganizationRole) => role !== 'MEMBER';

/** Teams: who belongs to one, and who may change that. */
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly entitlements: EntitlementsService,
    private readonly emails: EmailQueue,
    private readonly audit: AuditService,
    private readonly env: Env,
    private readonly chat: {
      conversations: ConversationsService;
      messages: MessagesService;
      groups: GroupsService;
    },
    private readonly lock: LockSync,
    private readonly logger: Logger,
  ) {}

  async overview(userId: string): Promise<OrganizationsOverview> {
    const me = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const [memberships, invitations] = await Promise.all([
      this.prisma.organizationMember.findMany({
        where: { userId },
        select: { organizationId: true },
        orderBy: { joinedAt: 'asc' },
      }),
      this.prisma.organizationInvite.findMany({
        where: { email: me.email, expiresAt: { gt: new Date() } },
        select: {
          id: true,
          organizationId: true,
          organization: { select: { name: true } },
          invitedBy: { select: { username: true, profile: { select: { displayName: true } } } },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const organizations = await Promise.all(
      memberships.map((m) => this.get(userId, m.organizationId)),
    );
    const owns = organizations.some((o) => o.role === 'owner');
    const joined = new Set(memberships.map((m) => m.organizationId));
    // One card per organisation, however many ways someone was invited to it.
    const pending = new Map(
      invitations.filter((i) => !joined.has(i.organizationId)).map((i) => [i.organizationId, i]),
    );
    return {
      organizations,
      invitations: [...pending.values()].map((i) => ({
        id: i.id,
        organizationId: i.organizationId,
        organizationName: i.organization.name,
        invitedBy: i.invitedBy.profile?.displayName ?? 'Someone',
        invitedByUsername: i.invitedBy.username,
      })),
      canCreate: !owns && (await this.pays(userId)),
    };
  }

  async create(userId: string, name: string, confirmation: string): Promise<OrganizationDto> {
    await this.requireConfirmation(userId, confirmation);
    if (!(await this.pays(userId))) {
      throw new AppError('PLAN_LIMIT_REACHED', 'An organisation needs the Enterprise plan');
    }
    let id: string;
    try {
      ({ id } = await this.prisma.organization.create({
        data: { name, ownerId: userId, members: { create: { userId, role: 'OWNER' } } },
        select: { id: true },
      }));
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppError('CONFLICT', 'You already have an organisation');
      }
      throw error;
    }
    await this.log('org.created', userId, id);
    await this.syncTeam(id);
    await this.lock.apply(userId);
    return this.get(userId, id);
  }

  async rename(userId: string, organizationId: string, name: string): Promise<OrganizationDto> {
    await this.requireManager(userId, organizationId);
    await this.prisma.organization.update({ where: { id: organizationId }, data: { name } });
    await this.syncTeam(organizationId);
    return this.get(userId, organizationId);
  }

  /**
   * Nobody joins until they accept, signed in with the invited address. The answer is the same
   * whether or not an address has an account, so this cannot be used to find out.
   */
  async invite(userId: string, organizationId: string, person: string): Promise<void> {
    await this.requireManager(userId, organizationId);
    await this.requireActive(organizationId);
    const { email, invitedAs, existingId } = await this.identify(userId, person);
    if (existingId && (await this.roleOf(existingId, organizationId))) {
      throw new AppError('CONFLICT', 'That person is already a member');
    }
    const now = new Date();
    const [members, pending] = await Promise.all([
      this.prisma.organizationMember.count({ where: { organizationId } }),
      this.prisma.organizationInvite.count({
        where: { organizationId, expiresAt: { gt: now }, invitedAs: { not: invitedAs } },
      }),
    ]);
    if (members >= ORG_SEATS) this.full();
    if (pending >= PENDING_INVITES_MAX) {
      throw new AppError('CONFLICT', 'Too many invitations are waiting. Cancel some first.');
    }
    const fresh = { email, invitedById: userId, expiresAt: new Date(now.getTime() + INVITE_MS) };
    const invite = await this.prisma.organizationInvite.upsert({
      where: { organizationId_invitedAs: { organizationId, invitedAs } },
      create: { organizationId, invitedAs, ...fresh },
      update: fresh,
    });
    const [organization, inviter] = await Promise.all([
      this.prisma.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { name: true },
      }),
      this.prisma.userProfile.findUnique({ where: { userId }, select: { displayName: true } }),
    ]);
    if (existingId) await this.notice(existingId, invite.id);
    await this.emails.enqueue(
      organizationInviteMessage(
        email,
        organization.name,
        inviter?.displayName ?? 'Someone',
        `${this.env.FRONTEND_URL}/app/settings/organization`,
      ),
    );
    await this.log('org.invited', userId, organizationId, { invitedAs });
  }

  async cancelInvite(userId: string, organizationId: string, inviteId: string): Promise<void> {
    await this.requireManager(userId, organizationId);
    await this.prisma.organizationInvite.deleteMany({ where: { id: inviteId, organizationId } });
  }

  /** Joining locks the account to the organisation, so it takes a typed confirmation. */
  async accept(userId: string, inviteId: string, confirmation: string): Promise<void> {
    const invite = await this.myInvite(userId, inviteId);
    await this.requireConfirmation(userId, confirmation);
    const { organizationId, email } = invite;
    await this.requireActive(organizationId);
    await this.prisma.$transaction(async (tx) => {
      // Two people accepting at once must not both take the last seat.
      await tx.$queryRaw`SELECT 1 FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE`;
      // Cancelled while we were waiting for the lock: nothing to accept any more.
      if (!(await tx.organizationInvite.findUnique({ where: { id: inviteId } }))) this.gone();
      const member = { organizationId_userId: { organizationId, userId } };
      if (!(await tx.organizationMember.findUnique({ where: member }))) {
        if ((await tx.organizationMember.count({ where: { organizationId } })) >= ORG_SEATS) {
          this.full();
        }
        await tx.organizationMember.create({ data: { organizationId, userId } });
      }
      await tx.organizationInvite.deleteMany({ where: { organizationId, email } });
    });
    await this.log('org.member_joined', userId, organizationId);
    await this.syncTeam(organizationId);
    await this.lock.apply(userId);
  }

  async decline(userId: string, inviteId: string): Promise<void> {
    const { organizationId, email } = await this.myInvite(userId, inviteId);
    await this.prisma.organizationInvite.deleteMany({ where: { organizationId, email } });
  }

  async setRole(
    userId: string,
    organizationId: string,
    targetId: string,
    role: 'admin' | 'member',
  ): Promise<void> {
    if ((await this.requireMember(userId, organizationId)) !== 'OWNER') {
      throw new AppError('FORBIDDEN', 'Only the owner can change roles');
    }
    const current = await this.roleOf(targetId, organizationId);
    if (!current) throw new AppError('NOT_FOUND', 'Member not found');
    if (current === 'OWNER') throw new AppError('CONFLICT', 'The owner stays the owner');
    await this.prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId, userId: targetId } },
      data: { role: role === 'admin' ? 'ADMIN' : 'MEMBER' },
    });
    await this.log('org.role_changed', userId, organizationId, { targetId, role });
    await this.syncTeam(organizationId);
  }

  /** Removing someone, or leaving (when `targetId` is yourself). Works on a lapsed plan too. */
  async removeMember(userId: string, organizationId: string, targetId: string): Promise<void> {
    const mine = await this.requireMember(userId, organizationId);
    const leaving = userId === targetId;
    const theirs = leaving ? mine : await this.roleOf(targetId, organizationId);
    if (!leaving && !isManager(mine)) {
      throw new AppError('FORBIDDEN', 'Only admins can remove people');
    }
    if (!theirs) throw new AppError('NOT_FOUND', 'Member not found');
    if (theirs === 'OWNER') {
      throw new AppError('CONFLICT', 'The owner cannot leave or be removed');
    }
    if (!leaving && theirs === 'ADMIN' && mine !== 'OWNER') {
      throw new AppError('FORBIDDEN', 'Only the owner can remove an admin');
    }
    const target = await this.prisma.user.findUniqueOrThrow({
      where: { id: targetId },
      select: { email: true },
    });
    const workGroups = await this.groupsOf(organizationId, targetId);
    await this.prisma.$transaction([
      this.prisma.organizationMember.deleteMany({ where: { organizationId, userId: targetId } }),
      // An invitation left over from before must not let them walk back in.
      this.prisma.organizationInvite.deleteMany({
        where: { organizationId, email: target.email },
      }),
    ]);
    await this.log(leaving ? 'org.member_left' : 'org.member_removed', userId, organizationId, {
      targetId,
    });
    // The organisation's own group chats stay with the organisation.
    for (const conversationId of workGroups) {
      await this.chat.groups.expel(userId, conversationId, targetId);
    }
    await this.lock.apply(targetId);
  }

  /** Ends the organisation, and with it the lock on everyone in it. */
  async remove(userId: string, organizationId: string, confirmation: string): Promise<void> {
    if ((await this.requireMember(userId, organizationId)) !== 'OWNER') {
      throw new AppError('FORBIDDEN', 'Only the owner can delete the organisation');
    }
    await this.requireConfirmation(userId, confirmation);
    const members = await this.prisma.organizationMember.findMany({
      where: { organizationId },
      select: { userId: true },
    });
    await this.prisma.organization.delete({ where: { id: organizationId } });
    await this.log('org.deleted', userId, organizationId);
    for (const member of members) await this.lock.apply(member.userId);
  }

  /** Invitations that were waiting before the account existed, or was verified. */
  async deliverInvites(userId: string): Promise<void> {
    const { email } = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const invites = await this.prisma.organizationInvite.findMany({
      where: { email, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    for (const { id } of invites) await this.notice(userId, id);
  }

  /**
   * The invitation as a chat only Zevora can write in, so nobody can send a look-alike.
   * Never throws: the email has the same invitation.
   */
  private async notice(userId: string, inviteId: string): Promise<void> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { emailVerifiedAt: true },
      });
      if (!user?.emailVerifiedAt) return;
      const invite = await this.prisma.organizationInvite.findUniqueOrThrow({
        where: { id: inviteId },
        select: {
          organizationId: true,
          organization: { select: { name: true } },
          invitedBy: { select: { username: true, profile: { select: { displayName: true } } } },
        },
      });
      const chat = await this.chat.conversations.openSolo(userId, {
        key: `org-invites:${userId}`,
        title: 'Zevora Team',
        settings: { notices: true },
      });
      await this.chat.messages.postNotice(chat.id, {
        event: 'ORG_INVITE',
        inviteId,
        organizationId: invite.organizationId,
        organizationName: invite.organization.name,
        invitedBy: invite.invitedBy.profile?.displayName ?? 'Someone',
        invitedByUsername: invite.invitedBy.username,
      });
    } catch (error) {
      this.logger.warn({ err: error, inviteId }, 'could not post the invitation chat');
    }
  }

  /**
   * The group everyone is in. Also run when the organisation is opened, which gives one to
   * organisations made before this and repairs a missed update. Never throws.
   */
  private async syncTeam(organizationId: string): Promise<void> {
    try {
      const { name, ownerId, members } = await this.prisma.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { name: true, ownerId: true, members: { select: { userId: true, role: true } } },
      });
      await this.chat.groups.syncTeam({
        organizationId,
        title: `${name} · General`,
        ownerId,
        members,
      });
    } catch (error) {
      this.logger.warn({ err: error, organizationId }, 'could not update the team group');
    }
  }

  /** The organisation's group chats this person is in, the one for everyone first. */
  private async teamGroups(organizationId: string, userId: string) {
    const ids = await this.groupsOf(organizationId, userId);
    const general = teamKey(organizationId);
    const groups = await this.prisma.conversation.findMany({
      // The general group counts even while its owner is the only one in it.
      where: {
        OR: [{ id: { in: ids } }, { directKey: general }],
        members: { some: { userId, leftAt: null } },
      },
      select: {
        id: true,
        title: true,
        directKey: true,
        _count: { select: { members: { where: { leftAt: null } } } },
      },
      orderBy: { createdAt: 'asc' },
    });
    return groups
      .map((g) => ({
        id: g.id,
        title: g.title ?? 'Group',
        memberCount: g._count.members,
        general: g.directKey === general,
      }))
      .sort((a, b) => Number(b.general) - Number(a.general));
  }

  /** Group chats in which everybody else belongs to this organisation. */
  private async groupsOf(organizationId: string, userId: string): Promise<string[]> {
    const inside = { some: { organizationId } };
    const groups = await this.prisma.conversation.findMany({
      where: {
        type: 'GROUP',
        deletedAt: null,
        members: { some: { userId, leftAt: null } },
        AND: {
          members: {
            every: {
              OR: [{ userId }, { leftAt: { not: null } }, { user: { organizations: inside } }],
            },
            some: { userId: { not: userId }, leftAt: null },
          },
        },
      },
      select: { id: true },
    });
    return groups.map((g) => g.id);
  }

  private async requireConfirmation(userId: string, typed: string): Promise<void> {
    const { username } = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { username: true },
    });
    if (!username) throw new AppError('VALIDATION_FAILED', 'Choose a username first');
    const match = /^CONFIRM\s+(\S+)$/.exec(typed.trim());
    if (match?.[1]?.toLowerCase() !== username.toLowerCase()) {
      throw new AppError('VALIDATION_FAILED', `Type CONFIRM ${username} to go ahead`);
    }
  }

  private async get(userId: string, organizationId: string): Promise<OrganizationDto> {
    const role = await this.requireMember(userId, organizationId);
    await this.syncTeam(organizationId);
    const organization = await this.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: {
        id: true,
        name: true,
        ownerId: true,
        members: {
          select: {
            userId: true,
            role: true,
            user: { select: { username: true, profile: { select: { displayName: true } } } },
          },
          orderBy: { joinedAt: 'asc' },
        },
        invites: {
          where: { expiresAt: { gt: new Date() } },
          select: { id: true, invitedAs: true, expiresAt: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    return {
      id: organization.id,
      name: organization.name,
      role: toRole(role),
      active: await this.pays(organization.ownerId),
      seats: ORG_SEATS,
      groups: await this.teamGroups(organizationId, userId),
      members: organization.members.map((m) => ({
        userId: m.userId,
        displayName: m.user.profile?.displayName ?? 'Someone',
        username: m.user.username,
        role: toRole(m.role),
      })),
      invites: isManager(role)
        ? organization.invites.map((i) => ({ ...i, expiresAt: i.expiresAt.toISOString() }))
        : [],
    };
  }

  private async identify(userId: string, person: string) {
    if (person.indexOf('@') > 0) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(person)) {
        throw new AppError('VALIDATION_FAILED', 'That is not an email address');
      }
      const user = await this.prisma.user.findUnique({
        where: { email: person },
        select: { id: true },
      });
      return { email: person, invitedAs: person, existingId: user?.id };
    }
    const username = person.replace(/^@/, '');
    const user = await this.prisma.user.findFirst({
      // Someone who blocked you cannot be reached this way.
      where: { username, status: 'ACTIVE', blocking: { none: { blockedId: userId } } },
      select: { id: true, email: true, username: true },
    });
    if (!user) throw new AppError('NOT_FOUND', 'Nobody has that username');
    return { email: user.email, invitedAs: `@${user.username}`, existingId: user.id };
  }

  private async myInvite(userId: string, inviteId: string) {
    const me = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, emailVerifiedAt: true },
    });
    const invite = me.emailVerifiedAt
      ? await this.prisma.organizationInvite.findFirst({
          where: { id: inviteId, email: me.email, expiresAt: { gt: new Date() } },
        })
      : null;
    return invite ?? this.gone();
  }

  private gone(): never {
    throw new AppError('NOT_FOUND', 'That invitation is no longer open');
  }

  private full(): never {
    throw new AppError('PLAN_LIMIT_REACHED', `An organisation holds up to ${ORG_SEATS} people`);
  }

  private async pays(ownerId: string): Promise<boolean> {
    return (await this.entitlements.of(ownerId)).plan.key === ORGANIZATION_PLAN;
  }

  private async requireActive(organizationId: string): Promise<void> {
    const { ownerId } = await this.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { ownerId: true },
    });
    if (!(await this.pays(ownerId))) {
      throw new AppError('PLAN_LIMIT_REACHED', "This organisation's Enterprise plan has ended");
    }
  }

  private async roleOf(userId: string, organizationId: string) {
    const member = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { role: true },
    });
    return member?.role;
  }

  /** Outsiders get "not found", so an organisation's existence is not revealed to them. */
  private async requireMember(userId: string, organizationId: string): Promise<OrganizationRole> {
    const role = await this.roleOf(userId, organizationId);
    if (!role) throw new AppError('NOT_FOUND', 'Organisation not found');
    return role;
  }

  private async requireManager(userId: string, organizationId: string): Promise<void> {
    if (!isManager(await this.requireMember(userId, organizationId))) {
      throw new AppError('FORBIDDEN', 'Only admins can do that');
    }
  }

  private log(
    action: AuditAction,
    actorId: string,
    organizationId: string,
    metadata: Prisma.InputJsonObject = {},
  ) {
    return this.audit.record({
      action,
      actorId,
      targetType: 'organization',
      targetId: organizationId,
      metadata,
    });
  }
}
