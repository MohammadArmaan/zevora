'use client';

import { useParams } from 'next/navigation';
import { RequireAuth } from '@/features/auth/guards';
import { ChatThread } from '@/features/chat/components/chat-thread';

function Thread() {
  const { id } = useParams<{ id: string }>();
  return <ChatThread key={id} conversationId={id} />;
}

export default function Page() {
  return (
    <RequireAuth>
      <Thread />
    </RequireAuth>
  );
}
