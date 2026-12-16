import type { Prisma, PrismaClient } from '@zevora/db';
import type { Logger } from '../../infra/logger.js';

export type AuditAction =
  | 'auth.register'
  | 'auth.login'
  | 'auth.login_google'
  | 'auth.logout'
  | 'auth.email_verified'
  | 'auth.password_reset_requested'
  | 'auth.password_reset'
  | 'auth.password_changed'
  | 'auth.refresh_reuse_detected'
  | 'auth.oauth_linked'
  | 'session.revoked'
  | 'session.revoked_all'
  | 'user.username_changed'
  | 'user.avatar_changed'
  | 'user.avatar_imported'
  | 'org.created'
  | 'org.deleted'
  | 'org.invited'
  | 'org.member_joined'
  | 'org.member_removed'
  | 'org.member_left'
  | 'org.role_changed';

export interface AuditEntry {
  action: AuditAction;
  actorId?: string | null;
  targetType?: string;
  targetId?: string;
  ip?: string;
  metadata?: Prisma.InputJsonObject;
}

/** Append-only audit trail. Failures are logged, never surfaced to the user. */
export class AuditService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly logger: Logger,
  ) {}

  async record(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          action: entry.action,
          actorId: entry.actorId ?? null,
          targetType: entry.targetType ?? null,
          targetId: entry.targetId ?? null,
          ipAddress: entry.ip ?? null,
          metadata: entry.metadata ?? {},
        },
      });
    } catch (error) {
      this.logger.error({ err: error, action: entry.action }, 'failed to write audit log');
    }
  }
}
