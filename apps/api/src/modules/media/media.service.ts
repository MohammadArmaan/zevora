import { randomUUID } from 'node:crypto';
import type { MediaAsset, PrismaClient } from '@zevora/db';
import { ATTACHMENT_MAX_BYTES, VOICE_NOTE_MAX_MS, type AttachmentDto } from '@zevora/contracts';
import sharp from 'sharp';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { AppError } from '../../lib/app-error.js';
import { requireInside, shutFor } from '../organizations/walls.js';
import type { ConversationsService } from '../chat/conversations.service.js';
import { cleanFileName, detectFile, extensionOf } from './file-types.js';

/** Signed links stay valid long enough for a normal session; clients refresh them on expiry. */
export const ATTACHMENT_URL_TTL_SECONDS = 12 * 3600;
const MAX_IMAGE_EDGE = 2048;
const THUMB_EDGE = 320;
const MAX_INPUT_PIXELS = 60_000_000;
const MAX_DURATION_MS = 6 * 3600 * 1000;

/** A sensible file name for "Save as", even for images that were stored without one. */
function downloadName(asset: MediaAsset): string {
  if (asset.fileName && asset.kind === 'DOCUMENT') return asset.fileName;
  const ext = asset.storageKey.split('.').pop() ?? 'bin';
  const base = asset.fileName?.replace(/\.[^.]+$/, '') || `zevora-${asset.id.slice(0, 8)}`;
  return `${base}.${ext}`;
}

export async function toAttachmentDto(
  asset: MediaAsset,
  storage: ObjectStorage | undefined,
  options: { forceDownload?: boolean } = {},
): Promise<AttachmentDto> {
  const kind = asset.kind as AttachmentDto['kind'];
  const sign = async (key: string, download?: string) =>
    storage
      ? storage.signedGetUrl(
          key,
          ATTACHMENT_URL_TTL_SECONDS,
          download ? { downloadName: download } : {},
        )
      : '';
  return {
    id: asset.id,
    kind,
    mimeType: asset.detectedMime ?? asset.declaredMime,
    sizeBytes: asset.sizeBytes,
    fileName: asset.fileName,
    width: asset.width,
    height: asset.height,
    durationMs: asset.durationMs,
    // Documents are always served as downloads, never rendered from our storage origin.
    url: await sign(
      asset.storageKey,
      kind === 'DOCUMENT' || options.forceDownload ? downloadName(asset) : undefined,
    ),
    thumbUrl: asset.thumbKey ? await sign(asset.thumbKey) : null,
  };
}

export interface UploadedFile {
  buffer: Buffer;
  originalname: string;
}

export class MediaService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: ObjectStorage | undefined,
    private readonly conversations: ConversationsService,
    private readonly logger: Logger,
  ) {}

  private requireStorage(): ObjectStorage {
    if (!this.storage) throw new AppError('SERVICE_UNAVAILABLE', 'File uploads are not available');
    return this.storage;
  }

  /**
   * Validates a file by its bytes, processes it, stores it, and records it as an unattached
   * asset for this conversation. It becomes visible to others only once a message uses it.
   */
  async upload(
    userId: string,
    conversationId: string,
    file: UploadedFile,
    options: { durationMs?: number | undefined; voice?: boolean | undefined } = {},
  ): Promise<AttachmentDto> {
    const storage = this.requireStorage();
    await this.conversations.requireMember(userId, conversationId);
    await requireInside(this.prisma, userId, conversationId);

    const fileName = cleanFileName(file.originalname);
    const detected = await detectFile(file.buffer, fileName, { audio: options.voice === true });
    if (file.buffer.length > ATTACHMENT_MAX_BYTES[detected.kind]) {
      throw new AppError(
        'PAYLOAD_TOO_LARGE',
        `${detected.kind === 'DOCUMENT' ? 'Files' : 'This kind of file'} can be at most ${
          ATTACHMENT_MAX_BYTES[detected.kind] / (1024 * 1024)
        } MB`,
      );
    }

    const id = randomUUID();
    const base = `chat/${conversationId}/${id}`;
    let body = file.buffer;
    let mime = detected.mime;
    let ext = detected.ext;
    let width: number | null = null;
    let height: number | null = null;
    let thumb: Buffer | null = null;

    if (detected.kind === 'IMAGE') {
      const processed = await this.processImage(file.buffer);
      ({ body, width, height, thumb } = processed);
      mime = processed.mime;
      ext = processed.ext;
    }
    const durationMs =
      (detected.kind === 'AUDIO' || detected.kind === 'VIDEO') && options.durationMs !== undefined
        ? Math.min(
            Math.max(0, Math.round(options.durationMs)),
            options.voice ? VOICE_NOTE_MAX_MS : MAX_DURATION_MS,
          )
        : null;

    const storageKey = `${base}.${ext || extensionOf(fileName) || 'bin'}`;
    const thumbKey = thumb ? `${base}.thumb.webp` : null;
    await storage.put(storageKey, body, mime);
    if (thumb && thumbKey) await storage.put(thumbKey, thumb, 'image/webp');

    try {
      const asset = await this.prisma.mediaAsset.create({
        data: {
          id,
          ownerId: userId,
          conversationId,
          kind: detected.kind,
          status: 'READY',
          bucket: storage.bucket,
          storageKey,
          thumbKey,
          fileName,
          declaredMime: mime,
          detectedMime: mime,
          sizeBytes: body.length,
          width,
          height,
          durationMs,
          processedAt: new Date(),
        },
      });
      return toAttachmentDto(asset, storage);
    } catch (error) {
      // Don't leave files behind that no row points to.
      await Promise.allSettled([
        storage.delete(storageKey),
        ...(thumbKey ? [storage.delete(thumbKey)] : []),
      ]);
      throw error;
    }
  }

  /**
   * Decodes, rotates by EXIF, caps the size and re-encodes to WebP. Re-encoding drops EXIF/GPS
   * metadata and neutralises polyglot files. Animated GIFs stay animated.
   */
  private async processImage(input: Buffer) {
    try {
      const options = { limitInputPixels: MAX_INPUT_PIXELS, animated: true } as const;
      // Ordinary pictures are saved as JPEG so they open and share everywhere. Animated or
      // transparent ones would lose that, so they stay WebP.
      const source = await sharp(input, options).metadata();
      const keepsWebp = (source.pages ?? 1) > 1 || source.hasAlpha === true;
      const pipeline = sharp(input, options)
        .rotate()
        .resize(MAX_IMAGE_EDGE, MAX_IMAGE_EDGE, { fit: 'inside', withoutEnlargement: true });
      const body = await (
        keepsWebp ? pipeline.webp({ quality: 82 }) : pipeline.jpeg({ quality: 85 })
      ).toBuffer({ resolveWithObject: true });
      const thumb = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
        .rotate()
        .resize(THUMB_EDGE, THUMB_EDGE, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 72 })
        .toBuffer();
      // For animated images `info.height` spans every frame; `pageHeight` is one frame.
      const meta = await sharp(body.data, { animated: true }).metadata();
      return {
        body: body.data,
        mime: keepsWebp ? 'image/webp' : 'image/jpeg',
        ext: keepsWebp ? 'webp' : 'jpg',
        width: body.info.width,
        height: meta.pageHeight ?? body.info.height,
        thumb,
      };
    } catch (error) {
      this.logger.warn({ err: error }, 'image processing failed');
      throw new AppError('UNSUPPORTED_MEDIA_TYPE', 'This image could not be read');
    }
  }

  /**
   * A file of your own that belongs to no chat (story media). The caller decides which kinds
   * are acceptable; pictures are re-encoded like any chat photo.
   */
  async storePersonal(
    userId: string,
    file: UploadedFile,
    accept: { kinds: Array<'IMAGE' | 'VIDEO' | 'AUDIO'>; durationMs?: number | undefined },
  ): Promise<MediaAsset> {
    const storage = this.requireStorage();
    const fileName = cleanFileName(file.originalname);
    const detected = await detectFile(file.buffer, fileName, {
      audio: accept.kinds.length === 1 && accept.kinds[0] === 'AUDIO',
    });
    const kind = detected.kind;
    if (kind === 'DOCUMENT' || !accept.kinds.includes(kind)) {
      throw new AppError('UNSUPPORTED_MEDIA_TYPE', 'That kind of file cannot be used here');
    }
    let { mime, ext } = detected;
    let body = file.buffer;
    let width: number | null = null;
    let height: number | null = null;
    if (kind === 'IMAGE') {
      const processed = await this.processImage(file.buffer);
      ({ body, mime, ext, width, height } = processed);
    }
    const id = randomUUID();
    const storageKey = `stories/${userId}/${id}.${ext}`;
    await storage.put(storageKey, body, mime);
    return this.prisma.mediaAsset.create({
      data: {
        id,
        ownerId: userId,
        kind,
        status: 'READY',
        bucket: storage.bucket,
        storageKey,
        fileName,
        declaredMime: mime,
        detectedMime: mime,
        sizeBytes: body.length,
        width,
        height,
        durationMs: accept.durationMs ?? null,
        processedAt: new Date(),
      },
    });
  }

  /** Removes files made by `storePersonal`. */
  async removePersonal(userId: string, assets: Array<MediaAsset | null>): Promise<void> {
    const own = assets.filter(
      (a): a is MediaAsset => !!a && a.storageKey.startsWith(`stories/${userId}/`),
    );
    const storage = this.storage;
    if (storage) await Promise.allSettled(own.map((a) => storage.delete(a.storageKey)));
    await this.prisma.mediaAsset.deleteMany({ where: { id: { in: own.map((a) => a.id) } } });
  }

  /** Fresh signed URLs for an asset the user may see (they belong to its conversation). */
  async refreshUrl(
    userId: string,
    assetId: string,
    options: { forceDownload?: boolean } = {},
  ): Promise<AttachmentDto> {
    const asset = await this.prisma.mediaAsset.findFirst({
      where: { id: assetId, status: 'READY', deletedAt: null },
      include: {
        attachments: {
          select: { message: { select: { conversationId: true, createdAt: true } } },
        },
      },
    });
    const conversationIds = new Set<string>(
      [
        asset?.conversationId,
        ...(asset?.attachments.map((a) => a.message.conversationId) ?? []),
      ].filter((id): id is string => !!id),
    );
    if (!asset || conversationIds.size === 0) throw new AppError('NOT_FOUND', 'File not found');
    let allowed = false;
    for (const conversationId of conversationIds) {
      allowed = await this.conversations
        .requireMember(userId, conversationId)
        .then(async () => {
          const shut = await shutFor(this.prisma, userId, conversationId);
          // From a closed chat, only files that were shared before it closed.
          return (
            !shut ||
            asset.attachments.some(
              (a) =>
                a.message.conversationId === conversationId && a.message.createdAt < shut.since,
            )
          );
        })
        .catch(() => false);
      if (allowed) break;
    }
    if (!allowed) throw new AppError('NOT_FOUND', 'File not found');
    return toAttachmentDto(asset, this.storage, options);
  }
}
