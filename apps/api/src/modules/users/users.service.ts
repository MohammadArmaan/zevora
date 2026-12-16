import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@zevora/db';
import {
  preferencesSchema,
  usernameSchema,
  type MeDto,
  type UpdatePreferencesInput,
  type UpdateProfileInput,
  type UpdateSettingsInput,
  type UserSummary,
  type UsernameAvailability,
} from '@zevora/contracts';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { AppError } from '../../lib/app-error.js';
import type { AuditService } from '../audit/audit.service.js';
import { toUserSummary, userSummaryInclude } from '../chat/mappers.js';
import { reachableBy } from '../organizations/walls.js';
import { processAvatar } from './avatar.js';
import { googleAvatarUrl, type ImageFetcher } from './remote-image.js';

const AVATAR_URL_TTL_SECONDS = 3600;

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

export class UsersService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: ObjectStorage | undefined,
    private readonly audit: AuditService,
    private readonly logger: Logger,
    private readonly imageFetcher?: ImageFetcher,
  ) {}

  private async avatarUrl(storageKey: string | undefined): Promise<string | null> {
    if (!storageKey || !this.storage) return null;
    return this.storage.signedGetUrl(storageKey, AVATAR_URL_TTL_SECONDS);
  }

  /**
   * Exact username lookup (no prefix or fuzzy search), so the directory can't be browsed.
   * Only people who have finished onboarding and are active are findable.
   */
  async findByUsername(requesterId: string, username: string): Promise<UserSummary[]> {
    const user = await this.prisma.user.findFirst({
      where: {
        username,
        status: 'ACTIVE',
        id: { not: requesterId },
        ...(await reachableBy(this.prisma, requesterId)),
      },
      include: userSummaryInclude,
    });
    return user ? [await toUserSummary(user, this.storage)] : [];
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
        motto: profile.motto,
        avatarUrl:
          (await this.avatarUrl(profile.avatar?.storageKey)) ??
          (profile.avatarPreset ? `preset:${profile.avatarPreset}` : null),
        avatarPreset: profile.avatarPreset,
        preferences: preferencesSchema.parse(profile.preferences ?? {}),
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
    // A built-in avatar replaces an uploaded photo (and removing the photo is how it takes effect).
    if (input.avatarPreset) await this.removeUploadedAvatar(userId);
    return this.getMe(userId);
  }

  /** Merges into the stored settings; anything unset keeps its default. */
  async updatePreferences(userId: string, input: UpdatePreferencesInput): Promise<MeDto> {
    const { preferences } = await this.prisma.userProfile.findUniqueOrThrow({
      where: { userId },
      select: { preferences: true },
    });
    const merged = preferencesSchema.parse({
      ...preferencesSchema.parse(preferences ?? {}),
      ...input,
    });
    await this.prisma.userProfile.update({ where: { userId }, data: { preferences: merged } });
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
    await this.storeAvatar(userId, upload.buffer, upload.mimetype, { replace: true });
    await this.audit.record({ action: 'user.avatar_changed', actorId: userId, ip });
    return this.getMe(userId);
  }

  /**
   * Copies the user's Google profile photo into our storage, through the same
   * validation and re-encoding as uploads. Only runs when the profile has no photo, so
   * it never overrides one the user chose. Best effort: failures are logged, never thrown,
   * because a missing photo must not break sign-in.
   */
  async importAvatarIfMissing(userId: string, pictureUrl: string | undefined): Promise<boolean> {
    const url = googleAvatarUrl(pictureUrl);
    if (!url || !this.storage || !this.imageFetcher) return false;
    try {
      const profile = await this.prisma.userProfile.findUnique({
        where: { userId },
        select: { avatarAssetId: true, avatarPreset: true },
      });
      if (!profile || profile.avatarAssetId || profile.avatarPreset) return false;
      const image = await this.imageFetcher.fetch(url);
      const stored = await this.storeAvatar(userId, image.body, image.contentType, {
        replace: false,
      });
      if (stored) {
        await this.audit.record({
          action: 'user.avatar_imported',
          actorId: userId,
          metadata: { provider: 'google' },
        });
      }
      return stored;
    } catch (error) {
      this.logger.warn({ err: error, userId }, 'google avatar import failed');
      return false;
    }
  }

  /**
   * Validates, re-encodes and stores an avatar, then points the profile at it.
   * With `replace: false` the profile is left untouched (and the new object removed)
   * if a photo was set in the meantime. Returns whether the new photo was applied.
   */
  private async storeAvatar(
    userId: string,
    input: Buffer,
    declaredMime: string,
    { replace }: { replace: boolean },
  ): Promise<boolean> {
    const storage = this.requireStorage();
    const processed = await processAvatar(input);
    const assetId = randomUUID();
    const storageKey = `avatars/${userId}/${assetId}.webp`;
    await storage.put(storageKey, processed.data, processed.contentType);

    const result = await this.prisma.$transaction(async (tx) => {
      const profile = await tx.userProfile.findUniqueOrThrow({
        where: { userId },
        include: { avatar: true },
      });
      if (profile.avatar && !replace) return { applied: false, previous: null };
      await tx.mediaAsset.create({
        data: {
          id: assetId,
          ownerId: userId,
          kind: 'AVATAR',
          status: 'READY',
          bucket: storage.bucket,
          storageKey,
          declaredMime: declaredMime.slice(0, 100),
          detectedMime: processed.detectedMime,
          sizeBytes: processed.data.length,
          width: processed.width,
          height: processed.height,
          processedAt: new Date(),
        },
      });
      await tx.userProfile.update({
        where: { userId },
        data: { avatarAssetId: assetId, avatarPreset: null },
      });
      if (profile.avatar) {
        await tx.mediaAsset.update({
          where: { id: profile.avatar.id },
          data: { status: 'DELETED', deletedAt: new Date() },
        });
      }
      return { applied: true, previous: profile.avatar };
    });

    if (!result.applied) await this.deleteObjectQuietly(storageKey);
    if (result.previous) await this.deleteObjectQuietly(result.previous.storageKey);
    return result.applied;
  }

  async removeAvatar(userId: string): Promise<MeDto> {
    await this.removeUploadedAvatar(userId);
    await this.prisma.userProfile.update({ where: { userId }, data: { avatarPreset: null } });
    return this.getMe(userId);
  }

  private async removeUploadedAvatar(userId: string): Promise<void> {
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
