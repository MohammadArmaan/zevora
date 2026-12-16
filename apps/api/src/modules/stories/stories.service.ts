import {
  STORY_AUDIO_MAX_BYTES,
  STORY_HOURS,
  STORY_MAX_ACTIVE,
  STORY_MEDIA_MAX_BYTES,
  STORY_VIDEO_MAX_MS,
  storyBackgroundSchema,
  storyFilterSchema,
  storyTrackIdSchema,
  type CreateStoryInput,
  type StoryReplyInput,
  type StoryDto,
  type StoryGroup,
} from '@zevora/contracts';
import type { MediaAsset, PrismaClient, Story } from '@zevora/db';
import { z } from 'zod';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { AppError } from '../../lib/app-error.js';
import { toUserSummary, userSummaryInclude } from '../chat/mappers.js';
import type { MessagesService } from '../chat/messages.service.js';
import { aliasesOf, blockedWith } from '../safety/blocks.js';
import { unreachable } from '../organizations/walls.js';
import { ATTACHMENT_URL_TTL_SECONDS, type MediaService } from '../media/media.service.js';
import type { UploadedFile } from '../media/media.service.js';

const framingSchema = z.object({ zoom: z.number(), x: z.number(), y: z.number() });

type Row = Story & { asset: MediaAsset | null; audio: MediaAsset | null };

/**
 * Posts that last a day. You see the stories of people who have written to you in a direct
 * chat you are both still in: someone merely finding your username cannot, until you reply.
 */
export class StoriesService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: ObjectStorage | undefined,
    private readonly media: MediaService,
    private readonly messages: MessagesService,
    private readonly logger: Logger,
  ) {}

  /** Whose stories `userId` may see (not including their own). */
  private async authorsFor(userId: string): Promise<string[]> {
    const rows = await this.prisma.conversationMember.findMany({
      where: {
        userId: { not: userId },
        leftAt: null,
        conversation: {
          type: 'DIRECT',
          members: { some: { userId, leftAt: null } },
        },
      },
      select: { userId: true, conversationId: true },
    });
    if (rows.length === 0) return [];
    // The author must have written there: that is their consent to be seen by this person.
    const spoke = await this.prisma.message.findMany({
      where: { OR: rows.map((r) => ({ conversationId: r.conversationId, senderId: r.userId })) },
      distinct: ['senderId'],
      select: { senderId: true },
    });
    const blocked = await blockedWith(this.prisma, userId);
    const authors = spoke.map((m) => m.senderId!).filter((id) => !blocked.has(id));
    const outside = await unreachable(this.prisma, userId, authors);
    return authors.filter((id) => !outside.has(id));
  }

  async feed(userId: string): Promise<StoryGroup[]> {
    const authors = [userId, ...(await this.authorsFor(userId))];
    const rows = await this.prisma.story.findMany({
      where: {
        authorId: { in: authors },
        expiresAt: { gt: new Date() },
        author: { status: 'ACTIVE' },
      },
      include: {
        asset: true,
        audio: true,
        views: { where: { viewerId: userId }, select: { viewerId: true } },
        _count: { select: { views: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.authorId))] } },
      include: userSummaryInclude,
    });
    const aliases = await aliasesOf(this.prisma, userId, authors);
    const groups = await Promise.all(
      users.map(async (user) => {
        const summary = await toUserSummary(user, this.storage);
        const author = { ...summary, displayName: aliases.get(user.id) ?? summary.displayName };
        const mine = user.id === userId;
        const stories = await Promise.all(
          rows
            .filter((r) => r.authorId === user.id)
            .map((r) => this.toDto(r, mine || r.views.length > 0, mine ? r._count.views : null)),
        );
        return { author, mine, stories };
      }),
    );
    // Yours first, then people with something new, newest first.
    const rank = (g: StoryGroup) => (g.mine ? 0 : g.stories.some((s) => !s.seen) ? 1 : 2);
    const latest = (g: StoryGroup) => g.stories.at(-1)!.createdAt;
    return groups.sort((a, b) => rank(a) - rank(b) || latest(b).localeCompare(latest(a)));
  }

  async create(
    userId: string,
    input: CreateStoryInput,
    files: { media?: UploadedFile | undefined; audio?: UploadedFile | undefined },
  ): Promise<{ id: string }> {
    await this.removeExpired(userId);
    const active = await this.prisma.story.count({ where: { authorId: userId } });
    if (active >= STORY_MAX_ACTIVE) {
      throw new AppError('CONFLICT', `You can have ${STORY_MAX_ACTIVE} stories at a time`);
    }
    if (!files.media && !input.caption) {
      throw new AppError('VALIDATION_FAILED', 'Add a photo, a video or some words');
    }
    if (files.audio && files.audio.buffer.length > STORY_AUDIO_MAX_BYTES) {
      throw new AppError('PAYLOAD_TOO_LARGE', 'Songs can be at most 10 MB');
    }
    if (files.media && files.media.buffer.length > STORY_MEDIA_MAX_BYTES) {
      throw new AppError('PAYLOAD_TOO_LARGE', 'Photos and videos can be at most 25 MB');
    }

    let asset: MediaAsset | null = null;
    let audio: MediaAsset | null = null;
    try {
      if (files.media) {
        asset = await this.media.storePersonal(userId, files.media, {
          kinds: ['IMAGE', 'VIDEO'],
          durationMs:
            input.durationMs === undefined
              ? undefined
              : Math.min(input.durationMs, STORY_VIDEO_MAX_MS),
        });
      }
      if (files.audio) {
        audio = await this.media.storePersonal(userId, files.audio, { kinds: ['AUDIO'] });
      }
      const story = await this.prisma.story.create({
        data: {
          authorId: userId,
          kind: asset ? (asset.kind === 'VIDEO' ? 'VIDEO' : 'PHOTO') : 'TEXT',
          assetId: asset?.id ?? null,
          audioId: audio?.id ?? null,
          // Your own song wins over a built-in one.
          trackId: audio ? null : (input.trackId ?? null),
          caption: input.caption,
          background: input.background,
          filter: input.filter,
          audioStartMs: audio || input.trackId ? input.audioStartMs : 0,
          ...(asset?.kind === 'VIDEO'
            ? { framing: { zoom: input.zoom, x: input.panX, y: input.panY } }
            : {}),
          expiresAt: new Date(Date.now() + STORY_HOURS * 3_600_000),
        },
      });
      return { id: story.id };
    } catch (error) {
      await this.media.removePersonal(userId, [asset, audio]);
      throw error;
    }
  }

  async remove(userId: string, storyId: string): Promise<void> {
    const story = await this.prisma.story.findFirst({
      where: { id: storyId, authorId: userId },
      include: { asset: true, audio: true },
    });
    if (!story) throw new AppError('NOT_FOUND', 'Story not found');
    await this.prisma.story.delete({ where: { id: story.id } });
    await this.media.removePersonal(userId, [story.asset, story.audio]);
  }

  /** Records that you saw it. With read receipts off, nothing is recorded. */
  async view(userId: string, storyId: string): Promise<void> {
    const story = await this.prisma.story.findFirst({
      where: { id: storyId, expiresAt: { gt: new Date() } },
      select: { authorId: true },
    });
    if (!story) throw new AppError('NOT_FOUND', 'Story not found');
    if (story.authorId === userId) return;
    if (!(await this.authorsFor(userId)).includes(story.authorId)) {
      throw new AppError('NOT_FOUND', 'Story not found');
    }
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: { readReceiptsEnabled: true },
    });
    if (profile?.readReceiptsEnabled === false) return;
    await this.prisma.storyView.createMany({
      data: [{ storyId, viewerId: userId }],
      skipDuplicates: true,
    });
  }

  /** Sends a reply or reaction into the direct chat, for anyone who can see the story. */
  async reply(userId: string, storyId: string, input: StoryReplyInput): Promise<void> {
    const story = await this.prisma.story.findFirst({
      where: { id: storyId, expiresAt: { gt: new Date() }, authorId: { not: userId } },
      select: { authorId: true, caption: true },
    });
    if (!story || !(await this.authorsFor(userId)).includes(story.authorId)) {
      throw new AppError('NOT_FOUND', 'Story not found');
    }
    // Seeing someone's story already means there is a direct chat with them.
    const chat = await this.prisma.conversation.findFirstOrThrow({
      where: {
        type: 'DIRECT',
        AND: [userId, story.authorId].map((id) => ({
          members: { some: { userId: id, leftAt: null } },
        })),
      },
      select: { id: true },
    });
    await this.messages.send(
      userId,
      {
        conversationId: chat.id,
        type: 'TEXT',
        body: input.text,
        clientMessageId: input.clientMessageId,
      },
      {
        id: storyId,
        authorId: story.authorId,
        preview: story.caption.slice(0, 80),
        reaction: input.reaction,
      },
    );
  }

  async viewers(userId: string, storyId: string) {
    const story = await this.prisma.story.findFirst({
      where: { id: storyId, authorId: userId },
      select: {
        views: {
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true, viewer: { include: userSummaryInclude } },
        },
      },
    });
    if (!story) throw new AppError('NOT_FOUND', 'Story not found');
    const viewerIds = story.views.map((v) => v.viewer.id);
    const aliases = await aliasesOf(this.prisma, userId, viewerIds);
    const outside = await unreachable(this.prisma, userId, viewerIds);
    return Promise.all(
      story.views
        .filter((v) => !outside.has(v.viewer.id))
        .map(async (v) => {
          const { id, displayName, avatarUrl } = await toUserSummary(v.viewer, this.storage);
          return {
            id,
            displayName: aliases.get(id) ?? displayName,
            avatarUrl,
            viewedAt: v.createdAt.toISOString(),
          };
        }),
    );
  }

  private async removeExpired(userId: string): Promise<void> {
    const old = await this.prisma.story.findMany({
      where: { authorId: userId, expiresAt: { lte: new Date() } },
      include: { asset: true, audio: true },
    });
    if (old.length === 0) return;
    await this.prisma.story.deleteMany({ where: { id: { in: old.map((s) => s.id) } } });
    await this.media
      .removePersonal(
        userId,
        old.flatMap((s) => [s.asset, s.audio]),
      )
      .catch((error: unknown) => this.logger.warn({ err: error }, 'story cleanup failed'));
  }

  private async toDto(row: Row, seen: boolean, views: number | null): Promise<StoryDto> {
    const sign = async (asset: MediaAsset | null) =>
      asset && this.storage
        ? this.storage.signedGetUrl(asset.storageKey, ATTACHMENT_URL_TTL_SECONDS)
        : null;
    const filter = storyFilterSchema.safeParse(row.filter);
    const background = storyBackgroundSchema.safeParse(row.background);
    const track = storyTrackIdSchema.safeParse(row.trackId);
    return {
      id: row.id,
      kind: row.kind,
      mediaUrl: await sign(row.asset),
      audioUrl: await sign(row.audio),
      trackId: track.success ? track.data : null,
      caption: row.caption,
      filter: filter.success ? filter.data : 'none',
      background: background.success ? background.data : 'blue',
      durationMs: row.asset?.durationMs ?? null,
      framing: framingSchema.safeParse(row.framing).data ?? null,
      audioStartMs: row.audioStartMs,
      createdAt: row.createdAt.toISOString(),
      seen,
      views,
    };
  }
}
