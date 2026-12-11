import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { GroupCallOverlay } from '@/features/calls/group-call-overlay';
import { CallOverlay } from '@/features/calls/call-overlay';
import { ChatProvider } from '@/features/chat/chat-provider';

// Always renders `{children}`; each page guards itself with <RequireAuth>.
// Everything behind sign-in stays out of search results.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <ChatProvider>
      <AppShell>{children}</AppShell>
      <CallOverlay />
      <GroupCallOverlay />
    </ChatProvider>
  );
}
