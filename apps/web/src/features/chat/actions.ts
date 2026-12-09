import { messageDtoSchema, type ConversationDto, type MessageDto } from '@zevora/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '@/lib/api/client';
import { ApiError } from '@/lib/api/errors';
import { useChatStore, type PendingMessage } from '@/stores/chat-store';
import { applyMessageToList, insertMessage, keys, patchConversation } from './cache';
import { liveSocket } from './live';
import { emitWithAck } from './socket';

const sendResultSchema = z.object({ message: messageDtoSchema, duplicate: z.boolean() });

/** True when retrying the same send could succeed (network trouble, rate limit, server error). */
function isRetryable(error: unknown): boolean {
  if (error instanceof ApiError) return error.status === 429 || error.status >= 500;
  return true;
}

async function transmit(pending: PendingMessage): Promise<MessageDto> {
  const payload = {
    clientMessageId: pending.clientMessageId,
    conversationId: pending.conversationId,
    type: 'TEXT',
    body: pending.body,
    ...(pending.replyToMessageId ? { replyToMessageId: pending.replyToMessageId } : {}),
  };
  const socket = liveSocket.connected();
  if (socket) {
    try {
      const ack = await emitWithAck<{ message: MessageDto; duplicate: boolean }>(
        socket,
        'message:send',
        payload,
      );
      if (ack.ok) return ack.data.message;
      throw new ApiError(ack.error.retryable ? 503 : 400, ack.error.code, ack.error.message);
    } catch (error) {
      // No ack in time: fall through to REST with the same clientMessageId. The server
      // deduplicates, so even if the socket send did land we never create a second message.
      if (error instanceof ApiError) throw error;
    }
  }
  const { body, clientMessageId, replyToMessageId } = pending;
  const result = await api(`/conversations/${pending.conversationId}/messages`, {
    method: 'POST',
    body: { clientMessageId, body, ...(replyToMessageId ? { replyToMessageId } : {}) },
    schema: sendResultSchema,
  });
  return result.message;
}

/**
 * Optimistic send: the bubble appears immediately (status "sending") and is replaced by the
 * server's copy on success, or turned into a retryable "failed" bubble.
 */
export async function sendMessage(
  queryClient: QueryClient,
  conversationId: string,
  body: string,
  options: { clientMessageId?: string; replyToMessageId?: string } = {},
): Promise<void> {
  const store = useChatStore.getState();
  const pending: PendingMessage = {
    clientMessageId: options.clientMessageId ?? crypto.randomUUID(),
    conversationId,
    body: body.trim(),
    createdAt: new Date().toISOString(),
    status: 'sending',
    replyToMessageId: options.replyToMessageId,
  };
  if (!pending.body) return;
  store.addPending(pending);
  try {
    const message = await transmit(pending);
    insertMessage(queryClient, message);
    applyMessageToList(queryClient, message);
    useChatStore.getState().removePending(pending.clientMessageId);
  } catch (error) {
    useChatStore.getState().updatePending(pending.clientMessageId, { status: 'failed' });
    if (!isRetryable(error)) {
      // A permanent rejection (e.g. no longer a member): keep the bubble so the user sees it.
      return;
    }
  }
}

export function retryMessage(queryClient: QueryClient, pending: PendingMessage) {
  useChatStore.getState().removePending(pending.clientMessageId);
  return sendMessage(queryClient, pending.conversationId, pending.body, {
    clientMessageId: pending.clientMessageId,
    ...(pending.replyToMessageId ? { replyToMessageId: pending.replyToMessageId } : {}),
  });
}

export function discardPending(clientMessageId: string) {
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

export function sendTyping(conversationId: string, isTyping: boolean) {
  liveSocket.connected()?.emit(isTyping ? 'typing:start' : 'typing:stop', { conversationId });
}
