'use client';

import type { OrderReference } from '@zevora/contracts';
import { Ticket } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { rupees } from './money';
import { TicketDialog } from './ticket-dialog';

/** A purchase, shown in the chat where it was made. */
export function OrderCard({ order }: { order: OrderReference }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={cn(
        'mt-2 flex items-center gap-3 rounded-xl border p-2.5',
        'border-border bg-background/70 text-foreground',
      )}
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
        <Ticket className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{order.title}</p>
        <p className="text-xs text-muted-foreground">
          {order.quantity} × · {rupees(order.amountPaise)}
          {order.refunded ? ' · Refunded' : ''}
        </p>
      </div>
      {order.refunded ? null : (
        <Button size="sm" variant="brand" onClick={() => setOpen(true)}>
          View ticket
        </Button>
      )}
      <TicketDialog orderId={order.id} open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
