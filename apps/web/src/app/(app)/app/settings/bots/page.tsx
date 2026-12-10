'use client';

import { RequireAuth } from '@/features/auth/guards';
import { BotsPanel } from '@/features/settings/bots-panel';

export default function Page() {
  return (
    <RequireAuth>
      <div className="grid max-w-2xl gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Bots</h1>
          <p className="text-muted-foreground">
            Design a helper for one job, then add it to your chats and tune it for each one. You can
            also have your messages answered while you are busy. Bots can’t send on a schedule or do
            things outside the chat yet.
          </p>
        </div>
        <BotsPanel />
      </div>
    </RequireAuth>
  );
}
