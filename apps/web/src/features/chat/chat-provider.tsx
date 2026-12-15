'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { armRingtone } from '../calls/ringtone';
import { setDraftOwner } from './drafts';
import { endSessionLocally, refreshSession } from '@/lib/auth/session';
import { useAuthStore } from '@/stores/auth-store';
import { useChatStore } from '@/stores/chat-store';
import { watchAttention } from './attention';
import { notifyIncoming } from './notify';
import { enablePush } from './push';
import { confirmDelivered } from './actions';
import { fetchSync } from './api';
import {
  applyMessageToList,
  applyReceipt,
  dropConversation,
  insertMessage,
  keys,
  patchConversation,
  removeMessage,
  replaceMessage,
  upsertConversation,
} from './cache';
import { bindGroupCalls, leaveGroupCall } from '../calls/group-manager';
import { useGroupCallStore } from '../calls/group-store';
import { bindCalls } from '../calls/manager';
import { notesKey } from '../calls/notes-api';
import { liveSocket } from './live';
import { createChatSocket, emitWithAck, type ChatSocket } from './socket';
import type { CallNotesState, ConversationDto, MeDto } from '@zevora/contracts';
import { meKey, useMe } from '@/features/auth/api';

/** Presence is only tracked for people in your chats, and the server caps one request at 200. */
const PRESENCE_BATCH = 200;

/**
 * Owns the realtime connection for the signed-in app. Server events are written straight into
 * the TanStack Query cache and the chat store, so components never talk to the socket for
 * reads: there is one source of truth.
 */
export function ChatProvider({ children }: { children: ReactNode }) {
  const status = useAuthStore((s) => s.status);
  const queryClient = useQueryClient();
  const router = useRouter();
  const subscribed = useRef(new Set<string>());
  const lastSync = useRef<string | undefined>(undefined);
  const me = useMe().data;
  const wantsAlerts = me?.profile.preferences.desktopNotifications;
  const meId = me?.id;
  // Lets a call ring out loud later, once the person has touched the page.
  useEffect(() => armRingtone(), []);
  // Tells the chat list which account's unsent drafts to show.
  useEffect(() => {
    if (meId) setDraftOwner(meId);
  }, [meId]);

  // Re-registers on each visit, since browsers can drop a subscription at any time.
  useEffect(() => {
    if (status === 'authenticated' && wantsAlerts) void enablePush().catch(() => undefined);
  }, [status, wantsAlerts]);

  useEffect(() => {
    if (status !== 'authenticated') return;
    const store = useChatStore.getState();
    const socket: ChatSocket = createChatSocket();
    liveSocket.set(socket);
    store.setConnection('connecting');
    let firstReady = true;

    const subscribePresence = () => {
      const list = queryClient.getQueryData<ConversationDto[]>(keys.conversations) ?? [];
      const wanted = new Set<string>();
      for (const c of list) {
        if (c.type === 'DIRECT' && c.peer) wanted.add(c.peer.id);
        else for (const m of c.members) wanted.add(m.user.id);
      }
      const fresh = [...wanted]
        .filter((id) => !subscribed.current.has(id))
        .slice(0, PRESENCE_BATCH);
      if (fresh.length === 0 || !socket.connected) return;
      for (const id of fresh) subscribed.current.add(id);
      void emitWithAck<{
        users: Array<{ userId: string; state: 'online' | 'away' | 'offline'; lastSeenAt?: string }>;
      }>(socket, 'presence:subscribe', { userIds: fresh })
        .then((ack) => {
          if (ack.ok) useChatStore.getState().setPresence(ack.data.users);
          else for (const id of fresh) subscribed.current.delete(id);
        })
        .catch(() => {
          for (const id of fresh) subscribed.current.delete(id);
        });
    };

    /** Reconnect recovery: fetch what changed while we were away (docs/SOCKET_EVENTS.md §4). */
    const recover = async () => {
      try {
        const result = await fetchSync(lastSync.current);
        lastSync.current = result.serverTime;
        for (const conversation of result.conversations) {
          upsertConversation(queryClient, conversation);
          void queryClient.invalidateQueries({
            queryKey: keys.messages(conversation.id),
            exact: true,
          });
        }
      } catch {
        void queryClient.invalidateQueries({ queryKey: keys.conversations });
      }
    };

    socket.on('connect', () => useChatStore.getState().setConnection('online'));
    socket.on('disconnect', (reason) => {
      useChatStore.getState().setConnection('offline');
      subscribed.current.clear();
      // The server closed us (deploy, token grace expiry): reconnect ourselves.
      if (reason === 'io server disconnect') {
        void refreshSession().then((token) => token && socket.connect());
      }
    });
    socket.on('connect_error', (error) => {
      useChatStore.getState().setConnection('offline');
      // The handshake token was rejected or expired: get a new one; the automatic
      // reconnect then picks it up (the `auth` callback reads the store every attempt).
      if (error.message === 'TOKEN_EXPIRED' || error.message === 'UNAUTHORIZED') {
        void refreshSession();
      }
    });

    socket.on('session:ready', ({ serverTime }) => {
      useChatStore.getState().setConnection('online');
      if (firstReady) {
        lastSync.current = serverTime;
        firstReady = false;
      } else {
        void recover();
      }
      subscribePresence();
    });
    socket.on('session:revoked', () => {
      endSessionLocally();
      router.replace('/login');
    });

    socket.on('message:new', ({ message }) => {
      insertMessage(queryClient, message);
      // A conversation we haven't loaded yet (e.g. first message of a new DM): refetch the list.
      if (!applyMessageToList(queryClient, message)) {
        void queryClient.invalidateQueries({ queryKey: keys.conversations });
      }
      useChatStore.getState().removePending(message.clientMessageId);
      // Arrived on this device: let the sender's ticks turn grey.
      confirmDelivered(message.conversationId, message.seq);
      notifyIncoming(
        message,
        queryClient
          .getQueryData<ConversationDto[]>(keys.conversations)
          ?.find((c) => c.id === message.conversationId),
        queryClient.getQueryData<MeDto>(meKey),
        (id) => router.push(`/app/c/${id}`),
      );
    });
    socket.on('message:updated', ({ message }) => replaceMessage(queryClient, message));
    socket.on('message:removed', ({ conversationId, messageId }) =>
      removeMessage(queryClient, conversationId, messageId),
    );
    socket.on('receipt:update', (receipt) => applyReceipt(queryClient, receipt));
    socket.on('conversation:joined', ({ conversation }) => {
      upsertConversation(queryClient, conversation);
      subscribePresence();
    });
    socket.on('callnotes:updated', ({ conversationId, notes }) => {
      queryClient.setQueryData<CallNotesState>(notesKey(conversationId), (current) =>
        current ? { ...current, notes } : { available: true, notes },
      );
    });
    socket.on('conversation:removed', ({ conversationId }) => {
      const calls = useGroupCallStore.getState();
      if (calls.conversationId === conversationId) void leaveGroupCall();
      calls.setActive(conversationId, null);
      // Navigate first, so the open thread doesn't flash "not found".
      if (window.location.pathname === `/app/c/${conversationId}`) router.replace('/app');
      dropConversation(queryClient, conversationId);
    });
    socket.on('unread:changed', ({ conversationId, unreadCount }) => {
      patchConversation(queryClient, conversationId, (c) => ({ ...c, unreadCount }));
    });
    socket.on('typing:update', ({ conversationId, userId, isTyping }) => {
      useChatStore.getState().setTyping(conversationId, userId, isTyping);
    });
    socket.on('presence:changed', ({ userId, state, lastSeenAt }) => {
      useChatStore.getState().setPresence([{ userId, state, lastSeenAt }]);
    });

    const unbindCalls = bindCalls(socket);
    const unbindGroupCalls = bindGroupCalls(socket);

    // Tell the server whether the person is really here, and again after every reconnect
    // (a new connection starts out as "online").
    let attention: 'online' | 'away' = 'online';
    const sendAttention = () => socket.emit('presence:update', { state: attention });
    const unwatchAttention = watchAttention((state) => {
      attention = state;
      if (socket.connected) sendAttention();
    });
    socket.on('session:ready', sendAttention);

    // Keep the open socket's token fresh: it's allowed to outlive an access token only briefly.
    const unsubscribeToken = useAuthStore.subscribe((state, previous) => {
      if (state.accessToken && state.accessToken !== previous.accessToken && socket.connected) {
        void emitWithAck(socket, 'auth:refresh', { token: state.accessToken }).catch(
          () => undefined,
        );
      }
    });

    // New conversations → watch their people.
    const unsubscribeList = queryClient.getQueryCache().subscribe((event) => {
      if (event.query.queryKey[0] === 'conversations') subscribePresence();
    });

    socket.connect();
    const watched = subscribed.current;

    return () => {
      unwatchAttention();
      unsubscribeToken();
      unsubscribeList();
      unbindCalls();
      unbindGroupCalls();
      socket.removeAllListeners();
      socket.disconnect();
      liveSocket.set(null);
      watched.clear();
      useChatStore.getState().reset();
    };
  }, [status, queryClient, router]);

  return children;
}
