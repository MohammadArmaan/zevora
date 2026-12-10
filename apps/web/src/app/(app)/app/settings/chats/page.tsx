'use client';

import { RequireAuth } from '@/features/auth/guards';
import { BlockedPeople } from '@/features/settings/blocked-people';
import { ChatsPanel } from '@/features/settings/preference-panels';

export default function Page() {
  return (
    <RequireAuth>
      <div className="grid max-w-2xl gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Chats</h1>
          <p className="text-muted-foreground">How the message box and chats behave.</p>
        </div>
        <ChatsPanel />
        <BlockedPeople />
      </div>
    </RequireAuth>
  );
}
