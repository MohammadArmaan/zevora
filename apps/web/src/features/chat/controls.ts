import { conversationDtoSchema, type ConversationDto } from '@zevora/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { dropConversation, keys, upsertConversation } from './cache';

/** Hiding, deleting and the disappearing-messages timer for one chat. */
export function useChatControls(conversationId: string) {
  const queryClient = useQueryClient();
  const base = `/conversations/${conversationId}`;
  const save = (conversation: ConversationDto) => upsertConversation(queryClient, conversation);
  return {
    setHidden: async (hidden: boolean) =>
      save(
        await api(`${base}/hidden`, {
          method: 'PUT',
          body: { hidden },
          schema: conversationDtoSchema,
        }),
      ),
    setDisappearing: async (seconds: number) =>
      save(
        await api(`${base}/disappearing`, {
          method: 'PUT',
          body: { seconds },
          schema: conversationDtoSchema,
        }),
      ),
    /** Direct chats leave the list; groups stay, with an empty history. */
    deleteForMe: async (type: ConversationDto['type']) => {
      await api(base, { method: 'DELETE' });
      if (type === 'DIRECT') dropConversation(queryClient, conversationId);
      else await queryClient.invalidateQueries({ queryKey: keys.messages(conversationId) });
    },
  };
}
