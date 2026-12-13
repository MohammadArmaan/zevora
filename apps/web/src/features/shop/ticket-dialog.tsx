'use client';

import type { OrderDto } from '@zevora/contracts';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { rupees, when } from './money';
import { orderKey, ordersApi } from './orders';

function Qr({ code }: { code: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let live = true;
    QRCode.toDataURL(code, { margin: 1, width: 240, errorCorrectionLevel: 'M' })
      .then((url) => live && setSrc(url))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [code]);
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="Ticket QR code" className="size-44 rounded-xl bg-white p-2" />
  ) : (
    <Skeleton className="size-44 rounded-xl" />
  );
}

/** The tickets for an order, each with a code to scan at the door. */
export function TicketDialog({
  orderId,
  open,
  onClose,
  initial,
}: {
  orderId: string;
  open: boolean;
  onClose: () => void;
  initial?: OrderDto;
}) {
  const order = useQuery({
    queryKey: orderKey(orderId),
    queryFn: () => ordersApi.get(orderId),
    enabled: open,
    ...(initial ? { initialData: initial } : {}),
  });
  const data = order.data;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{data?.title ?? 'Your ticket'}</DialogTitle>
          <DialogDescription>
            {data
              ? [
                  `${data.quantity} × ${rupees(data.amountPaise / data.quantity)}`,
                  data.startsAt ? when(data.startsAt) : '',
                  data.venue,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'Loading…'}
          </DialogDescription>
        </DialogHeader>
        {order.isError ? (
          <p className="text-sm text-destructive">Could not load this ticket. Try again.</p>
        ) : data && data.status !== 'PAID' ? (
          <p className="text-sm text-muted-foreground">
            {data.status === 'REFUNDED' ? 'This order was refunded.' : 'This order has no ticket.'}
          </p>
        ) : (
          <ul className="grid gap-4">
            {(data?.tickets ?? []).map((ticket, i) => (
              <li
                key={ticket.code}
                className="glass grid justify-items-center gap-2 rounded-2xl p-4"
              >
                <p className="flex items-center gap-2 text-sm font-semibold">
                  Ticket {i + 1} of {data?.tickets.length}
                  {ticket.checkedIn ? <Badge variant="secondary">Used</Badge> : null}
                </p>
                <Qr code={ticket.code} />
                <p className="font-mono text-xs tracking-wider text-muted-foreground">
                  {ticket.code}
                </p>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
