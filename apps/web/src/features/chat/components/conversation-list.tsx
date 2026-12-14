'use client';

import type { ConversationDto } from '@zevora/contracts';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCheck,
  Eye,
  EyeOff,
  MoreVertical,
  PenSquare,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useHydrated } from '@/lib/use-hydrated';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useMe } from '@/features/auth/api';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { useChatStore } from '@/stores/chat-store';
import { markAllRead, markRead } from '../actions';
import { aiApi } from '../ai';
import { useChatControls } from '../controls';
import { useConversations } from '../api';
import { keys } from '../cache';
import { useDraft } from '../drafts';
import { formatListTime, previewOf, titleOf } from '../format';
import { BotResults, isAssistantChat, matchesAssistant, useBotSearch } from './bot-results';
import { DeleteChatDialog } from './chat-controls';
import { ConnectionPill } from './connection-pill';
import { NewChatDialog } from './new-chat-dialog';
import { TypingDots } from './typing-dots';
import { UserAvatar } from './user-avatar';

function ConversationItem({
  conversation,
  active,
}: {
  conversation: ConversationDto;
  active: boolean;
}) {
  const me = useMe().data;
  const peerPresence = useChatStore((s) =>
    conversation.peer ? s.presence[conversation.peer.id]?.state : undefined,
  );
  const typingIds = useChatStore((s) => s.typing[conversation.id]);
  const router = useRouter();
  const queryClient = useQueryClient();
  const controls = useChatControls(conversation.id);
  const [deleting, setDeleting] = useState(false);
  const title = titleOf(conversation);
  const typing = typingIds && typingIds.length > 0;
  const unread = conversation.unreadCount;
  const draft = useDraft(conversation.id);

  const fail = (error: unknown) => toast.error(errorMessage(error));
  return (
    <div className="group/row relative">
      <Link
        href={`/app/c/${conversation.id}`}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'group flex items-center gap-3 rounded-2xl px-3 py-2.5 transition-all',
          active ? 'glass-strong -translate-y-px' : 'hover:bg-accent/60',
        )}
      >
        <UserAvatar
          name={title}
          seed={conversation.peer?.id ?? conversation.id}
          url={conversation.peer?.avatarUrl}
          emoji={conversation.botChat?.emoji}
          presence={peerPresence}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <p className={cn('truncate text-[15px]', unread > 0 ? 'font-bold' : 'font-semibold')}>
              {title}
            </p>
            {conversation.lastMessage ? (
              <time
                className={cn(
                  'mr-7 shrink-0 text-xs md:mr-0 md:group-focus-within/row:mr-7 md:group-hover/row:mr-7',
                  unread > 0 ? 'font-semibold text-primary' : 'text-muted-foreground',
                )}
              >
                {formatListTime(conversation.lastMessage.createdAt)}
              </time>
            ) : null}
          </div>
          <div className="flex items-center justify-between gap-2">
            <p
              className={cn(
                'truncate text-sm',
                typing
                  ? 'font-medium text-primary'
                  : unread > 0
                    ? 'text-foreground'
                    : 'text-muted-foreground',
              )}
            >
              {typing ? (
                <span className="inline-flex items-center gap-1.5">
                  typing <TypingDots />
                </span>
              ) : draft ? (
                <>
                  <span className="font-medium text-emerald-600 dark:text-emerald-400">
                    Draft:{' '}
                  </span>
                  {draft}
                </>
              ) : (
                previewOf(conversation, me?.id)
              )}
            </p>
            {unread > 0 ? (
              <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-white shadow-md shadow-brand-b/30">
                {unread > 99 ? '99+' : unread}
              </span>
            ) : null}
          </div>
        </div>
      </Link>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Actions for ${title}`}
            className="absolute top-2 right-2 grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-accent focus-visible:opacity-100 data-[state=open]:opacity-100 md:opacity-0 md:group-hover/row:opacity-100"
          >
            <MoreVertical className="size-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {unread > 0 ? (
            <DropdownMenuItem
              onSelect={() => void markRead(queryClient, conversation.id, conversation.lastSeq)}
            >
              <CheckCheck /> Mark as read
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            onSelect={() => {
              const hide = !conversation.hidden;
              controls.setHidden(hide).then(() => {
                toast.success(hide ? 'Chat hidden' : 'Chat is back in your list');
                if (hide && active) router.replace('/app');
              }, fail);
            }}
          >
            {conversation.hidden ? <Eye /> : <EyeOff />}{' '}
            {conversation.hidden ? 'Unhide chat' : 'Hide chat'}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
            <Trash2 /> {conversation.type === 'DIRECT' ? 'Delete chat' : 'Clear chat'}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {deleting ? (
        <DeleteChatDialog
          conversation={conversation}
          open
          onOpenChange={(open) => !open && setDeleting(false)}
          onDone={() => {
            if (active && conversation.type === 'DIRECT') router.replace('/app');
          }}
        />
      ) : null}
    </div>
  );
}

export function ConversationList() {
  const params = useParams<{ id?: string }>();
  const { data, isPending, isError, refetch } = useConversations();
  const [query, setQuery] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const hydrated = useHydrated();
  const router = useRouter();
  const queryClient = useQueryClient();
  const bots = useBotSearch(query, true);
  // Bots you already have a chat with are in the list above.
  const newBots = bots.items.filter((b) => !data?.some((c) => c.botChat?.id === b.id));

  const open = async (id: string) => {
    await queryClient.invalidateQueries({ queryKey: keys.conversations });
    setQuery('');
    router.push(`/app/c/${id}`);
  };
  const openAssistant = () =>
    aiApi.openChat().then(
      (conversation) => open(conversation.id),
      (error: unknown) => toast.error(errorMessage(error)),
    );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!data) return [];
    // Hidden chats stay out of the way, but searching still finds them.
    if (!q) return data.filter((c) => c.hidden === showHidden);
    return data.filter(
      (c) =>
        titleOf(c).toLowerCase().includes(q) ||
        c.peer?.username?.includes(q) ||
        (isAssistantChat(c.botChat) && matchesAssistant(q)),
    );
  }, [data, query, showHidden]);
  const totalUnread = data?.reduce((sum, c) => sum + c.unreadCount, 0) ?? 0;
  const hidden = data?.filter((c) => c.hidden) ?? [];
  const hiddenUnread = hidden.reduce((sum, c) => sum + c.unreadCount, 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pt-5 pb-3">
        <h1 className="font-display text-3xl font-bold">Chats</h1>
        <div className="flex items-center gap-2">
          <ConnectionPill />
          {totalUnread > 0 ? (
            <Button
              size="icon-sm"
              variant="ghost"
              className="rounded-full"
              aria-label="Mark all chats as read"
              title="Mark all as read"
              onClick={() => {
                void markAllRead(queryClient);
                toast.success('All caught up');
              }}
            >
              <CheckCheck />
            </Button>
          ) : null}
          <Button
            size="icon-sm"
            variant="ghost"
            className="rounded-full"
            aria-label="Chat privately with Zevora AI"
            title="Zevora AI"
            onClick={() => void openAssistant()}
          >
            <Sparkles />
          </Button>
          <Button
            size="icon-sm"
            variant="brand"
            aria-label="New chat"
            onClick={() => setDialogOpen(true)}
          >
            <PenSquare />
          </Button>
        </div>
      </div>

      <div className="px-4 pb-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats and bots"
            aria-label="Search chats and bots"
            className="h-10 rounded-full pl-10"
          />
        </div>
      </div>

      <nav
        aria-label="Conversations"
        className="scroll-slim flex-1 space-y-1 overflow-y-auto px-2 pb-4"
      >
        {!hydrated || isPending ? (
          Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2.5">
              <Skeleton className="size-11 rounded-full" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-3.5 w-1/2" />
                <Skeleton className="h-3 w-3/4" />
              </div>
            </div>
          ))
        ) : isError ? (
          <div className="p-6 text-center text-sm text-muted-foreground">
            Couldn&apos;t load your chats.{' '}
            <button
              className="font-semibold text-primary underline-offset-4 hover:underline"
              onClick={() => void refetch()}
            >
              Try again
            </button>
          </div>
        ) : filtered.length === 0 && newBots.length === 0 && (query || hidden.length === 0) ? (
          <div className="px-6 py-14 text-center">
            <p className="font-display text-xl font-bold">
              {query ? 'No matches' : 'No chats yet'}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {query ? 'Try a different name.' : 'Find someone by their username and say hello.'}
            </p>
            {!query ? (
              <Button className="mt-5" variant="brand" onClick={() => setDialogOpen(true)}>
                Start a chat
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            {showHidden && !query ? (
              <button
                type="button"
                onClick={() => setShowHidden(false)}
                className="mb-1 flex w-full items-center gap-2 rounded-2xl px-3 py-2 text-sm font-semibold hover:bg-accent/60"
              >
                <ArrowLeft className="size-4" /> Hidden chats
              </button>
            ) : null}
            {!showHidden && !query && hidden.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowHidden(true)}
                className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-sm text-muted-foreground hover:bg-accent/60"
              >
                <span className="grid size-11 place-items-center rounded-full bg-muted">
                  <EyeOff className="size-4" />
                </span>
                <span className="flex-1 text-left font-semibold">Hidden chats</span>
                <span className="text-xs">
                  {hiddenUnread > 0 ? `${hiddenUnread} unread · ` : ''}
                  {hidden.length}
                </span>
              </button>
            ) : null}
            {filtered.map((c) => (
              <ConversationItem key={c.id} conversation={c} active={c.id === params.id} />
            ))}
            {newBots.length > 0 ? (
              <div className="px-2 pt-3">
                <h2 className="pb-2 text-xs font-semibold text-muted-foreground">Bots</h2>
                <BotResults bots={newBots} onOpened={(id) => void open(id)} />
              </div>
            ) : null}
          </>
        )}
      </nav>

      <NewChatDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </div>
  );
}
