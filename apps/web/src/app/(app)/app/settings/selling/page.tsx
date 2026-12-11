'use client';

import { RequireAuth } from '@/features/auth/guards';
import { SellingPanel } from '@/features/shop/selling-panel';

export default function Page() {
  return (
    <RequireAuth>
      <div className="grid max-w-2xl gap-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Selling</h1>
          <p className="text-muted-foreground">Sell tickets, slots or items through your bots.</p>
        </div>
        <SellingPanel />
      </div>
    </RequireAuth>
  );
}
