import type { MessageDto, PresenceState } from '@zevora/contracts';
import { create } from 'zustand';

export type ConnectionStatus = 'connecting' | 'online' | 'offline';

export interface PendingMessage {
  clientMessageId: string;
  conversationId: string;
  body: string;
  createdAt: string;
  status: 'sending' | 'failed';
  replyToMessageId?: string | undefined;
  mentions?: string[] | undefined;
}

interface PresenceInfo {
  state: PresenceState;
  lastSeenAt?: string | undefined;
}

interface ChatState {
  connection: ConnectionStatus;
  presence: Record<string, PresenceInfo>;
  /** conversationId → ids of people currently typing. */
  typing: Record<string, string[]>;
  /** Messages the user sent that the server hasn't confirmed yet (or failed to send). */
  pending: Record<string, PendingMessage[]>;
  /** conversationId → the message being replied to / edited in that conversation's composer. */
  replyTarget: Record<string, MessageDto | undefined>;
  editTarget: Record<string, MessageDto | undefined>;

  setReplyTarget: (conversationId: string, message: MessageDto | undefined) => void;
  setEditTarget: (conversationId: string, message: MessageDto | undefined) => void;
  setConnection: (status: ConnectionStatus) => void;
  setPresence: (entries: Array<{ userId: string } & PresenceInfo>) => void;
  setTyping: (conversationId: string, userId: string, isTyping: boolean) => void;
  addPending: (message: PendingMessage) => void;
  updatePending: (clientMessageId: string, patch: Partial<PendingMessage>) => void;
  removePending: (clientMessageId: string) => void;
  reset: () => void;
}

const initial = {
  connection: 'connecting' as ConnectionStatus,
  presence: {} as Record<string, PresenceInfo>,
  typing: {} as Record<string, string[]>,
  pending: {} as Record<string, PendingMessage[]>,
  replyTarget: {} as Record<string, MessageDto | undefined>,
  editTarget: {} as Record<string, MessageDto | undefined>,
};

export const useChatStore = create<ChatState>((set) => ({
  ...initial,
  setReplyTarget: (conversationId, message) =>
    set((state) => ({
      replyTarget: { ...state.replyTarget, [conversationId]: message },
      // Replying and editing are mutually exclusive.
      editTarget: message ? { ...state.editTarget, [conversationId]: undefined } : state.editTarget,
    })),
  setEditTarget: (conversationId, message) =>
    set((state) => ({
      editTarget: { ...state.editTarget, [conversationId]: message },
      replyTarget: message
        ? { ...state.replyTarget, [conversationId]: undefined }
        : state.replyTarget,
    })),
  setConnection: (connection) => set({ connection }),
  setPresence: (entries) =>
    set((state) => {
      const presence = { ...state.presence };
      for (const { userId, ...info } of entries) presence[userId] = info;
      return { presence };
    }),
  setTyping: (conversationId, userId, isTyping) =>
    set((state) => {
      const current = state.typing[conversationId] ?? [];
      const next = isTyping
        ? current.includes(userId)
          ? current
          : [...current, userId]
        : current.filter((id) => id !== userId);
      return { typing: { ...state.typing, [conversationId]: next } };
    }),
  addPending: (message) =>
    set((state) => ({
      pending: {
        ...state.pending,
        [message.conversationId]: [
          ...(state.pending[message.conversationId] ?? []).filter(
            (p) => p.clientMessageId !== message.clientMessageId,
          ),
          message,
        ],
      },
    })),
  updatePending: (clientMessageId, patch) =>
    set((state) => ({
      pending: Object.fromEntries(
        Object.entries(state.pending).map(([id, list]) => [
          id,
          list.map((p) => (p.clientMessageId === clientMessageId ? { ...p, ...patch } : p)),
        ]),
      ),
    })),
  removePending: (clientMessageId) =>
    set((state) => ({
      pending: Object.fromEntries(
        Object.entries(state.pending).map(([id, list]) => [
          id,
          list.filter((p) => p.clientMessageId !== clientMessageId),
        ]),
      ),
    })),
  reset: () => set({ ...initial }),
}));
