'use client';

import { useQueryClient } from '@tanstack/react-query';
import type { MessageDto } from '@zevora/contracts';
import { ArrowDown, ArrowLeft, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useMe } from '@/features/auth/api';
import { useChatStore } from '@/stores/chat-store';
import { discardPending, markRead, retryMessage } from '../actions';
import { flattenMessages } from '../cache';
import { useConversation, useMessages } from '../api';
import { formatDayLabel, formatLastSeen, isSameDay, titleOf } from '../format';
import { Composer } from './composer';
import { MessageBubble, PendingBubble, SystemChip } from './message-bubble';
import { TypingDots } from './typing-dots';
import { UserAvatar } from './user-avatar';

const NEAR_BOTTOM_PX = 120;
const EMPTY: never[] = [];

export function ChatThread({ conversationId }: { conversationId: string }) {
  const queryClient = useQueryClient();
  const me = useMe().data;
  const conversation = useConversation(conversationId);
  const messages = useMessages(conversationId);
  const pending = useChatStore((s) => s.pending[conversationId] ?? EMPTY);
  const typingIds = useChatStore((s) => s.typing[conversationId] ?? EMPTY);
  const peer = conversation.data?.peer;
  const peerPresence = useChatStore((s) => (peer ? s.presence[peer.id] : undefined));

  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const prevHeight = useRef<number | null>(null);
  const [showJump, setShowJump] = useState(false);

  const items = useMemo(() => flattenMessages(messages.data), [messages.data]);
  const lastSeq = items.at(-1)?.seq ?? 0;
  const unread = conversation.data?.unreadCount ?? 0;

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  // Keep the view anchored: stay at the bottom for new messages, hold position when older pages load.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (prevHeight.current !== null) {
      el.scrollTop += el.scrollHeight - prevHeight.current;
      prevHeight.current = null;
    } else if (atBottom.current) {
      el.scrollTop = el.scrollHeight;
    } else {
      setShowJump(true);
    }
  }, [items.length, pending.length, typingIds.length]);

  // The page keys this component by conversation id, so every conversation starts fresh at the bottom.
  // Mark read while the user is actually looking at newer messages.
  useEffect(() => {
    if (unread > 0 && lastSeq > 0 && document.visibilityState === 'visible' && atBottom.current) {
      void markRead(queryClient, conversationId, lastSeq);
    }
  }, [unread, lastSeq, conversationId, queryClient]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
    if (atBottom.current) {
      setShowJump(false);
      if (unread > 0 && lastSeq > 0) void markRead(queryClient, conversationId, lastSeq);
    }
    if (el.scrollTop < 200 && messages.hasNextPage && !messages.isFetchingNextPage) {
      prevHeight.current = el.scrollHeight;
      void messages.fetchNextPage();
    }
  };

  if (conversation.isError) {
    return (
      <div className="grid h-full place-items-center p-6 text-center">
        <div>
          <p className="font-display text-2xl font-bold">Conversation not found</p>
          <p className="mt-1 text-sm text-muted-foreground">
            It may have been removed, or you aren&apos;t a member.
          </p>
          <Button asChild variant="brand" className="mt-5">
            <Link href="/app">Back to chats</Link>
          </Button>
        </div>
      </div>
    );
  }

  const title = conversation.data ? titleOf(conversation.data) : '';
  const typing = typingIds.length > 0;
  const subtitle = !conversation.data
    ? ''
    : typing
      ? null
      : conversation.data.type === 'DIRECT'
        ? peerPresence?.state === 'online'
          ? 'Online'
          : formatLastSeen(peerPresence?.lastSeenAt)
        : `${conversation.data.members.length} members`;

  return (
    <section
      aria-label={title ? `Chat with ${title}` : 'Chat'}
      className="flex h-full min-h-0 flex-col"
    >
      <header className="glass flex items-center gap-3 border-b px-3 py-3 md:px-5">
        <Button
          asChild
          variant="ghost"
          size="icon"
          className="md:hidden"
          aria-label="Back to chats"
        >
          <Link href="/app">
            <ArrowLeft />
          </Link>
        </Button>
        {conversation.data ? (
          <>
            <UserAvatar
              name={title}
              seed={peer?.id ?? conversationId}
              url={peer?.avatarUrl}
              presence={peerPresence?.state}
            />
            <div className="min-w-0">
              <h2 className="truncate font-display text-lg leading-tight font-bold">{title}</h2>
              <p className="truncate text-xs text-muted-foreground" aria-live="polite">
                {typing ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-primary">
                    typing <TypingDots />
                  </span>
                ) : (
                  subtitle
                )}
              </p>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-3">
            <Skeleton className="size-11 rounded-full" />
            <Skeleton className="h-4 w-32" />
          </div>
        )}
      </header>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scroller}
          onScroll={onScroll}
          className="scroll-slim h-full overflow-y-auto px-3 py-4 md:px-6"
          role="log"
          aria-live="polite"
        >
          {messages.isFetchingNextPage ? (
            <div className="flex justify-center py-2">
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            </div>
          ) : null}
          {messages.isPending ? (
            <div className="space-y-3">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton
                  key={i}
                  className={i % 2 ? 'ml-auto h-10 w-1/2 rounded-2xl' : 'h-10 w-2/5 rounded-2xl'}
                />
              ))}
            </div>
          ) : (
            <>
              {items.map((message: MessageDto, i: number) => {
                const prev = items[i - 1];
                const next = items[i + 1];
                const newDay = !prev || !isSameDay(prev.createdAt, message.createdAt);
                const startsRun =
                  newDay || prev?.senderId !== message.senderId || prev?.type === 'SYSTEM';
                const endsRun =
                  !next ||
                  next.senderId !== message.senderId ||
                  next.type === 'SYSTEM' ||
                  !isSameDay(next.createdAt, message.createdAt);
                return (
                  <div key={message.id}>
                    {newDay ? (
                      <div className="my-4 flex justify-center">
                        <span className="glass rounded-full px-3 py-1 text-xs font-semibold text-muted-foreground">
                          {formatDayLabel(message.createdAt)}
                        </span>
                      </div>
                    ) : null}
                    {message.type === 'SYSTEM' && conversation.data && me ? (
                      <SystemChip message={message} conversation={conversation.data} meId={me.id} />
                    ) : conversation.data && me ? (
                      <MessageBubble
                        message={message}
                        conversation={conversation.data}
                        meId={me.id}
                        startsRun={startsRun}
                        endsRun={endsRun}
                      />
                    ) : null}
                  </div>
                );
              })}
              {pending.map((p, i) => (
                <PendingBubble
                  key={p.clientMessageId}
                  body={p.body}
                  createdAt={p.createdAt}
                  status={p.status}
                  startsRun={i === 0}
                  onRetry={() => void retryMessage(queryClient, p)}
                  onDiscard={() => discardPending(p.clientMessageId)}
                />
              ))}
              {typing ? (
                <div className="mt-3 inline-flex rounded-2xl rounded-bl-md bg-[var(--bubble-in)] px-4 py-3 ring-1 ring-[var(--glass-edge)]">
                  <TypingDots />
                </div>
              ) : null}
            </>
          )}
        </div>
        {showJump ? (
          <Button
            variant="brand"
            size="sm"
            className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-lg"
            onClick={() => {
              scrollToBottom(true);
              if (lastSeq > 0) void markRead(queryClient, conversationId, lastSeq);
            }}
          >
            <ArrowDown /> {unread > 0 ? `${unread} new` : 'Latest'}
          </Button>
        ) : null}
      </div>

      <Composer conversationId={conversationId} onSent={() => scrollToBottom(true)} />
    </section>
  );
}
