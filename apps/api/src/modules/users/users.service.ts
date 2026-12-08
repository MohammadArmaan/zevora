import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@zevora/db';
import {
  usernameSchema,
  type MeDto,
  type UpdateProfileInput,
  type UpdateSettingsInput,
  type UsernameAvailability,
} from '@zevora/contracts';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { AppError } from '../../lib/app-error.js';
import type { AuditService } from '../audit/audit.service.js';
import { processAvatar } from './avatar.js';

const AVATAR_URL_TTL_SECONDS = 3600;

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export class UsersService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: ObjectStorage | undefined,
    private readonly audit: AuditService,
    private readonly logger: Logger,
  ) {}

  private async avatarUrl(storageKey: string | undefined): Promise<string | null> {
    if (!storageKey || !this.storage) return null;
    return this.storage.signedGetUrl(storageKey, AVATAR_URL_TTL_SECONDS);
  }

  async getMe(userId: string): Promise<MeDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: { include: { avatar: true } },
        oauthAccounts: { select: { provider: true } },
      },
    });
    if (!user?.profile) throw new AppError('NOT_FOUND', 'User not found');
    const { profile } = user;
    return {
      id: user.id,
      email: user.email,
      emailVerified: user.emailVerifiedAt !== null,
      username: user.username,
      timezone: user.timezone,
      locale: user.locale,
      hasPassword: user.passwordHash !== null,
      linkedProviders: user.oauthAccounts.map((account) => account.provider),
      profile: {
        displayName: profile.displayName,
        about: profile.about,
        avatarUrl: await this.avatarUrl(profile.avatar?.storageKey),
        lastSeenVisibility: profile.lastSeenVisibility,
        profilePhotoVisibility: profile.profilePhotoVisibility,
        readReceiptsEnabled: profile.readReceiptsEnabled,
      },
      onboardingComplete: user.username !== null,
      createdAt: user.createdAt.toISOString(),
    };
  }

  async updateProfile(userId: string, input: UpdateProfileInput): Promise<MeDto> {
    await this.prisma.userProfile.update({ where: { userId }, data: input });
    return this.getMe(userId);
  }

  async updateSettings(userId: string, input: UpdateSettingsInput): Promise<MeDto> {
    await this.prisma.user.update({ where: { id: userId }, data: input });
    return this.getMe(userId);
  }

  async usernameAvailability(raw: unknown, userId: string): Promise<UsernameAvailability> {
    const parsed = usernameSchema.safeParse(raw);
    const username = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!parsed.success) {
      return {
        username,
        available: false,
        reason: parsed.error.issues[0]?.message ?? 'Invalid username',
      };
    }
    const owner = await this.prisma.user.findUnique({
      where: { username: parsed.data },
      select: { id: true },
    });
    return owner && owner.id !== userId
      ? { username: parsed.data, available: false, reason: 'This username is taken' }
      : { username: parsed.data, available: true };
  }

  async setUsername(userId: string, username: string, ip: string): Promise<MeDto> {
    try {
      await this.prisma.user.update({ where: { id: userId }, data: { username } });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError('CONFLICT', 'This username is taken');
      throw error;
    }
    await this.audit.record({
      action: 'user.username_changed',
      actorId: userId,
      ip,
      metadata: { username },
    });
    return this.getMe(userId);
  }

  async setAvatar(
    userId: string,
    upload: { buffer: Buffer; mimetype: string; size: number },
    ip: string,
  ) {
    const storage = this.requireStorage();
    const processed = await processAvatar(upload.buffer);
    const assetId = randomUUID();
    const storageKey = `avatars/${userId}/${assetId}.webp`;
    await storage.put(storageKey, processed.data, processed.contentType);

    const previous = await this.prisma.$transaction(async (tx) => {
      const profile = await tx.userProfile.findUniqueOrThrow({
        where: { userId },
        include: { avatar: true },
      });
      await tx.mediaAsset.create({
        data: {
          id: assetId,
          ownerId: userId,
          kind: 'AVATAR',
          status: 'READY',
          bucket: storage.bucket,
          storageKey,
          declaredMime: upload.mimetype.slice(0, 100),
          detectedMime: processed.detectedMime,
          sizeBytes: processed.data.length,
          width: processed.width,
          height: processed.height,
          processedAt: new Date(),
        },
      });
      await tx.userProfile.update({ where: { userId }, data: { avatarAssetId: assetId } });
      if (profile.avatar) {
        await tx.mediaAsset.update({
          where: { id: profile.avatar.id },
          data: { status: 'DELETED', deletedAt: new Date() },
        });
      }
      return profile.avatar;
    });

    if (previous) await this.deleteObjectQuietly(previous.storageKey);
    await this.audit.record({ action: 'user.avatar_changed', actorId: userId, ip });
    return this.getMe(userId);
  }

  async removeAvatar(userId: string): Promise<MeDto> {
    const profile = await this.prisma.userProfile.findUniqueOrThrow({
      where: { userId },
      include: { avatar: true },
    });
    if (profile.avatar) {
      await this.prisma.$transaction([
        this.prisma.userProfile.update({ where: { userId }, data: { avatarAssetId: null } }),
        this.prisma.mediaAsset.update({
          where: { id: profile.avatar.id },
          data: { status: 'DELETED', deletedAt: new Date() },
        }),
      ]);
      await this.deleteObjectQuietly(profile.avatar.storageKey);
    }
    return this.getMe(userId);
  }

  private requireStorage(): ObjectStorage {
    if (!this.storage) throw new AppError('SERVICE_UNAVAILABLE', 'File storage is not configured');
    return this.storage;
  }

  private async deleteObjectQuietly(key: string): Promise<void> {
    try {
      await this.storage?.delete(key);
    } catch (error) {
      // The DB row is already marked DELETED; a retention job can retry orphan cleanup.
      this.logger.warn({ err: error, key }, 'failed to delete old object');
    }
  }
}
