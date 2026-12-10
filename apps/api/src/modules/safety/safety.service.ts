import { REPORT_EVIDENCE_MESSAGES, type ReportReason } from '@zevora/contracts';
import type { PrismaClient } from '@zevora/db';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { AppError } from '../../lib/app-error.js';
import type { ConversationsService } from '../chat/conversations.service.js';
import { toUserSummary, userSummaryInclude } from '../chat/mappers.js';

/** Nicknames, blocking and reporting: one person's private controls over another. */
export class SafetyService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: ObjectStorage | undefined,
    private readonly conversations: ConversationsService,
    private readonly logger: Logger,
  ) {}

  async setAlias(userId: string, contactId: string, name: string | null): Promise<void> {
    await this.other(userId, contactId);
    const key = { ownerId: userId, contactId };
    if (name) {
      await this.prisma.contactAlias.upsert({
        where: { ownerId_contactId: key },
        create: { ...key, name },
        update: { name },
      });
    } else {
      await this.prisma.contactAlias.deleteMany({ where: key });
    }
    await this.refresh(userId, contactId);
  }

  async block(userId: string, contactId: string): Promise<void> {
    await this.other(userId, contactId);
    await this.prisma.userBlock.createMany({
      data: [{ blockerId: userId, blockedId: contactId }],
      skipDuplicates: true,
    });
    await this.refresh(userId, contactId);
  }

  async unblock(userId: string, contactId: string): Promise<void> {
    await this.prisma.userBlock.deleteMany({ where: { blockerId: userId, blockedId: contactId } });
    await this.refresh(userId, contactId);
  }

  async blocked(userId: string) {
    const rows = await this.prisma.userBlock.findMany({
      where: { blockerId: userId },
      orderBy: { createdAt: 'desc' },
      select: { blocked: { include: userSummaryInclude } },
    });
    return Promise.all(
      rows.map(async ({ blocked }) => {
        const { id, displayName, username, avatarUrl } = await toUserSummary(blocked, this.storage);
        return { id, displayName, username, avatarUrl };
      }),
    );
  }

  /** Stored for review; the reported person is never told. */
  async report(
    userId: string,
    contactId: string,
    input: {
      reason: ReportReason;
      details: string;
      conversationId?: string | undefined;
      block: boolean;
    },
  ): Promise<void> {
    await this.other(userId, contactId);
    const evidence = input.conversationId
      ? await this.evidence(userId, contactId, input.conversationId)
      : [];
    const report = await this.prisma.userReport.create({
      data: {
        reporterId: userId,
        reportedId: contactId,
        conversationId: input.conversationId ?? null,
        reason: input.reason,
        details: input.details,
        evidence,
      },
      select: { id: true },
    });
    this.logger.warn({ reportId: report.id, reason: input.reason }, 'user reported');
    if (input.block) await this.block(userId, contactId);
  }

  /** Their latest messages in a chat you are both in, from the part you can see. */
  private async evidence(userId: string, contactId: string, conversationId: string) {
    const mine = await this.conversations.requireMember(userId, conversationId);
    const rows = await this.prisma.message.findMany({
      where: {
        conversationId,
        senderId: contactId,
        deletedForEveryone: false,
        seq: { gt: mine.joinedAtSeq },
      },
      orderBy: { seq: 'desc' },
      take: REPORT_EVIDENCE_MESSAGES,
      select: { id: true, type: true, body: true, createdAt: true },
    });
    return rows.reverse().map((m) => ({
      id: m.id,
      type: m.type,
      body: m.body,
      sentAt: m.createdAt.toISOString(),
    }));
  }

  private async other(userId: string, contactId: string): Promise<void> {
    if (userId === contactId) throw new AppError('VALIDATION_FAILED', 'That is you');
    const found = await this.prisma.user.count({ where: { id: contactId } });
    if (!found) throw new AppError('NOT_FOUND', 'User not found');
  }

  /** Sends your own devices the chats that now look different. */
  private async refresh(userId: string, contactId: string): Promise<void> {
    const shared = await this.prisma.conversationMember.findMany({
      where: {
        userId,
        leftAt: null,
        conversation: { members: { some: { userId: contactId, leftAt: null } } },
      },
      select: { conversationId: true },
      take: 50,
    });
    for (const { conversationId } of shared) {
      await this.conversations.announce(conversationId, [userId]);
    }
  }
}
