import type { ReactNode } from 'react';
import { ChatLayout } from '@/features/chat/chat-layout';

// Always renders `{children}`; each page guards itself with <RequireAuth>.
export default function Layout({ children }: { children: ReactNode }) {
  return <ChatLayout>{children}</ChatLayout>;
}
