import { randomUUID } from 'node:crypto';
import {
  STICKER_EDGE,
  STICKER_MAX,
  STICKER_UPLOAD_MAX_BYTES,
  type StickerDto,
} from '@zevora/contracts';
import type { MediaAsset, PrismaClient, Sticker } from '@zevora/db';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { AppError } from '../../lib/app-error.js';
import type { ConversationsService } from '../chat/conversations.service.js';
import { ATTACHMENT_URL_TTL_SECONDS } from '../media/media.service.js';

const MAX_PER_PACK = 60;
const MAX_UNPACKED_FILE = 2 * 1024 * 1024;
const MAX_INPUT_PIXELS = 40_000_000;

const isZip = (buffer: Buffer) => buffer.subarray(0, 4).toString('latin1') === 'PK\x03\x04';

export class StickersService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: ObjectStorage | undefined,
    private readonly conversations: ConversationsService,
    private readonly logger: Logger,
  ) {}

  private requireStorage(): ObjectStorage {
    if (!this.storage) throw new AppError('SERVICE_UNAVAILABLE', 'Stickers are not available');
    return this.storage;
  }

  private async toDto(row: Sticker & { asset: MediaAsset }): Promise<StickerDto> {
    return {
      id: row.id,
      pack: row.pack,
      url: await this.requireStorage().signedGetUrl(
        row.asset.storageKey,
        ATTACHMENT_URL_TTL_SECONDS,
      ),
      width: row.asset.width,
      height: row.asset.height,
    };
  }

  async list(userId: string): Promise<StickerDto[]> {
    if (!this.storage) return [];
    const rows = await this.prisma.sticker.findMany({
      where: { ownerId: userId },
      include: { asset: true },
      orderBy: { createdAt: 'desc' },
      take: STICKER_MAX,
    });
    return Promise.all(rows.map((row) => this.toDto(row)));
  }

  /** A picture becomes one sticker; a zip (or .wastickers) becomes a pack. */
  async upload(
    userId: string,
    file: { buffer: Buffer; originalname: string },
  ): Promise<StickerDto[]> {
    this.requireStorage();
    if (file.buffer.length > STICKER_UPLOAD_MAX_BYTES) {
      throw new AppError('PAYLOAD_TOO_LARGE', 'Sticker files can be at most 12 MB');
    }
    if (!isZip(file.buffer)) return [await this.create(userId, file.buffer, '')];

    const pack = file.originalname.replace(/\.[^.]+$/, '').slice(0, 40);
    let wanted = 0;
    let entries: Record<string, Uint8Array>;
    try {
      // Decided from the zip's directory, before anything is inflated (no zip bombs).
      entries = unzipSync(file.buffer, {
        filter: (entry) =>
          /\.(webp|png|gif)$/i.test(entry.name) &&
          !/(^|\/)(__MACOSX|tray)/i.test(entry.name) &&
          entry.originalSize <= MAX_UNPACKED_FILE &&
          wanted++ < MAX_PER_PACK,
      });
    } catch {
      throw new AppError('UNSUPPORTED_MEDIA_TYPE', 'That zip could not be opened');
    }
    const added: StickerDto[] = [];
    for (const data of Object.values(entries)) {
      try {
        added.push(await this.create(userId, Buffer.from(data), pack));
      } catch (error) {
        if (error instanceof AppError && error.code === 'PLAN_LIMIT_REACHED') break;
        this.logger.warn({ err: error }, 'skipped a file in a sticker pack');
      }
    }
    if (added.length === 0) {
      throw new AppError('VALIDATION_FAILED', 'No stickers could be read from that file');
    }
    return added;
  }

  /** "Add to my stickers" on a sticker or picture someone sent. */
  async fromMessage(userId: string, messageId: string): Promise<StickerDto> {
    const storage = this.requireStorage();
    const message = await this.prisma.message.findFirst({
      where: { id: messageId, deletedForEveryone: false, hiddenFor: { none: { userId } } },
      include: { attachments: { include: { asset: true }, orderBy: { position: 'asc' } } },
    });
    if (!message) throw new AppError('NOT_FOUND', 'Message not found');
    const member = await this.conversations.requireMember(userId, message.conversationId);
    const floor =
      member.joinedAtSeq > member.clearedAtSeq ? member.joinedAtSeq : member.clearedAtSeq;
    const asset = message.attachments.find((a) => a.asset.kind === 'IMAGE')?.asset;
    if (!asset || message.seq <= floor) throw new AppError('NOT_FOUND', 'Message not found');

    // A sticker is already the right size: share the stored file.
    if (message.type !== 'STICKER') {
      return this.create(userId, await storage.get(asset.storageKey), '');
    }
    await this.requireRoom(userId);
    const row = await this.prisma.sticker.upsert({
      where: { ownerId_assetId: { ownerId: userId, assetId: asset.id } },
      create: { ownerId: userId, assetId: asset.id },
      update: {},
      include: { asset: true },
    });
    return this.toDto(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    const row = await this.prisma.sticker.findFirst({
      where: { id, ownerId: userId },
      include: { asset: { include: { attachments: true, stickers: true } } },
    });
    if (!row) throw new AppError('NOT_FOUND', 'Sticker not found');
    await this.prisma.sticker.delete({ where: { id } });
    // Keep the file while any message or library still points at it.
    if (row.asset.attachments.length === 0 && row.asset.stickers.length === 1) {
      await this.storage?.delete(row.asset.storageKey).catch(() => undefined);
      await this.prisma.mediaAsset.update({
        where: { id: row.assetId },
        data: { status: 'DELETED', deletedAt: new Date() },
      });
    }
  }

  private async requireRoom(userId: string): Promise<void> {
    if ((await this.prisma.sticker.count({ where: { ownerId: userId } })) >= STICKER_MAX) {
      throw new AppError('PLAN_LIMIT_REACHED', `You can keep up to ${STICKER_MAX} stickers`);
    }
  }

  private async create(userId: string, input: Buffer, pack: string): Promise<StickerDto> {
    const storage = this.requireStorage();
    await this.requireRoom(userId);
    let body: Buffer;
    let width: number;
    let height: number;
    try {
      // Re-encoding drops metadata and anything hidden in the file; animation survives.
      const out = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, animated: true })
        .rotate()
        .resize(STICKER_EDGE, STICKER_EDGE, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer({ resolveWithObject: true });
      body = out.data;
      width = out.info.width;
      height = (await sharp(body, { animated: true }).metadata()).pageHeight ?? out.info.height;
    } catch (error) {
      this.logger.warn({ err: error }, 'sticker processing failed');
      throw new AppError('UNSUPPORTED_MEDIA_TYPE', 'This image could not be read');
    }
    const id = randomUUID();
    const storageKey = `stickers/${userId}/${id}.webp`;
    await storage.put(storageKey, body, 'image/webp');
    const row = await this.prisma.sticker.create({
      data: {
        pack,
        owner: { connect: { id: userId } },
        asset: {
          create: {
            id,
            owner: { connect: { id: userId } },
            kind: 'IMAGE',
            status: 'READY',
            bucket: storage.bucket,
            storageKey,
            declaredMime: 'image/webp',
            detectedMime: 'image/webp',
            sizeBytes: body.length,
            width,
            height,
            processedAt: new Date(),
          },
        },
      },
      include: { asset: true },
    });
    return this.toDto(row);
  }
}
