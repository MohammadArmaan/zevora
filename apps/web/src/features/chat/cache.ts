import type { ConversationDto, MessageDto, MessagePage } from '@zevora/contracts';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';

export const keys = {
  conversations: ['conversations'] as const,
  messages: (conversationId: string) => ['messages', conversationId] as const,
};

export type MessagesCache = InfiniteData<MessagePage, number | null>;

/** Newest-first list of conversations: pinned first, then by latest activity. */
export function sortConversations(list: ConversationDto[]): ConversationDto[] {
  const activity = (c: ConversationDto) => Date.parse(c.lastMessage?.createdAt ?? c.createdAt) || 0;
  return [...list].sort((a, b) => {
    if (!!a.pinnedAt !== !!b.pinnedAt) return a.pinnedAt ? -1 : 1;
    return activity(b) - activity(a);
  });
}

export function upsertConversation(queryClient: QueryClient, conversation: ConversationDto) {
  queryClient.setQueryData<ConversationDto[]>(keys.conversations, (current) => {
    if (!current) return current;
    const rest = current.filter((c) => c.id !== conversation.id);
    return sortConversations([...rest, conversation]);
  });
}

/** For a chat you are no longer part of: forget it and its history. */
export function dropConversation(queryClient: QueryClient, conversationId: string) {
  queryClient.setQueryData<ConversationDto[]>(keys.conversations, (current) =>
    current?.filter((c) => c.id !== conversationId),
  );
  queryClient.removeQueries({ queryKey: keys.messages(conversationId) });
}

export function patchConversation(
  queryClient: QueryClient,
  conversationId: string,
  patch: (conversation: ConversationDto) => ConversationDto,
) {
  queryClient.setQueryData<ConversationDto[]>(keys.conversations, (current) =>
    current
      ? sortConversations(current.map((c) => (c.id === conversationId ? patch(c) : c)))
      : current,
  );
}

/**
 * Adds a message to the cached history exactly once. Messages can arrive several ways (the
 * send ack, the room broadcast, a REST refetch), so everything is deduplicated by id.
 */
export function insertMessage(queryClient: QueryClient, message: MessageDto) {
  queryClient.setQueryData<MessagesCache>(keys.messages(message.conversationId), (current) => {
    if (!current || current.pages.length === 0) return current;
    const exists = current.pages.some((page) => page.items.some((m) => m.id === message.id));
    if (exists) return current;
    const [latest, ...older] = current.pages;
    return {
      ...current,
      pages: [
        { ...latest!, items: [...latest!.items, message].sort((a, b) => a.seq - b.seq) },
        ...older,
      ],
    };
  });
}

/** Flattens the infinite query into one oldest → newest list. */
export function flattenMessages(data: MessagesCache | undefined): MessageDto[] {
  if (!data) return [];
  return [...data.pages].reverse().flatMap((page) => page.items);
}

/** Applies a message to the conversation list (preview, ordering, sequence). */
export function applyMessageToList(queryClient: QueryClient, message: MessageDto): boolean {
  const list = queryClient.getQueryData<ConversationDto[]>(keys.conversations);
  if (!list?.some((c) => c.id === message.conversationId)) return false;
  patchConversation(queryClient, message.conversationId, (c) =>
    c.lastSeq >= message.seq
      ? c
      : { ...c, lastSeq: message.seq, lastMessage: message, updatedAt: message.createdAt },
  );
  return true;
}

/** Replaces a message everywhere it is cached (edit, reaction, tombstone) and in the list preview. */
export function replaceMessage(queryClient: QueryClient, message: MessageDto) {
  queryClient.setQueryData<MessagesCache>(keys.messages(message.conversationId), (current) =>
    current
      ? {
          ...current,
          pages: current.pages.map((page) => ({
            ...page,
            items: page.items.map((m) => (m.id === message.id ? message : m)),
          })),
        }
      : current,
  );
  patchConversation(queryClient, message.conversationId, (c) =>
    c.lastMessage?.id === message.id ? { ...c, lastMessage: message } : c,
  );
}

/** "Delete for me": drops the message from this device's cache. */
export function removeMessage(queryClient: QueryClient, conversationId: string, messageId: string) {
  queryClient.setQueryData<MessagesCache>(keys.messages(conversationId), (current) =>
    current
      ? {
          ...current,
          pages: current.pages.map((page) => ({
            ...page,
            items: page.items.filter((m) => m.id !== messageId),
          })),
        }
      : current,
  );
}

/** Moves one member's delivered/read watermarks (drives the ticks on your messages). */
export function applyReceipt(
  queryClient: QueryClient,
  receipt: { conversationId: string; userId: string; deliveredSeq: number; readSeq: number },
) {
  patchConversation(queryClient, receipt.conversationId, (c) => ({
    ...c,
    members: c.members.map((m) =>
      m.user.id === receipt.userId
        ? {
            ...m,
            lastDeliveredSeq: Math.max(m.lastDeliveredSeq, receipt.deliveredSeq),
            lastReadSeq: Math.max(m.lastReadSeq, receipt.readSeq),
          }
        : m,
    ),
  }));
}
