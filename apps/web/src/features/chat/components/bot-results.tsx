'use client';

import type { BotCard } from '@zevora/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api/errors';
import { botsApi } from '../bots';
import { UserAvatar } from './user-avatar';

/** Bots matching what is typed (part of a name or handle), debounced. */
export function useBotSearch(query: string, enabled: boolean) {
  const typed = query.trim().replace(/^@/, '').toLowerCase().slice(0, 40);
  const [q, setQ] = useState(typed);
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed), 350);
    return () => clearTimeout(timer);
  }, [typed]);
  const active = enabled && typed.length >= 3;
  const result = useQuery({
    queryKey: ['bot-search', q],
    queryFn: () => botsApi.search(q),
    enabled: active && q.length >= 3,
    retry: false,
  });
  return {
    // Only answers for what is in the box now.
    items: active && q === typed ? (result.data?.items ?? []) : [],
    isFetching: active && (q !== typed || result.isFetching),
  };
}

export function BotResults({
  bots,
  onOpened,
}: {
  bots: BotCard[];
  onOpened: (conversationId: string) => void;
}) {
  const open = (id: string) =>
    botsApi.openChat(id).then(
      (conversation) => onOpened(conversation.id),
      (error: unknown) => toast.error(errorMessage(error)),
    );

  return bots.map((bot) => (
    <div key={bot.id} className="glass mb-2 flex items-center gap-3 rounded-2xl p-3">
      <UserAvatar name={bot.name} seed={bot.id} emoji={bot.emoji} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{bot.name}</p>
        <p className="truncate text-sm text-muted-foreground">Bot · @{bot.handle}</p>
      </div>
      <Button size="sm" variant="brand" onClick={() => void open(bot.id)}>
        Message
      </Button>
    </div>
  ));
}
