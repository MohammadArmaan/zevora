import sharp from 'sharp';
import { AppError } from '../../lib/app-error.js';

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp']);
const SIZE = 512;

export interface ProcessedAvatar {
  data: Buffer;
  contentType: 'image/webp';
  width: number;
  height: number;
  detectedMime: string;
}

/**
 * Decodes the upload by its actual bytes (not the filename or declared type), rejects
 * anything that isn't a real JPEG/PNG/WebP, and re-encodes it. Re-encoding strips
 * EXIF/GPS metadata and neutralises polyglot files.
 */
export async function processAvatar(input: Buffer): Promise<ProcessedAvatar> {
  let format: string | undefined;
  try {
    format = (await sharp(input, { limitInputPixels: 40_000_000 }).metadata()).format;
  } catch {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', 'File is not a supported image');
  }
  if (!format || !ALLOWED_FORMATS.has(format)) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', 'Use a JPEG, PNG or WebP image');
  }
  const data = await sharp(input, { limitInputPixels: 40_000_000 })
    .rotate() // respect EXIF orientation before metadata is dropped
    .resize(SIZE, SIZE, { fit: 'cover', position: 'attention' })
    .webp({ quality: 82 })
    .toBuffer();
  return {
    data,
    contentType: 'image/webp',
    width: SIZE,
    height: SIZE,
    detectedMime: `image/${format}`,
  };
}
