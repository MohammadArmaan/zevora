import {
  conversationDtoSchema,
  conversationListSchema,
  messagePageSchema,
  syncResponseSchema,
  userSummarySchema,
  type ChatAppearanceInput,
  type ConversationDto,
  type CreateGroupInput,
  type MessagePage,
} from '@zevora/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api } from '@/lib/api/client';
import { useAuthStore } from '@/stores/auth-store';
import { keys, sortConversations, upsertConversation, type MessagesCache } from './cache';

const PAGE_SIZE = 40;

export function useConversations() {
  const status = useAuthStore((s) => s.status);
  return useQuery({
    queryKey: keys.conversations,
    enabled: status === 'authenticated',
    queryFn: async () =>
      sortConversations((await api('/conversations', { schema: conversationListSchema })).items),
    staleTime: 30_000,
  });
}

export function useConversation(conversationId: string | undefined) {
  const list = useConversations();
  return {
    ...list,
    data: list.data?.find((c) => c.id === conversationId),
  };
}

/** Pages go newest → oldest; each page is ordered oldest → newest. */
export function useMessages(conversationId: string) {
  const status = useAuthStore((s) => s.status);
  return useInfiniteQuery<MessagePage, Error, MessagesCache, readonly unknown[], number | null>({
    queryKey: keys.messages(conversationId),
    enabled: status === 'authenticated',
    initialPageParam: null,
    queryFn: ({ pageParam }) =>
      api(
        `/conversations/${conversationId}/messages?limit=${PAGE_SIZE}${
          pageParam ? `&beforeSeq=${pageParam}` : ''
        }`,
        { schema: messagePageSchema },
      ),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? (lastPage.items[0]?.seq ?? null) : null),
    staleTime: 60_000,
  });
}

export function useStartDirectChat() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) =>
      api('/conversations/direct', {
        method: 'POST',
        body: { userId },
        schema: conversationDtoSchema,
      }),
    onSuccess: (conversation) => upsertConversation(queryClient, conversation),
  });
}

export function useCreateGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateGroupInput) =>
      api('/conversations/group', { method: 'POST', body: input, schema: conversationDtoSchema }),
    onSuccess: (conversation) => upsertConversation(queryClient, conversation),
  });
}

export function findPerson(username: string) {
  return api(`/users/search?q=${encodeURIComponent(username)}`, {
    schema: z.object({ items: z.array(userSummarySchema) }),
  }).then((r) => r.items[0] ?? null);
}

export function fetchSync(cursor: string | undefined) {
  return api(`/sync${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, {
    schema: syncResponseSchema,
  });
}

export type { ConversationDto };

/** Your own look for one chat (wallpaper, accent). Applies on your devices only. */
export function useSetChatAppearance(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ChatAppearanceInput) =>
      api(`/conversations/${conversationId}/appearance`, {
        method: 'PUT',
        body: input,
        schema: conversationDtoSchema,
      }),
    onSuccess: (conversation) => upsertConversation(queryClient, conversation),
  });
}
