'use client';

import { RequireAuth } from '@/features/auth/guards';
import { NotificationsPanel } from '@/features/settings/preference-panels';

export default function Page() {
  return (
    <RequireAuth>
      <div className="grid max-w-2xl gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Notifications</h1>
          <p className="text-muted-foreground">Choose how Zevora gets your attention.</p>
        </div>
        <NotificationsPanel />
      </div>
    </RequireAuth>
  );
}
