import type { AttachmentKind } from '@zevora/contracts';
import { fileTypeFromBuffer } from 'file-type';
import { AppError } from '../../lib/app-error.js';

export interface DetectedFile {
  kind: AttachmentKind;
  mime: string;
  ext: string;
}

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);

/** Things that run on someone's machine. Refused whatever they are called. */
const BLOCKED_EXTENSIONS = new Set([
  'exe',
  'dll',
  'msi',
  'bat',
  'cmd',
  'com',
  'scr',
  'sh',
  'ps1',
  'vbs',
  'vbe',
  'js',
  'jse',
  'wsf',
  'jar',
  'apk',
  'app',
  'dmg',
  'pif',
  'lnk',
  'hta',
  'cpl',
  'reg',
  'iso',
  'bin',
]);
const BLOCKED_MIMES = new Set([
  'application/x-msdownload',
  'application/x-dosexec',
  'application/vnd.microsoft.portable-executable',
  'application/x-elf',
  'application/x-mach-binary',
  'application/x-sh',
  'application/java-archive',
  'application/x-msi',
  'application/x-executable',
]);

/** Plain-text formats we accept (they have no magic bytes) and the type we label them with. */
const TEXT_EXTENSIONS: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  json: 'application/json',
  log: 'text/plain',
  xml: 'application/xml',
  yml: 'text/plain',
  yaml: 'text/plain',
  ini: 'text/plain',
};

export function extensionOf(fileName: string): string {
  const match = /\.([A-Za-z0-9]{1,10})$/.exec(fileName);
  return match ? match[1]!.toLowerCase() : '';
}

/** A safe display name: no paths, no control characters, bounded length. */
export function cleanFileName(raw: string | undefined): string {
  // Browsers send multipart filenames as latin1-decoded UTF-8; recover the real characters.
  let name = raw ?? '';
  try {
    name = Buffer.from(name, 'latin1').toString('utf8');
    if (name.includes('�')) name = raw ?? '';
  } catch {
    name = raw ?? '';
  }
  name = [...name]
    .filter((c) => c.charCodeAt(0) > 31 && c.charCodeAt(0) !== 127)
    .join('')
    .split(/[\\/]/)
    .pop()!
    .trim();
  if (name.length > 120) {
    const ext = extensionOf(name);
    name = name.slice(0, 110) + (ext ? `.${ext}` : '');
  }
  return name || 'file';
}

const looksLikeText = (buffer: Buffer): boolean => {
  const sample = buffer.subarray(0, 8192);
  if (sample.includes(0)) return false;
  // Rejects binary junk (invalid UTF-8) while allowing a multi-byte character cut at the end.
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(sample);
  const replacements = (decoded.match(/�/g) ?? []).length;
  return replacements <= 1;
};

/**
 * Decides what a file really is from its bytes. The filename and the browser's claimed type
 * are only hints, never trusted: a ".jpg" that isn't a picture is rejected, and anything that
 * can run as a program is refused outright.
 */
export async function detectFile(
  buffer: Buffer,
  fileName: string,
  hint?: { audio?: boolean },
): Promise<DetectedFile> {
  const unsupported = (message: string) => new AppError('UNSUPPORTED_MEDIA_TYPE', message);
  const declaredExt = extensionOf(fileName);
  if (BLOCKED_EXTENSIONS.has(declaredExt)) throw unsupported('This type of file cannot be sent');

  const found = await fileTypeFromBuffer(buffer);
  if (found) {
    if (BLOCKED_MIMES.has(found.mime) || BLOCKED_EXTENSIONS.has(found.ext)) {
      throw unsupported('This type of file cannot be sent');
    }
    if (IMAGE_MIMES.has(found.mime)) return { kind: 'IMAGE', mime: found.mime, ext: found.ext };
    // Voice notes are recorded as WebM/MP4 containers that hold only audio.
    if (hint?.audio && (found.mime === 'video/webm' || found.mime === 'video/mp4')) {
      return {
        kind: 'AUDIO',
        mime: found.mime === 'video/webm' ? 'audio/webm' : 'audio/mp4',
        ext: found.ext,
      };
    }
    if (VIDEO_MIMES.has(found.mime)) return { kind: 'VIDEO', mime: found.mime, ext: found.ext };
    if (found.mime.startsWith('audio/')) return { kind: 'AUDIO', mime: found.mime, ext: found.ext };
    if (found.mime.startsWith('video/') || found.mime.startsWith('image/')) {
      throw unsupported('This image or video format is not supported');
    }
    return { kind: 'DOCUMENT', mime: found.mime, ext: found.ext };
  }

  const textMime = TEXT_EXTENSIONS[declaredExt];
  if (textMime && looksLikeText(buffer)) {
    return { kind: 'DOCUMENT', mime: textMime, ext: declaredExt };
  }
  throw unsupported('We could not recognise this file type');
}
