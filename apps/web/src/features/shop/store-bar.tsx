'use client';

import type { StoreItem } from '@zevora/contracts';
import { MAX_PER_ORDER, type ConversationDto, type OrderDto } from '@zevora/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Minus, Plus, ShoppingBag } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { errorMessage } from '@/lib/api/errors';
import { rupees, when } from './money';
import { ordersApi, storeKey } from './orders';
import { payForOrder } from './pay';
import { TicketDialog } from './ticket-dialog';

function Row({
  item,
  busy,
  onBuy,
}: {
  item: StoreItem;
  busy: boolean;
  onBuy: (item: StoreItem, quantity: number) => void;
}) {
  const [quantity, setQuantity] = useState(1);
  const max = Math.min(item.quantity, MAX_PER_ORDER);
  const count = Math.min(quantity, max);
  return (
    <li className="glass grid gap-3 rounded-2xl p-4">
      <div>
        <p className="font-semibold">{item.title}</p>
        <p className="text-sm text-muted-foreground">
          {rupees(item.pricePaise)} · {item.quantity} left
          {item.startsAt ? ` · ${when(item.startsAt)}` : ''}
          {item.venue ? ` · ${item.venue}` : ''}
        </p>
        {item.details ? <p className="mt-1 text-sm">{item.details}</p> : null}
      </div>
      <div className="flex items-center justify-between gap-3">
        <div
          className="flex items-center gap-1"
          role="group"
          aria-label={`Quantity for ${item.title}`}
        >
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Fewer"
            disabled={count <= 1}
            onClick={() => setQuantity(count - 1)}
          >
            <Minus />
          </Button>
          <span className="w-6 text-center font-semibold tabular-nums">{count}</span>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="More"
            disabled={count >= max}
            onClick={() => setQuantity(count + 1)}
          >
            <Plus />
          </Button>
        </div>
        <Button variant="brand" size="sm" disabled={busy} onClick={() => onBuy(item, count)}>
          {busy ? <Loader2 className="animate-spin" /> : null} Buy ·{' '}
          {rupees(item.pricePaise * count)}
        </Button>
      </div>
    </li>
  );
}

/** Under a seller's bot chat: what it has on sale, and the way to buy it. */
export function StoreBar({ conversation }: { conversation: ConversationDto }) {
  const botId = conversation.botChat?.id;
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [bought, setBought] = useState<OrderDto>();
  const store = useQuery({
    queryKey: storeKey(botId ?? ''),
    queryFn: () => ordersApi.store(botId!),
    enabled: !!botId,
    staleTime: 0,
    retry: false,
  });

  const buy = useMutation({
    mutationFn: async ({ item, quantity }: { item: StoreItem; quantity: number }) => {
      const checkout = await ordersApi.create({
        listingId: item.id,
        conversationId: conversation.id,
        quantity,
      });
      const proof = await payForOrder(checkout);
      if (!proof) {
        await ordersApi.cancel(checkout.order.id);
        return undefined;
      }
      return ordersApi.confirm(checkout.order.id, proof);
    },
    onSuccess: (order) => {
      if (!order) return;
      if (order.status === 'PAID') {
        setOpen(false);
        setBought(order);
      } else {
        toast.error('It sold out while you were paying. Your money is being refunded.');
      }
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => queryClient.invalidateQueries({ queryKey: storeKey(botId ?? '') }),
  });

  if (!store.data?.buyable || store.data.items.length === 0) return null;
  const { items } = store.data;

  return (
    <>
      <div className="flex items-center gap-3 border-t bg-primary/5 px-4 py-2 text-sm">
        <ShoppingBag className="size-4 shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate font-medium">
          {items.length} on sale · from {rupees(Math.min(...items.map((i) => i.pricePaise)))}
        </span>
        <Button size="sm" variant="brand" onClick={() => setOpen(true)}>
          Browse and buy
        </Button>
      </div>

      <Dialog open={open} onOpenChange={(next) => !buy.isPending && setOpen(next)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{conversation.botChat?.name}</DialogTitle>
            <DialogDescription>
              Stock is held for you while you pay. Money goes straight to the seller.
            </DialogDescription>
          </DialogHeader>
          <ul className="grid gap-3">
            {items.map((item) => (
              <Row
                key={item.id}
                item={item}
                busy={buy.isPending}
                onBuy={(picked, quantity) => buy.mutate({ item: picked, quantity })}
              />
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      {bought ? (
        <TicketDialog
          orderId={bought.id}
          open
          initial={bought}
          onClose={() => setBought(undefined)}
        />
      ) : null}
    </>
  );
}
