'use client';

import { useChatStore } from '@/stores/chat-store';

/** Only appears when something is wrong, so the normal state stays quiet. */
export function ConnectionPill() {
  const connection = useChatStore((s) => s.connection);
  if (connection === 'online') return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2 rounded-full bg-amber-400/15 px-3 py-1 text-xs font-medium text-amber-600 dark:text-amber-300"
    >
      <span className="size-1.5 animate-pulse rounded-full bg-current" />
      {connection === 'connecting' ? 'Connecting…' : 'Reconnecting…'}
    </div>
  );
}
