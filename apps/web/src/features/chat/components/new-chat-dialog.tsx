'use client';

import type { UserSummary } from '@zevora/contracts';
import { Loader2, Search, UserPlus, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { findPerson, useCreateGroup, useStartDirectChat } from '../api';
import { UserAvatar } from './user-avatar';

type Mode = 'direct' | 'group';

/** Looks people up by exact username, debounced, ignoring answers to outdated searches. */
function usePersonSearch() {
  const [query, setQuery] = useState('');
  const [lookup, setLookup] = useState<{
    q: string;
    person: UserSummary | null;
    failed: boolean;
  } | null>(null);
  const q = query.trim().replace(/^@/, '');
  const enabled = q.length >= 2;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      findPerson(q)
        .then((person) => {
          if (!cancelled) setLookup({ q, person, failed: false });
        })
        .catch(() => {
          if (!cancelled) setLookup({ q, person: null, failed: true });
        });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [q, enabled]);

  // Everything below is derived: a lookup only counts if it answers the current query.
  const settled = enabled && lookup?.q === q ? lookup : null;
  const state: 'idle' | 'searching' | 'notFound' | 'error' = !enabled
    ? 'idle'
    : !settled
      ? 'searching'
      : settled.failed
        ? 'error'
        : settled.person
          ? 'idle'
          : 'notFound';

  return { query, setQuery, result: settled?.person ?? null, state, clear: () => setQuery('') };
}

export function NewChatDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('direct');
  const [title, setTitle] = useState('');
  const [members, setMembers] = useState<UserSummary[]>([]);
  const search = usePersonSearch();
  const startDirect = useStartDirectChat();
  const createGroup = useCreateGroup();

  const close = () => {
    onOpenChange(false);
    setTitle('');
    setMembers([]);
    search.clear();
  };

  const openChat = (id: string) => {
    close();
    router.push(`/app/c/${id}`);
  };

  const begin = (person: UserSummary) =>
    startDirect.mutate(person.id, {
      onSuccess: (conversation) => openChat(conversation.id),
      onError: (error) => toast.error(errorMessage(error)),
    });

  const addMember = (person: UserSummary) => {
    if (!members.some((m) => m.id === person.id)) setMembers([...members, person]);
    search.clear();
  };

  const create = () =>
    createGroup.mutate(
      { title, memberIds: members.map((m) => m.id) },
      {
        onSuccess: (conversation) => openChat(conversation.id),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New chat</DialogTitle>
          <DialogDescription>Find people by their exact username.</DialogDescription>
        </DialogHeader>

        <div role="tablist" className="glass grid grid-cols-2 gap-1 rounded-full p-1">
          {(['direct', 'group'] as const).map((value) => (
            <button
              key={value}
              role="tab"
              aria-selected={mode === value}
              onClick={() => setMode(value)}
              className={cn(
                'rounded-full py-1.5 text-sm font-semibold transition-all',
                mode === value
                  ? 'bg-brand text-white shadow-md'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value === 'direct' ? 'Direct message' : 'New group'}
            </button>
          ))}
        </div>

        {mode === 'group' ? (
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Group name"
            aria-label="Group name"
            maxLength={80}
          />
        ) : null}

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            value={search.query}
            onChange={(e) => search.setQuery(e.target.value)}
            placeholder="@username"
            aria-label="Username"
            className="pl-10"
            autoCapitalize="none"
            autoCorrect="off"
          />
          {search.state === 'searching' ? (
            <Loader2 className="absolute top-1/2 right-3.5 size-4 -translate-y-1/2 animate-spin text-muted-foreground" />
          ) : null}
        </div>

        <div className="min-h-14" aria-live="polite">
          {search.result ? (
            <div className="glass flex items-center gap-3 rounded-2xl p-3">
              <UserAvatar
                name={search.result.displayName}
                seed={search.result.id}
                url={search.result.avatarUrl}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{search.result.displayName}</p>
                <p className="truncate text-sm text-muted-foreground">@{search.result.username}</p>
              </div>
              {mode === 'direct' ? (
                <Button
                  size="sm"
                  variant="brand"
                  disabled={startDirect.isPending}
                  onClick={() => begin(search.result!)}
                >
                  Message
                </Button>
              ) : (
                <Button size="sm" variant="brand" onClick={() => addMember(search.result!)}>
                  <UserPlus /> Add
                </Button>
              )}
            </div>
          ) : search.state === 'notFound' ? (
            <p className="px-1 text-sm text-muted-foreground">
              No one with that username. Check the spelling. Usernames must match exactly.
            </p>
          ) : search.state === 'error' ? (
            <p className="px-1 text-sm text-destructive">Search failed. Please try again.</p>
          ) : null}
        </div>

        {mode === 'group' ? (
          <>
            {members.length > 0 ? (
              <ul className="flex flex-wrap gap-2">
                {members.map((m) => (
                  <li
                    key={m.id}
                    className="glass flex items-center gap-1.5 rounded-full py-1 pr-2 pl-1"
                  >
                    <UserAvatar name={m.displayName} seed={m.id} url={m.avatarUrl} size="sm" />
                    <span className="text-sm font-medium">{m.displayName}</span>
                    <button
                      aria-label={`Remove ${m.displayName}`}
                      onClick={() => setMembers(members.filter((x) => x.id !== m.id))}
                      className="rounded-full p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <Button
              variant="brand"
              size="lg"
              disabled={!title.trim() || members.length === 0 || createGroup.isPending}
              onClick={create}
            >
              {createGroup.isPending
                ? 'Creating…'
                : `Create group${members.length ? ` · ${members.length + 1}` : ''}`}
            </Button>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
