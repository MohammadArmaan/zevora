import type { ReactNode } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { GroupCallOverlay } from '@/features/calls/group-call-overlay';
import { CallOverlay } from '@/features/calls/call-overlay';
import { ChatProvider } from '@/features/chat/chat-provider';

// Always renders `{children}`; each page guards itself with <RequireAuth>.
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <ChatProvider>
      <AppShell>{children}</AppShell>
      <CallOverlay />
      <GroupCallOverlay />
    </ChatProvider>
  );
}
