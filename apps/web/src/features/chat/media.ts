import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENTS_MAX_PER_MESSAGE,
  attachmentDtoSchema,
  type AttachmentDto,
  type AttachmentKind,
} from '@zevora/contracts';
import { z } from 'zod';
import { api } from '@/lib/api/client';

/** Best guess from the browser; the server re-detects the real type from the file's bytes. */
export function kindOfFile(file: File): AttachmentKind {
  if (file.type.startsWith('image/')) return 'IMAGE';
  if (file.type.startsWith('video/')) return 'VIDEO';
  if (file.type.startsWith('audio/')) return 'AUDIO';
  return 'DOCUMENT';
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Returns a user-facing reason the file can't be sent, or null when it looks fine. */
export function checkFile(file: File, alreadyStaged: number): string | null {
  if (alreadyStaged >= ATTACHMENTS_MAX_PER_MESSAGE) {
    return `You can send up to ${ATTACHMENTS_MAX_PER_MESSAGE} files at once`;
  }
  if (file.size === 0) return `${file.name} is empty`;
  const limit = ATTACHMENT_MAX_BYTES[kindOfFile(file)];
  if (file.size > limit) return `${file.name} is larger than ${formatBytes(limit)}`;
  return null;
}

const uploadResultSchema = z.object({ attachment: attachmentDtoSchema });

export async function uploadAttachment(
  conversationId: string,
  file: File,
  options: { durationMs?: number | undefined; voice?: boolean | undefined } = {},
): Promise<AttachmentDto> {
  const form = new FormData();
  if (options.durationMs !== undefined)
    form.set('durationMs', String(Math.round(options.durationMs)));
  if (options.voice) form.set('voice', '1');
  // Fields first: multer only sees text fields that arrive before the file.
  form.set('file', file, file.name);
  const { attachment } = await api(`/conversations/${conversationId}/attachments`, {
    method: 'POST',
    body: form,
    schema: uploadResultSchema,
  });
  return attachment;
}

/** Signed links expire after 12 hours; this fetches fresh ones for a file you can still see. */
export async function refreshAttachmentUrl(assetId: string): Promise<AttachmentDto> {
  const { attachment } = await api(`/media/${assetId}/url`, { schema: uploadResultSchema });
  return attachment;
}

/** Google Maps-free: OpenStreetMap link so coordinates never go through a tracker. */
export function mapLink(latitude: number, longitude: number): string {
  return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`;
}

/**
 * Saves a file to the user's device. Browsers ignore `download` on cross-origin links, so we
 * ask the server for a link that is signed with a "save as" header, then follow it.
 */
export async function downloadAttachment(attachment: { id: string; fileName: string | null }) {
  const { attachment: fresh } = await api(`/media/${attachment.id}/url?download=1`, {
    schema: uploadResultSchema,
  });
  const link = document.createElement('a');
  link.href = fresh.url;
  link.download = attachment.fileName ?? '';
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
}
