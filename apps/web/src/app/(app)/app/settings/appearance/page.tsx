'use client';

import { RequireAuth } from '@/features/auth/guards';
import { AppearancePanel } from '@/features/settings/preference-panels';

export default function Page() {
  return (
    <RequireAuth>
      <div className="grid max-w-2xl gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Appearance</h1>
          <p className="text-muted-foreground">Make Zevora look the way you like.</p>
        </div>
        <AppearancePanel />
      </div>
    </RequireAuth>
  );
}
