'use client';

import { RequireAuth } from '@/features/auth/guards';
import { SalesPanel } from '@/features/shop/sales-panel';

export default function Page() {
  return (
    <RequireAuth>
      <div className="grid max-w-2xl gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Sales</h1>
          <p className="text-muted-foreground">
            Orders from your bots, check-in at the door, refunds and export.
          </p>
        </div>
        <SalesPanel />
      </div>
    </RequireAuth>
  );
}
