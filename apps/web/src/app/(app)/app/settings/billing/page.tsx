'use client';

import { RequireAuth } from '@/features/auth/guards';
import { BillingPanel } from '@/features/billing/billing-panel';

export default function Page() {
  return (
    <RequireAuth>
      <div className="grid gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Plan and billing</h1>
          <p className="text-muted-foreground">What you can do, and what you pay for it.</p>
        </div>
        <BillingPanel />
      </div>
    </RequireAuth>
  );
}
