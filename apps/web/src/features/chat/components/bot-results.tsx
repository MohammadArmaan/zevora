'use client';

import { ASSISTANT_ID, ASSISTANT_NAME, type BotCard } from '@zevora/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api/errors';
import { aiApi } from '../ai';
import { botsApi } from '../bots';
import { UserAvatar } from './user-avatar';

/** Zevora AI is built in rather than stored, so the server's bot search never returns it. */
const ASSISTANT: BotCard = {
  id: ASSISTANT_ID,
  name: ASSISTANT_NAME,
  handle: 'zevora',
  emoji: '✨',
  about: 'Your private chat with Zevora AI',
};

/** True for any start of "zevora ai", however it is spaced: "zev", "@zevora", "Zevora AI". */
export function matchesAssistant(query: string) {
  const typed = query.toLowerCase().replace(/[\s_@]/g, '');
  return typed.length >= 3 && 'zevoraai'.startsWith(typed);
}

export const isAssistantChat = (bot: BotCard | null) => bot?.id === ASSISTANT.id;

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
  // Only answers for what is in the box now.
  const found = active && q === typed ? (result.data?.items ?? []) : [];
  return {
    items: enabled && matchesAssistant(query) ? [ASSISTANT, ...found] : found,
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
  const open = (bot: BotCard) =>
    (isAssistantChat(bot) ? aiApi.openChat() : botsApi.openChat(bot.id)).then(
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
      <Button size="sm" variant="brand" onClick={() => void open(bot)}>
        Message
      </Button>
    </div>
  ));
}
