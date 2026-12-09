import { randomUUID } from 'node:crypto';
import type { DevicePlatform, PrismaClient } from '@zevora/db';
import type { SessionDto } from '@zevora/contracts';
import type { Redis } from 'ioredis';
import type { Env } from '../../config/env.js';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import type { AuditService } from '../audit/audit.service.js';

/** A second refresh with the same token inside this window is a benign multi-tab race. */
const ROTATION_GRACE_MS = 20_000;

export type RevokeReason =
  | 'ROTATED'
  | 'LOGOUT'
  | 'REVOKED_BY_USER'
  | 'PASSWORD_RESET'
  | 'PASSWORD_CHANGED'
  | 'REUSE_DETECTED';

export interface SessionGrant {
  userId: string;
  familyId: string;
  deviceId: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface NewSessionInput {
  userId: string;
  device: { platform: DevicePlatform; label?: string | undefined };
  userAgent?: string | undefined;
  ip: string;
}

/**
 * Refresh-token sessions (docs/SECURITY.md §2).
 *
 * - A "session" (family) = one sign-in on one device. Its id goes into access tokens as `sid`.
 * - Each refresh rotates the token: the current row is marked ROTATED and a child row is created.
 * - Presenting an already-rotated token after the grace window means it was stolen: the whole
 *   family is revoked.
 * - Revoked families are also written to Redis so access tokens die within one request,
 *   not after their 15-minute expiry.
 */
export class SessionService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly redis: Redis,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    private readonly env: Pick<Env, 'REFRESH_TOKEN_TTL_DAYS' | 'ACCESS_TOKEN_TTL_SECONDS'>,
  ) {}

  private readonly revokedListeners: Array<(familyIds: string[]) => void> = [];

  /** Lets other modules (the realtime gateway) react the moment sessions are revoked. */
  onRevoked(listener: (familyIds: string[]) => void): void {
    this.revokedListeners.push(listener);
  }

  private refreshExpiry(): Date {
    return new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 3600 * 1000);
  }

  async create(input: NewSessionInput): Promise<SessionGrant> {
    const refreshToken = randomToken();
    const familyId = randomUUID();
    const expiresAt = this.refreshExpiry();
    const device = await this.prisma.device.create({
      data: {
        userId: input.userId,
        platform: input.device.platform,
        label: input.device.label ?? null,
        userAgent: input.userAgent?.slice(0, 512) ?? null,
      },
    });
    await this.prisma.authSession.create({
      data: {
        userId: input.userId,
        deviceId: device.id,
        familyId,
        refreshTokenHash: sha256(refreshToken),
        ipAddress: input.ip,
        expiresAt,
      },
    });
    return {
      userId: input.userId,
      familyId,
      deviceId: device.id,
      refreshToken,
      refreshExpiresAt: expiresAt,
    };
  }

  async rotate(refreshToken: string, ip: string): Promise<SessionGrant> {
    const current = await this.prisma.authSession.findUnique({
      where: { refreshTokenHash: sha256(refreshToken) },
      include: { user: { select: { status: true } } },
    });
    if (!current) throw new AppError('UNAUTHENTICATED', 'Session not found');

    if (current.revokedAt) {
      const sinceRevocation = Date.now() - current.revokedAt.getTime();
      if (current.revokedReason === 'ROTATED' && sinceRevocation < ROTATION_GRACE_MS) {
        throw new AppError('CONFLICT', 'Session was refreshed concurrently; retry', {
          details: { retryable: true },
        });
      }
      if (current.revokedReason === 'ROTATED') {
        await this.revokeFamily(current.familyId, 'REUSE_DETECTED');
        await this.audit.record({
          action: 'auth.refresh_reuse_detected',
          actorId: current.userId,
          targetType: 'session',
          targetId: current.familyId,
          ip,
        });
        this.logger.warn(
          { familyId: current.familyId },
          'refresh token reuse detected; session family revoked',
        );
      }
      throw new AppError('UNAUTHENTICATED', 'Session is no longer valid');
    }
    if (current.expiresAt.getTime() <= Date.now() || current.user.status !== 'ACTIVE') {
      throw new AppError('UNAUTHENTICATED', 'Session expired');
    }

    const nextToken = randomToken();
    const expiresAt = this.refreshExpiry();
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      // Conditional update: only one concurrent request can win the rotation.
      const { count } = await tx.authSession.updateMany({
        where: { id: current.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'ROTATED' },
      });
      if (count === 0) {
        throw new AppError('CONFLICT', 'Session was refreshed concurrently; retry', {
          details: { retryable: true },
        });
      }
      await tx.authSession.create({
        data: {
          userId: current.userId,
          deviceId: current.deviceId,
          familyId: current.familyId,
          parentSessionId: current.id,
          refreshTokenHash: sha256(nextToken),
          ipAddress: ip,
          expiresAt,
          lastUsedAt: now,
        },
      });
      await tx.device.update({ where: { id: current.deviceId }, data: { lastSeenAt: now } });
    });

    return {
      userId: current.userId,
      familyId: current.familyId,
      deviceId: current.deviceId,
      refreshToken: nextToken,
      refreshExpiresAt: expiresAt,
    };
  }

  /** Looks up the family a refresh token belongs to (for logout). */
  async familyOf(refreshToken: string): Promise<{ familyId: string; userId: string } | null> {
    const row = await this.prisma.authSession.findUnique({
      where: { refreshTokenHash: sha256(refreshToken) },
      select: { familyId: true, userId: true },
    });
    return row;
  }

  async revokeFamily(familyId: string, reason: RevokeReason): Promise<void> {
    await this.prisma.authSession.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    await this.markRevoked([familyId]);
  }

  /** Revokes every session of a user, optionally keeping one (e.g. the current device). */
  async revokeAllForUser(
    userId: string,
    reason: RevokeReason,
    exceptFamilyId?: string,
  ): Promise<number> {
    const active = await this.prisma.authSession.findMany({
      where: {
        userId,
        revokedAt: null,
        ...(exceptFamilyId ? { familyId: { not: exceptFamilyId } } : {}),
      },
      select: { familyId: true },
    });
    const families = [...new Set(active.map((row) => row.familyId))];
    if (families.length === 0) return 0;
    await this.prisma.authSession.updateMany({
      where: { familyId: { in: families }, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    await this.markRevoked(families);
    return families.length;
  }

  /** True while the family has a live (unrevoked, unexpired) refresh token. */
  async isActive(familyId: string): Promise<boolean> {
    try {
      const revoked = await this.redis.exists(`auth:revoked:${familyId}`);
      if (revoked) return false;
      return true;
    } catch (error) {
      // Redis down: fall back to the source of truth.
      this.logger.warn({ err: error }, 'revocation cache unavailable; checking database');
      const live = await this.prisma.authSession.findFirst({
        where: { familyId, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
      return live !== null;
    }
  }

  async list(userId: string, currentFamilyId: string): Promise<SessionDto[]> {
    const rows = await this.prisma.authSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      include: { device: true },
      orderBy: { lastUsedAt: 'desc' },
    });
    const firstSeen = await this.prisma.authSession.groupBy({
      by: ['familyId'],
      where: { familyId: { in: rows.map((row) => row.familyId) } },
      _min: { createdAt: true },
    });
    const createdAt = new Map(firstSeen.map((row) => [row.familyId, row._min.createdAt]));
    return rows.map((row) => ({
      id: row.familyId,
      current: row.familyId === currentFamilyId,
      device: {
        platform: row.device.platform,
        label: row.device.label,
        userAgent: row.device.userAgent,
      },
      ipAddress: row.ipAddress,
      createdAt: (createdAt.get(row.familyId) ?? row.createdAt).toISOString(),
      lastUsedAt: row.lastUsedAt.toISOString(),
    }));
  }

  async revokeForUser(userId: string, familyId: string): Promise<void> {
    const owned = await this.prisma.authSession.findFirst({
      where: { userId, familyId, revokedAt: null },
      select: { id: true },
    });
    // 404 (not 403) so session ids of other users can't be probed.
    if (!owned) throw new AppError('NOT_FOUND', 'Session not found');
    await this.revokeFamily(familyId, 'REVOKED_BY_USER');
  }

  private async markRevoked(familyIds: string[]): Promise<void> {
    for (const listener of this.revokedListeners) {
      try {
        listener(familyIds);
      } catch (error) {
        this.logger.error({ err: error }, 'session revocation listener failed');
      }
    }
    // Must outlive any access token already issued for these families.
    const ttl = this.env.ACCESS_TOKEN_TTL_SECONDS + 60;
    try {
      const pipeline = this.redis.pipeline();
      for (const id of familyIds) pipeline.set(`auth:revoked:${id}`, '1', 'EX', ttl);
      await pipeline.exec();
    } catch (error) {
      this.logger.error({ err: error }, 'failed to cache session revocation');
    }
  }
}
