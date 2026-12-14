'use client';

import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { CheckInResultDto, SellerOrderDto } from '@zevora/contracts';
import { Camera, CheckCircle2, Download, Loader2, TriangleAlert, XCircle } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { canScan, DoorScanner } from './door-scanner';
import { rupees, when } from './money';
import { salesApi, salesKey } from './sales';

const failed = (error: unknown) => toast.error(errorMessage(error));

type Outcome = { kind: 'ok' | 'already'; ticket: CheckInResultDto } | { kind: 'bad'; text: string };

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="glass rounded-2xl p-4">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className="mt-1 font-display text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

/** The door: type, paste or scan a ticket code and see at once whether to let them in. */
function Door() {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [scanning, setScanning] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const check = useMutation({
    mutationFn: (value: string) => salesApi.checkIn(value),
    onSuccess: (ticket) => {
      setOutcome({ kind: ticket.result, ticket });
      setCode('');
      void queryClient.invalidateQueries({ queryKey: salesKey });
    },
    onError: (error) => setOutcome({ kind: 'bad', text: errorMessage(error) }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (code.trim().length >= 4) check.mutate(code.trim());
  };

  return (
    <section className="glass grid gap-3 rounded-3xl p-5">
      <h2 className="text-lg font-semibold">Check in</h2>
      <form onSubmit={submit} className="flex gap-2">
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Ticket code"
          aria-label="Ticket code"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
        <Button type="submit" variant="brand" disabled={check.isPending || code.trim().length < 4}>
          {check.isPending ? <Loader2 className="animate-spin" /> : null} Check in
        </Button>
      </form>
      {canScan() ? (
        <>
          <Button
            type="button"
            variant="ghost"
            className="justify-self-start"
            onClick={() => setScanning((v) => !v)}
          >
            <Camera /> {scanning ? 'Stop camera' : 'Scan with camera'}
          </Button>
          {scanning ? <DoorScanner onCode={(value) => check.mutate(value)} /> : null}
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          This browser cannot scan with the camera. Open this page in Chrome on your phone to scan,
          or type the code.
        </p>
      )}
      {outcome ? (
        <div
          role="status"
          className={cn(
            'flex items-start gap-3 rounded-2xl p-4',
            outcome.kind === 'ok' && 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
            outcome.kind === 'already' && 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
            outcome.kind === 'bad' && 'bg-destructive/15 text-destructive',
          )}
        >
          {outcome.kind === 'ok' ? (
            <CheckCircle2 className="mt-0.5 size-5 shrink-0" />
          ) : outcome.kind === 'already' ? (
            <TriangleAlert className="mt-0.5 size-5 shrink-0" />
          ) : (
            <XCircle className="mt-0.5 size-5 shrink-0" />
          )}
          <div className="min-w-0">
            {outcome.kind === 'bad' ? (
              <p className="font-semibold">{outcome.text}</p>
            ) : (
              <>
                <p className="font-semibold">
                  {outcome.kind === 'ok' ? 'Let them in' : 'Already used'} ·{' '}
                  {outcome.ticket.buyerName}
                </p>
                <p className="text-sm">
                  {outcome.ticket.title} · ticket {outcome.ticket.number} of {outcome.ticket.of}
                  {outcome.kind === 'already' ? ` · used ${when(outcome.ticket.usedAt)}` : ''}
                </p>
              </>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function OrderRow({ order }: { order: SellerOrderDto }) {
  const queryClient = useQueryClient();
  const refund = useMutation({
    mutationFn: () => salesApi.refund(order.id),
    onSuccess: async () => {
      toast.success('Refunded. The money is on its way back to the buyer.');
      await queryClient.invalidateQueries({ queryKey: salesKey });
    },
    onError: failed,
  });
  const refunded = order.status === 'REFUNDED';

  return (
    <li className="glass flex flex-wrap items-start gap-3 rounded-2xl p-4">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          {order.title}
          {refunded ? <Badge variant="secondary">Refunded</Badge> : null}
        </p>
        <p className="text-sm text-muted-foreground">
          {order.buyer.name}
          {order.buyer.username ? ` (@${order.buyer.username})` : ''} · {order.quantity} ×{' '}
          {rupees(order.amountPaise / order.quantity)} = {rupees(order.amountPaise)}
        </p>
        <p className="text-xs text-muted-foreground">
          {when(order.paidAt ?? order.createdAt)}
          {refunded ? '' : ` · ${order.ticketsUsed} of ${order.quantity} used`}
        </p>
      </div>
      {refunded ? null : (
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive"
          disabled={refund.isPending || order.ticketsUsed > 0}
          title={order.ticketsUsed > 0 ? 'Some tickets were already used' : undefined}
          onClick={() => {
            if (
              window.confirm(
                `Refund ${rupees(order.amountPaise)} to ${order.buyer.name}? Their ticket stops working and the stock goes back on sale.`,
              )
            ) {
              refund.mutate();
            }
          }}
        >
          {refund.isPending ? <Loader2 className="animate-spin" /> : null} Refund
        </Button>
      )}
    </li>
  );
}

export function SalesPanel() {
  const sales = useInfiniteQuery({
    queryKey: salesKey,
    queryFn: ({ pageParam }) => salesApi.page(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const exporting = useMutation({ mutationFn: salesApi.download, onError: failed });

  if (sales.error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{errorMessage(sales.error)}</AlertDescription>
      </Alert>
    );
  }
  if (!sales.data) return <Skeleton className="h-64 rounded-3xl" />;
  const summary = sales.data.pages[0]!.summary;
  const items = sales.data.pages.flatMap((page) => page.items);

  return (
    <div className="grid gap-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Revenue" value={rupees(summary.revenuePaise)} />
        <Stat label="Orders" value={String(summary.paidOrders)} />
        <Stat label="Tickets sold" value={String(summary.ticketsSold)} />
        <Stat label="Checked in" value={`${summary.ticketsUsed} / ${summary.ticketsSold}`} />
      </div>
      {summary.refundedPaise > 0 ? (
        <p className="-mt-3 text-sm text-muted-foreground">
          {rupees(summary.refundedPaise)} refunded so far. Money goes to your Razorpay account;
          Zevora never holds it.
        </p>
      ) : null}

      <Door />

      <section className="grid gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Orders</h2>
          <Button
            variant="ghost"
            size="sm"
            disabled={exporting.isPending || items.length === 0}
            onClick={() => exporting.mutate()}
          >
            {exporting.isPending ? <Loader2 className="animate-spin" /> : <Download />} Export CSV
          </Button>
        </div>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No sales yet. Publish a bot with a listing and share its handle.
          </p>
        ) : (
          <ul className="grid gap-2">
            {items.map((order) => (
              <OrderRow key={order.id} order={order} />
            ))}
          </ul>
        )}
        {sales.hasNextPage ? (
          <Button
            variant="ghost"
            className="justify-self-center"
            disabled={sales.isFetchingNextPage}
            onClick={() => void sales.fetchNextPage()}
          >
            {sales.isFetchingNextPage ? <Loader2 className="animate-spin" /> : null} Show more
          </Button>
        ) : null}
      </section>
    </div>
  );
}
