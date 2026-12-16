'use client';

import { useQueryClient } from '@tanstack/react-query';
import { type MessageDto, ASSISTANT_ID } from '@zevora/contracts';
import {
  ArrowDown,
  ArrowLeft,
  Bot,
  EyeOff,
  Info,
  Loader2,
  Palette,
  Phone,
  Sparkles,
  Timer,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useRouter } from 'next/navigation';
import { errorMessage } from '@/lib/api/errors';
import { resolveChatLook } from '@/lib/wallpapers';
import { useMe } from '@/features/auth/api';
import { toPeer, useCallStore } from '@/features/calls/store';
import { startCall } from '@/features/calls/manager';
import { joinGroupCall, refreshGroupCall, startGroupCall } from '@/features/calls/group-manager';
import { useGroupCallStore } from '@/features/calls/group-store';
import { useChatStore } from '@/stores/chat-store';
import { aiApi } from '../ai';
import { discardPending, markRead, retryMessage } from '../actions';
import { hasAttention } from '../attention';
import { flattenMessages } from '../cache';
import { useConversation, useMessages } from '../api';
import { disappearLabel, formatDayLabel, formatLastSeen, isSameDay, titleOf } from '../format';
import { SummaryDialog } from './ai-tools';
import { InviteCard } from '@/features/organizations/invite-card';
import { StoreBar } from '@/features/shop/store-bar';
import { ChatBotsDialog } from './chat-bots';
import { DeleteChatDialog, DisappearDialog } from './chat-controls';
import { useChatControls } from '../controls';
import { safetyApi, useRefreshPeople } from '../safety';
import { ChatAppearanceDialog, ChatInfoDialog } from './chat-dialogs';
import { Composer } from './composer';
import { ForwardDialog } from './forward-dialog';
import { MessageBubble, PendingBubble, SystemChip, type ReceiptState } from './message-bubble';
import { TypingDots } from './typing-dots';
import { UserAvatar } from './user-avatar';

const NEAR_BOTTOM_PX = 120;
/** Unread messages before we offer to summarise them. */
const CATCH_UP_FROM = 10;

/** What the other people in the chat have done with a message of yours. */
function receiptFor(
  seq: number,
  conversation: {
    members: Array<{ user: { id: string }; lastDeliveredSeq: number; lastReadSeq: number }>;
  },
  meId: string,
  shareReads: boolean,
): ReceiptState {
  const others = conversation.members.filter((m) => m.user.id !== meId);
  if (others.length === 0) return 'sent';
  // In a group, a tick only advances once everyone has reached that point.
  // With your own read receipts off, you don't see other people's either.
  if (shareReads && others.every((m) => m.lastReadSeq >= seq)) return 'read';
  if (others.every((m) => m.lastDeliveredSeq >= seq)) return 'delivered';
  return 'sent';
}
const EMPTY: never[] = [];

export function ChatThread({ conversationId }: { conversationId: string }) {
  const queryClient = useQueryClient();
  const me = useMe().data;
  const conversation = useConversation(conversationId);
  const messages = useMessages(conversationId);
  const pending = useChatStore((s) => s.pending[conversationId] ?? EMPTY);
  const typingIds = useChatStore((s) => s.typing[conversationId] ?? EMPTY);
  const peer = conversation.data?.peer;
  const bot = conversation.data?.botChat;
  const [dialog, setDialog] = useState<'info' | 'look' | 'disappear' | 'delete' | null>(null);
  const router = useRouter();
  const controls = useChatControls(conversationId);
  const look = resolveChatLook(conversation.data?.appearance, me?.profile.preferences);
  const connection = useChatStore((s) => s.connection);
  const callPhase = useCallStore((s) => s.phase);
  const groupPhase = useGroupCallStore((s) => s.phase);
  const groupCall = useGroupCallStore((s) => s.active[conversationId]);
  const isGroup = conversation.data?.type === 'GROUP';
  const groupId = isGroup ? conversationId : null;
  useEffect(() => {
    if (groupId && connection === 'online') void refreshGroupCall(groupId);
  }, [groupId, connection]);
  const blocked = conversation.data?.contact?.blocked ?? false;
  // Closed by the organisation lock, or a chat only Zevora writes in: read, nothing more.
  const locked = conversation.data?.locked ?? false;
  const readOnly = locked || (conversation.data?.notices ?? false);
  const seen = useChatStore((s) => (peer ? s.presence[peer.id] : undefined));
  // Nothing about someone you blocked: no presence, no typing.
  const peerPresence = blocked || locked ? undefined : seen;
  const refreshPeople = useRefreshPeople();

  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const prevHeight = useRef<number | null>(null);
  const [showJump, setShowJump] = useState(false);
  const [forwarding, setForwarding] = useState<MessageDto | undefined>();
  const setReplyTarget = useChatStore((s) => s.setReplyTarget);
  const setEditTarget = useChatStore((s) => s.setEditTarget);

  // How far behind you were when you opened the chat (it is marked read moments later).
  const [missed, setMissed] = useState<{ afterSeq: number; count: number } | null>();
  const [botsOpen, setBotsOpen] = useState(false);
  const [summary, setSummary] = useState<{ afterSeq?: number }>();
  if (missed === undefined && conversation.data && me) {
    const mine = conversation.data.members.find((m) => m.user.id === me.id);
    const count = conversation.data.unreadCount;
    setMissed(mine && count >= CATCH_UP_FROM ? { afterSeq: mine.lastReadSeq, count } : null);
  }
  const myRole = conversation.data?.members.find((m) => m.user.id === me?.id)?.role;
  const canToggleAi = conversation.data?.type === 'DIRECT' || (!!myRole && myRole !== 'MEMBER');

  // Disappearing chats: the server wipes messages on time, this just hides them right away.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const items = useMemo(
    () =>
      flattenMessages(messages.data).filter((m) => !m.expiresAt || Date.parse(m.expiresAt) > now),
    [messages.data, now],
  );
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
  // Mark read whenever the user is actually looking at the newest messages: when something
  // arrives while the chat is open, and again when the tab/window regains focus.
  const unreadRef = useRef(unread);
  const lastSeqRef = useRef(lastSeq);
  useEffect(() => {
    unreadRef.current = unread;
    lastSeqRef.current = lastSeq;
  });
  const markIfViewing = useCallback(() => {
    if (unreadRef.current > 0 && lastSeqRef.current > 0 && hasAttention() && atBottom.current) {
      void markRead(queryClient, conversationId, lastSeqRef.current);
    }
  }, [queryClient, conversationId]);

  useEffect(() => {
    markIfViewing();
  }, [unread, lastSeq, markIfViewing]);

  useEffect(() => {
    document.addEventListener('visibilitychange', markIfViewing);
    window.addEventListener('focus', markIfViewing);
    return () => {
      document.removeEventListener('visibilitychange', markIfViewing);
      window.removeEventListener('focus', markIfViewing);
    };
  }, [markIfViewing]);

  const handlers = useMemo(
    () => ({
      onReply: (message: MessageDto) => setReplyTarget(conversationId, message),
      onEdit: (message: MessageDto) => setEditTarget(conversationId, message),
      onForward: (message: MessageDto) => setForwarding(message),
    }),
    [conversationId, setReplyTarget, setEditTarget],
  );

  /** Scrolls to a quoted message and flashes it; does nothing if it isn't loaded. */
  const jumpTo = useCallback((messageId: string) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-message-id="${messageId}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.animate(
      [
        { backgroundColor: 'color-mix(in oklab, var(--primary) 22%, transparent)' },
        { backgroundColor: 'transparent' },
      ],
      {
        duration: 1600,
      },
    );
  }, []);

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
  const typing = typingIds.length > 0 && !blocked;
  const subtitle = !conversation.data
    ? ''
    : typing
      ? null
      : bot
        ? bot.id === ASSISTANT_ID
          ? 'Private chat'
          : 'Bot'
        : conversation.data.type === 'DIRECT'
          ? peerPresence?.state === 'online'
            ? 'Online'
            : formatLastSeen(peerPresence?.lastSeenAt)
          : `${conversation.data.members.length} members`;

  return (
    <section
      aria-label={title ? `Chat with ${title}` : 'Chat'}
      className="flex h-full min-h-0 flex-col"
      data-accent={look.accent}
    >
      <header className="glass flex items-center gap-1.5 border-b px-2 py-2.5 sm:gap-3 sm:px-3 sm:py-3 md:px-5">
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
              emoji={bot?.emoji}
              presence={peerPresence?.state}
              className="max-sm:[&>span:first-child]:size-9"
            />
            <div className="min-w-0">
              <h2 className="truncate font-display text-base leading-tight font-bold sm:text-lg">
                {title}
              </h2>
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
        {conversation.data ? (
          <>
            <div className="ml-auto flex shrink-0 items-center sm:gap-1">
              {(bot || readOnly ? [] : (['VOICE', 'VIDEO'] as const)).map((kind) => (
                <Button
                  key={kind}
                  variant="ghost"
                  size="icon"
                  className="rounded-full"
                  aria-label={kind === 'VIDEO' ? 'Start video call' : 'Start voice call'}
                  disabled={
                    (!peer && !isGroup) ||
                    blocked ||
                    callPhase !== 'idle' ||
                    groupPhase !== 'idle' ||
                    connection !== 'online'
                  }
                  onClick={() => {
                    if (isGroup) void startGroupCall(conversationId, kind);
                    else if (peer) void startCall(conversationId, kind, toPeer(peer));
                  }}
                >
                  {kind === 'VIDEO' ? <Video /> : <Phone />}
                </Button>
              ))}
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="rounded-full"
                  aria-label="Chat options"
                >
                  <Info />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {bot ? null : (
                  <DropdownMenuItem onSelect={() => setDialog('info')}>
                    <Info /> {conversation.data.type === 'DIRECT' ? 'Contact info' : 'Group info'}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => setDialog('look')}>
                  <Palette /> Chat appearance
                </DropdownMenuItem>
                {conversation.data.aiEnabled && !readOnly ? (
                  <DropdownMenuItem onSelect={() => setSummary({})}>
                    <Sparkles /> Summarise chat
                  </DropdownMenuItem>
                ) : null}
                {bot || readOnly ? null : (
                  <DropdownMenuItem onSelect={() => setBotsOpen(true)}>
                    <Bot /> Bots in this chat
                  </DropdownMenuItem>
                )}
                {canToggleAi && !bot && !readOnly ? (
                  <DropdownMenuItem
                    onSelect={() => {
                      aiApi
                        .setEnabled(conversationId, !conversation.data?.aiEnabled)
                        .catch((error: unknown) => toast.error(errorMessage(error)));
                    }}
                  >
                    <Sparkles />
                    {conversation.data.aiEnabled ? 'Turn Zevora AI off' : 'Turn Zevora AI on'}
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => {
                    const hide = !conversation.data?.hidden;
                    controls.setHidden(hide).then(
                      () => {
                        toast.success(hide ? 'Chat hidden' : 'Chat is back in your list');
                        if (hide) router.replace('/app');
                      },
                      (error: unknown) => toast.error(errorMessage(error)),
                    );
                  }}
                >
                  <EyeOff /> {conversation.data.hidden ? 'Unhide chat' : 'Hide chat'}
                </DropdownMenuItem>
                {bot || readOnly ? null : (
                  <DropdownMenuItem onSelect={() => setDialog('disappear')}>
                    <Timer /> Disappearing messages
                    {conversation.data.disappearAfter > 0 ? (
                      <span className="ml-auto text-xs text-muted-foreground">
                        {disappearLabel(conversation.data.disappearAfter)}
                      </span>
                    ) : null}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem variant="destructive" onSelect={() => setDialog('delete')}>
                  <Trash2 /> {conversation.data.type === 'DIRECT' ? 'Delete chat' : 'Clear chat'}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DisappearDialog
              conversation={conversation.data}
              open={dialog === 'disappear'}
              onOpenChange={(open) => setDialog(open ? 'disappear' : null)}
            />
            <DeleteChatDialog
              conversation={conversation.data}
              open={dialog === 'delete'}
              onOpenChange={(open) => setDialog(open ? 'delete' : null)}
              onDone={() => {
                if (conversation.data?.type === 'DIRECT') router.replace('/app');
              }}
            />
            <ChatInfoDialog
              conversation={conversation.data}
              open={dialog === 'info'}
              onOpenChange={(open) => setDialog(open ? 'info' : null)}
            />
            <ChatAppearanceDialog
              conversation={conversation.data}
              open={dialog === 'look'}
              onOpenChange={(open) => setDialog(open ? 'look' : null)}
            />
          </>
        ) : null}
      </header>

      {groupCall && groupPhase === 'idle' ? (
        <div className="flex items-center gap-3 border-b bg-primary/10 px-4 py-2 text-sm">
          <span className="font-medium">
            {groupCall.kind === 'VIDEO' ? 'Video' : 'Voice'} call in progress ·{' '}
            {groupCall.participantIds.length} in the call
          </span>
          <Button
            size="sm"
            variant="brand"
            className="ml-auto"
            onClick={() => void joinGroupCall(conversationId)}
          >
            Join
          </Button>
        </div>
      ) : null}

      {missed && conversation.data?.aiEnabled && !readOnly ? (
        <div className="flex items-center gap-3 border-b bg-primary/10 px-4 py-2 text-sm">
          <span className="font-medium">You missed {missed.count} messages</span>
          <Button
            size="sm"
            variant="brand"
            className="ml-auto"
            onClick={() => setSummary({ afterSeq: missed.afterSeq })}
          >
            <Sparkles /> Catch me up
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Dismiss"
            onClick={() => setMissed(null)}
          >
            <X />
          </Button>
        </div>
      ) : null}

      <div className="relative min-h-0 flex-1" style={look.style}>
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
                    {conversation.data?.notices && message.metadata.event === 'ORG_INVITE' ? (
                      <InviteCard message={message} />
                    ) : message.type === 'SYSTEM' && conversation.data && me ? (
                      <SystemChip message={message} conversation={conversation.data} meId={me.id} />
                    ) : conversation.data && me ? (
                      <MessageBubble
                        message={message}
                        conversation={conversation.data}
                        meId={me.id}
                        startsRun={startsRun}
                        endsRun={endsRun}
                        receipt={receiptFor(
                          message.seq,
                          conversation.data,
                          me.id,
                          me.profile.readReceiptsEnabled,
                        )}
                        handlers={handlers}
                        onJump={jumpTo}
                      />
                    ) : null}
                  </div>
                );
              })}
              {pending.map((p, i) => (
                <PendingBubble
                  key={p.clientMessageId}
                  pending={p}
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

      {readOnly ? (
        <p className="glass mx-3 mb-3 rounded-3xl p-3 text-center text-sm text-muted-foreground md:mx-5 md:mb-5">
          {locked
            ? 'This chat is outside your organisation, so it is read-only.'
            : 'Only Zevora writes here.'}
        </p>
      ) : conversation.data?.type === 'GROUP' &&
        conversation.data.groupSettings.onlyAdminsSend &&
        myRole === 'MEMBER' ? (
        <p className="glass mx-3 mb-3 rounded-3xl p-3 text-center text-sm text-muted-foreground md:mx-5 md:mb-5">
          Only admins can send messages in this group.
        </p>
      ) : blocked && peer ? (
        <div className="flex flex-wrap items-center justify-center gap-3 border-t px-4 py-4 text-sm">
          <span className="text-muted-foreground">You blocked {title}.</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void safetyApi
                .unblock(peer.id)
                .then(refreshPeople)
                .catch((error: unknown) => toast.error(errorMessage(error)));
            }}
          >
            Unblock
          </Button>
        </div>
      ) : (
        <>
          {conversation.data && bot && bot.id !== ASSISTANT_ID ? (
            <StoreBar conversation={conversation.data} />
          ) : null}
          <Composer conversation={conversation.data} onSent={() => scrollToBottom(true)} />
        </>
      )}
      {conversation.data ? (
        <ChatBotsDialog
          conversation={conversation.data}
          canManage={canToggleAi}
          open={botsOpen}
          onClose={() => setBotsOpen(false)}
        />
      ) : null}
      <SummaryDialog
        conversationId={conversationId}
        request={summary}
        onClose={() => setSummary(undefined)}
      />
      <ForwardDialog message={forwarding} onClose={() => setForwarding(undefined)} />
    </section>
  );
}
