'use client';

import { RequireAuth } from '@/features/auth/guards';
import { OrganizationPanel } from '@/features/organizations/organization-panel';

export default function Page() {
  return (
    <RequireAuth>
      <div className="grid gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Organisation</h1>
          <p className="text-muted-foreground">Your team, and who is in it.</p>
        </div>
        <OrganizationPanel />
      </div>
    </RequireAuth>
  );
}
