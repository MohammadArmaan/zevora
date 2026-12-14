import {
  messageDtoSchema,
  type AttachmentKind,
  type ConversationDto,
  type Location,
  type MessageDto,
} from '@zevora/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { z } from 'zod';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import {
  useChatStore,
  type PendingMessage,
  type RichPayload,
  type SendType,
} from '@/stores/chat-store';
import {
  applyMessageToList,
  insertMessage,
  keys,
  patchConversation,
  removeMessage,
  replaceMessage,
} from './cache';
import { liveSocket } from './live';
import { kindOfFile, uploadAttachment } from './media';
import { emitWithAck } from './socket';

const messageResultSchema = z.object({ message: messageDtoSchema });
const sendResultSchema = z.object({ message: messageDtoSchema, duplicate: z.boolean() });

/** True when retrying the same send could succeed (network trouble, rate limit, server error). */
function isRetryable(error: unknown): boolean {
  if (error instanceof ApiError) return error.status === 429 || error.status >= 500;
  return true;
}

async function transmit(pending: PendingMessage, attachmentIds: string[]): Promise<MessageDto> {
  const fields = {
    type: pending.type,
    ...(pending.body ? { body: pending.body } : {}),
    ...(attachmentIds.length ? { attachmentIds } : {}),
    ...(pending.location ? { location: pending.location } : {}),
    ...(pending.rich ?? {}),
    ...(pending.replyToMessageId ? { replyToMessageId: pending.replyToMessageId } : {}),
    ...(pending.mentions?.length ? { mentions: pending.mentions } : {}),
  };
  const socket = liveSocket.connected();
  if (socket) {
    try {
      const ack = await emitWithAck<{ message: MessageDto; duplicate: boolean }>(
        socket,
        'message:send',
        {
          clientMessageId: pending.clientMessageId,
          conversationId: pending.conversationId,
          ...fields,
        },
      );
      if (ack.ok) return ack.data.message;
      throw new ApiError(ack.error.retryable ? 503 : 400, ack.error.code, ack.error.message);
    } catch (error) {
      // No ack in time: fall through to REST with the same clientMessageId. The server
      // deduplicates, so even if the socket send did land we never create a second message.
      if (error instanceof ApiError) throw error;
    }
  }
  const result = await api(`/conversations/${pending.conversationId}/messages`, {
    method: 'POST',
    body: { clientMessageId: pending.clientMessageId, ...fields },
    schema: sendResultSchema,
  });
  return result.message;
}

/** Uploads any files that haven't been uploaded yet (a retry skips the ones that made it). */
async function uploadFiles(pending: PendingMessage): Promise<string[]> {
  const files = pending.files ?? [];
  await Promise.all(
    files
      .filter((f) => !f.assetId)
      .map(async (f) => {
        const asset = await uploadAttachment(pending.conversationId, f.file, {
          durationMs: f.durationMs,
          voice: f.voice,
        });
        f.assetId = asset.id;
      }),
  );
  return files.map((f) => f.assetId!);
}

function releasePreviews(pending: PendingMessage) {
  for (const f of pending.files ?? []) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
}

/** Runs one pending message to completion: upload, send, then swap in the server's copy. */
async function deliver(queryClient: QueryClient, pending: PendingMessage): Promise<void> {
  try {
    const attachmentIds = await uploadFiles(pending);
    const message = await transmit(pending, attachmentIds);
    insertMessage(queryClient, message);
    applyMessageToList(queryClient, message);
    useChatStore.getState().removePending(pending.clientMessageId);
    releasePreviews(pending);
  } catch (error) {
    useChatStore.getState().updatePending(pending.clientMessageId, { status: 'failed' });
    // Permanent rejections (no longer a member, file refused) keep the bubble so the user sees it.
    if (error instanceof ApiError && !isRetryable(error)) toast.error(error.message);
  }
}

interface SendOptions {
  clientMessageId?: string;
  replyToMessageId?: string | undefined;
  mentions?: string[] | undefined;
}

function newPending(
  conversationId: string,
  type: SendType,
  body: string,
  options: SendOptions,
  extra: Partial<PendingMessage> = {},
): PendingMessage {
  return {
    clientMessageId: options.clientMessageId ?? crypto.randomUUID(),
    conversationId,
    type,
    body: body.trim(),
    createdAt: new Date().toISOString(),
    status: 'sending',
    replyToMessageId: options.replyToMessageId,
    mentions: options.mentions,
    ...extra,
  };
}

/**
 * Optimistic send: the bubble appears immediately (status "sending") and is replaced by the
 * server's copy on success, or turned into a retryable "failed" bubble.
 */
export async function sendMessage(
  queryClient: QueryClient,
  conversationId: string,
  body: string,
  options: SendOptions = {},
): Promise<void> {
  const pending = newPending(conversationId, 'TEXT', body, options);
  if (!pending.body) return;
  useChatStore.getState().addPending(pending);
  await deliver(queryClient, pending);
}

export interface StagedFile {
  key: string;
  file: File;
  kind: AttachmentKind;
  previewUrl: string | null;
  durationMs?: number | undefined;
  voice?: boolean | undefined;
}

export function stageFile(
  file: File,
  extra: { durationMs?: number; voice?: boolean } = {},
): StagedFile {
  const kind = kindOfFile(file);
  return {
    key: crypto.randomUUID(),
    file,
    kind,
    previewUrl: kind === 'IMAGE' || kind === 'VIDEO' ? URL.createObjectURL(file) : null,
    ...extra,
  };
}

/**
 * Sends staged files the way WhatsApp does: photos and videos together as one album, every
 * document and audio file as its own message. The caption and reply go on the first message.
 */
export async function sendFiles(
  queryClient: QueryClient,
  conversationId: string,
  staged: StagedFile[],
  caption: string,
  options: Omit<SendOptions, 'clientMessageId'> = {},
): Promise<void> {
  const visual = staged.filter((f) => f.kind === 'IMAGE' || f.kind === 'VIDEO');
  const groups: Array<{ type: SendType; files: StagedFile[] }> = [];
  if (visual.length) {
    groups.push({
      type: visual.some((f) => f.kind === 'IMAGE') ? 'IMAGE' : 'VIDEO',
      files: visual,
    });
  }
  for (const f of staged) {
    if (f.kind === 'DOCUMENT') groups.push({ type: 'DOCUMENT', files: [f] });
    else if (f.kind === 'AUDIO') {
      groups.push({ type: f.voice ? 'VOICE_NOTE' : 'AUDIO', files: [f] });
    }
  }
  const pendings = groups.map((group, i) =>
    newPending(conversationId, group.type, i === 0 ? caption : '', i === 0 ? options : {}, {
      files: group.files,
    }),
  );
  for (const p of pendings) useChatStore.getState().addPending(p);
  await Promise.all(pendings.map((p) => deliver(queryClient, p)));
}

export async function sendLocation(
  queryClient: QueryClient,
  conversationId: string,
  location: Location,
  options: Omit<SendOptions, 'clientMessageId'> = {},
): Promise<void> {
  const pending = newPending(conversationId, 'LOCATION', '', options, { location });
  useChatStore.getState().addPending(pending);
  await deliver(queryClient, pending);
}

export async function sendRich(
  queryClient: QueryClient,
  conversationId: string,
  type: 'CONTACT' | 'POLL' | 'EVENT',
  rich: RichPayload,
  options: Omit<SendOptions, 'clientMessageId'> = {},
): Promise<void> {
  const pending = newPending(conversationId, type, '', options, { rich });
  useChatStore.getState().addPending(pending);
  await deliver(queryClient, pending);
}

/** Votes in a poll or answers an event. An empty list clears your answer. */
export async function respondToMessage(
  queryClient: QueryClient,
  message: MessageDto,
  values: string[],
) {
  const result = await api(`/messages/${message.id}/response`, {
    method: 'PUT',
    body: { values },
    schema: messageResultSchema,
  });
  replaceMessage(queryClient, result.message);
}

export function retryMessage(queryClient: QueryClient, pending: PendingMessage) {
  useChatStore.getState().updatePending(pending.clientMessageId, { status: 'sending' });
  return deliver(queryClient, pending);
}

export function discardPending(clientMessageId: string) {
  const pending = Object.values(useChatStore.getState().pending)
    .flat()
    .find((p) => p.clientMessageId === clientMessageId);
  if (pending) releasePreviews(pending);
  useChatStore.getState().removePending(clientMessageId);
}

/** Marks a conversation read up to `upToSeq`, locally first so the badge clears instantly. */
export async function markRead(
  queryClient: QueryClient,
  conversationId: string,
  upToSeq: number,
): Promise<void> {
  patchConversation(queryClient, conversationId, (c: ConversationDto) => ({
    ...c,
    unreadCount: 0,
  }));
  const socket = liveSocket.connected();
  try {
    if (socket) {
      await emitWithAck(socket, 'message:read', { conversationId, upToSeq });
    } else {
      await api(`/conversations/${conversationId}/read`, { method: 'POST', body: { upToSeq } });
    }
  } catch {
    // Best effort: the next sync or message corrects the badge.
    void queryClient.invalidateQueries({ queryKey: keys.conversations });
  }
}

/** Closes every alert still showing (page and service worker) and clears the app badge. */
export async function clearNotifications(): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      const shown = (await registration?.getNotifications()) ?? [];
      for (const notification of shown) notification.close();
    }
    const nav = navigator as Navigator & { clearAppBadge?: () => Promise<void> };
    await nav.clearAppBadge?.();
  } catch {
    // Alerts are a convenience; never fail reading over them.
  }
}

/** Reads every chat on the server (even ones not loaded here) and clears notifications. */
export async function markAllRead(queryClient: QueryClient): Promise<void> {
  queryClient.setQueryData<ConversationDto[]>(keys.conversations, (list) =>
    list?.map((c) => (c.unreadCount > 0 ? { ...c, unreadCount: 0 } : c)),
  );
  try {
    await api('/conversations/read-all', { method: 'POST', body: {} });
  } catch {
    void queryClient.invalidateQueries({ queryKey: keys.conversations });
  }
  await clearNotifications();
}

export function sendTyping(conversationId: string, isTyping: boolean) {
  liveSocket.connected()?.emit(isTyping ? 'typing:start' : 'typing:stop', { conversationId });
}

// ── Message actions (REST; the server then broadcasts the change to everyone's devices) ──────

export async function editMessage(queryClient: QueryClient, messageId: string, body: string) {
  const { message } = await api(`/messages/${messageId}`, {
    method: 'PATCH',
    body: { body },
    schema: messageResultSchema,
  });
  replaceMessage(queryClient, message);
  return message;
}

export async function deleteMessage(
  queryClient: QueryClient,
  message: MessageDto,
  scope: 'me' | 'everyone',
) {
  await api(`/messages/${message.id}?scope=${scope}`, { method: 'DELETE' });
  if (scope === 'me') removeMessage(queryClient, message.conversationId, message.id);
  // "For everyone" arrives as a tombstone over the socket, which replaces it in the cache.
}

/** `emoji: null` clears your reaction. Re-picking your current emoji toggles it off. */
export async function reactToMessage(
  queryClient: QueryClient,
  message: MessageDto,
  emoji: string | null,
) {
  const result = await api(`/messages/${message.id}/reaction`, {
    method: 'PUT',
    body: { emoji },
    schema: messageResultSchema,
  });
  replaceMessage(queryClient, result.message);
}

export async function forwardMessage(messageId: string, conversationIds: string[]) {
  const result = await api(`/messages/${messageId}/forward`, {
    method: 'POST',
    body: { conversationIds },
    schema: z.object({ messages: z.array(messageDtoSchema) }),
  });
  return result.messages;
}

/** Tells the server this device has received messages (the grey double tick for the sender). */
export function confirmDelivered(conversationId: string, upToSeq: number) {
  const socket = liveSocket.connected();
  if (socket) void emitWithAck(socket, 'message:delivered', { conversationId, upToSeq });
}
