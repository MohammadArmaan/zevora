'use client';

import { usePathname } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { ConversationList } from './components/conversation-list';

/** Two panes on desktop; on mobile one pane at a time, chosen by the URL. */
function Panes({ children }: { children: ReactNode }) {
  const inThread = usePathname().startsWith('/app/c/');
  return (
    <div className="flex h-full min-h-0">
      <aside
        className={cn(
          'glass h-full w-full shrink-0 border-r md:block md:w-[380px]',
          inThread && 'hidden',
        )}
      >
        <ConversationList />
      </aside>
      <div className={cn('min-w-0 flex-1', !inThread && 'hidden md:block')}>{children}</div>
    </div>
  );
}

export function ChatLayout({ children }: { children: ReactNode }) {
  return (
    // usePathname is request-time data, so the panes stream in; the page itself stays prerenderable.
    <Suspense fallback={<div className="h-full min-w-0">{children}</div>}>
      <Panes>{children}</Panes>
    </Suspense>
  );
}
