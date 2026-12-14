'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listingInputSchema,
  sellerKeysInputSchema,
  type BotDto,
  type ListingDto,
  type ShopDto,
} from '@zevora/contracts';
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { botKeys, botsApi } from '@/features/chat/bots';
import { PublishButton } from '@/features/chat/components/publish-button';
import { errorMessage } from '@/lib/api/errors';
import { shopApi, shopKey } from './api';

const failed = (error: unknown) => toast.error(errorMessage(error));
const rupees = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);

export function SellingPanel() {
  const shop = useQuery({ queryKey: shopKey, queryFn: shopApi.get });

  if (shop.error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{errorMessage(shop.error)}</AlertDescription>
      </Alert>
    );
  }
  if (!shop.data) return <Skeleton className="h-64 rounded-3xl" />;
  const data = shop.data;

  return (
    <div className="grid gap-6">
      <Alert>
        <AlertDescription>
          Buyers pay you directly through your Razorpay account. Publish the bot so people can find
          it, then follow orders and check tickets in under{' '}
          <Link href="/app/settings/sales" className="font-semibold text-primary underline">
            Sales
          </Link>
          .
        </AlertDescription>
      </Alert>
      {data.allowedBots === 0 ? (
        <section className="glass grid justify-items-start gap-3 rounded-3xl p-5">
          <p>Selling through a bot is part of the Business Bots plan.</p>
          <Button asChild variant="brand">
            <Link href="/app/settings/billing">See plans</Link>
          </Button>
        </section>
      ) : null}
      {data.allowedBots > 0 || data.account ? <Account data={data} /> : null}
      {data.allowedBots > 0 || data.listings.length > 0 ? <Listings data={data} /> : null}
    </div>
  );
}

function Account({ data }: { data: ShopDto }) {
  const queryClient = useQueryClient();
  const [keyId, setKeyId] = useState('');
  const [keySecret, setKeySecret] = useState('');
  const [problem, setProblem] = useState('');
  const refresh = () => queryClient.invalidateQueries({ queryKey: shopKey });
  const connect = useMutation({
    mutationFn: shopApi.connect,
    onSuccess: async () => {
      setKeyId('');
      setKeySecret('');
      await refresh();
      toast.success('Razorpay connected');
    },
    onError: (error) => setProblem(errorMessage(error)),
  });
  const disconnect = useMutation({
    mutationFn: shopApi.disconnect,
    onSuccess: refresh,
    onError: failed,
  });

  return (
    <section className="glass grid gap-3 rounded-3xl p-5">
      <h2 className="font-semibold">Where your money goes</h2>
      <p className="text-sm text-muted-foreground">
        Customers pay your own Razorpay account directly. Zevora never holds your money.
      </p>
      {data.account ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm">
            <code>{data.account.keyId}</code>
            <Badge variant="secondary">{data.account.live ? 'Live' : 'Test mode'}</Badge>
          </p>
          <Button
            variant="ghost"
            size="sm"
            disabled={disconnect.isPending}
            onClick={() => window.confirm('Disconnect Razorpay?') && disconnect.mutate()}
          >
            Disconnect
          </Button>
        </div>
      ) : !data.configured ? (
        <p className="text-sm">Selling is not set up on this server yet.</p>
      ) : (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = sellerKeysInputSchema.safeParse({ keyId, keySecret });
            if (!parsed.success) return setProblem(parsed.error.issues[0]!.message);
            setProblem('');
            connect.mutate(parsed.data);
          }}
        >
          <Field id="seller-key" label="Razorpay key ID">
            <Input
              id="seller-key"
              value={keyId}
              placeholder="rzp_test_…"
              autoComplete="off"
              onChange={(e) => setKeyId(e.target.value)}
            />
          </Field>
          <Field id="seller-secret" label="Razorpay key secret">
            <Input
              id="seller-secret"
              type="password"
              value={keySecret}
              autoComplete="off"
              onChange={(e) => setKeySecret(e.target.value)}
            />
          </Field>
          <p className="text-xs text-muted-foreground">
            From Razorpay → Account &amp; Settings → API keys. The secret is stored encrypted and
            never shown again.
          </p>
          {problem ? <p className="text-sm text-destructive">{problem}</p> : null}
          <Button type="submit" variant="brand" disabled={connect.isPending}>
            {connect.isPending ? <Loader2 className="animate-spin" /> : null}
            Connect
          </Button>
        </form>
      )}
    </section>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function Listings({ data }: { data: ShopDto }) {
  const queryClient = useQueryClient();
  const bots = useQuery({ queryKey: botKeys, queryFn: botsApi.list });
  /** `null`: the form is closed. `{}`: a new listing. */
  const [editing, setEditing] = useState<Partial<ListingDto> | null>(null);
  const remove = useMutation({
    mutationFn: shopApi.remove,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: shopKey }),
    onError: failed,
  });
  const botOf = (id: string) => bots.data?.items.find((b) => b.id === id);
  const canAdd = data.allowedBots > 0;

  return (
    <section className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Listings</h2>
        {canAdd && !editing && bots.data?.items.length ? (
          <Button variant="brand" size="sm" onClick={() => setEditing({})}>
            <Plus /> New listing
          </Button>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">
        Your plan lets {data.allowedBots} of your bots sell.
      </p>
      {bots.data?.items.length === 0 ? (
        <p className="text-sm">
          <Link href="/app/settings/bots" className="font-semibold text-primary underline">
            Create a bot
          </Link>{' '}
          first, then add what it sells.
        </p>
      ) : null}
      {editing && bots.data?.items.length ? (
        <ListingForm
          key={editing.id ?? 'new'}
          initial={editing}
          bots={bots.data.items}
          onDone={() => setEditing(null)}
        />
      ) : null}
      <ul className="grid gap-2">
        {data.listings.map((item) => (
          <li key={item.id} className="glass flex items-start gap-3 rounded-2xl p-4">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {item.title}
                {item.active ? null : <Badge variant="secondary">Hidden</Badge>}
              </p>
              <p className="text-sm text-muted-foreground">
                {rupees(item.pricePaise)} · {item.quantity} available
                {item.startsAt
                  ? ` · ${new Date(item.startsAt).toLocaleString(undefined, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}`
                  : ''}
                {item.venue ? ` · ${item.venue}` : ''}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs text-muted-foreground">
                  {botOf(item.botId)?.emoji} {botOf(item.botId)?.name}
                  {botOf(item.botId)?.published === false
                    ? ' · private, buyers cannot find it'
                    : ''}
                </p>
                {botOf(item.botId) ? <PublishButton bot={botOf(item.botId)!} /> : null}
              </div>
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit ${item.title}`}
              onClick={() => setEditing(item)}
            >
              <Pencil />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete ${item.title}`}
              onClick={() => window.confirm(`Delete “${item.title}”?`) && remove.mutate(item.id)}
            >
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** `datetime-local` wants local time without a zone. */
const toLocal = (iso: string | null | undefined) => {
  if (!iso) return '';
  const date = new Date(iso);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function ListingForm({
  initial,
  bots,
  onDone,
}: {
  initial: Partial<ListingDto>;
  bots: BotDto[];
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState({
    botId: initial.botId ?? bots[0]!.id,
    title: initial.title ?? '',
    price: initial.pricePaise ? String(initial.pricePaise / 100) : '',
    quantity: String(initial.quantity ?? ''),
    startsAt: toLocal(initial.startsAt),
    venue: initial.venue ?? '',
    details: initial.details ?? '',
    active: initial.active ?? true,
  });
  const [problem, setProblem] = useState('');
  const save = useMutation({
    mutationFn: (input: Parameters<typeof shopApi.save>[0]) => shopApi.save(input, initial.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: shopKey });
      onDone();
    },
    onError: (error) => setProblem(errorMessage(error)),
  });
  const field = (key: 'title' | 'price' | 'quantity' | 'startsAt' | 'venue' | 'details') => ({
    id: `listing-${key}`,
    value: value[key],
    onChange: (e: { target: { value: string } }) => setValue({ ...value, [key]: e.target.value }),
  });

  return (
    <form
      className="glass grid gap-3 rounded-3xl p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const parsed = listingInputSchema.safeParse({
          ...value,
          pricePaise: Math.round(Number(value.price) * 100),
          quantity: Number(value.quantity),
          startsAt: value.startsAt ? new Date(value.startsAt).toISOString() : null,
        });
        if (!parsed.success) return setProblem(parsed.error.issues[0]!.message);
        setProblem('');
        save.mutate(parsed.data);
      }}
    >
      <Field id="listing-bot" label="Sold by">
        <select
          id="listing-bot"
          value={value.botId}
          onChange={(e) => setValue({ ...value, botId: e.target.value })}
          className="h-11 rounded-xl border border-input bg-background px-3 text-base md:text-sm"
        >
          {bots.map((bot) => (
            <option key={bot.id} value={bot.id}>
              {bot.emoji} {bot.name}
            </option>
          ))}
        </select>
      </Field>
      <Field id="listing-title" label="What you are selling">
        <Input {...field('title')} maxLength={80} placeholder="Evening show, 7 pm" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field id="listing-price" label="Price (₹)">
          <Input {...field('price')} type="number" min="1" step="0.01" inputMode="decimal" />
        </Field>
        <Field id="listing-quantity" label="How many">
          <Input {...field('quantity')} type="number" min="1" step="1" inputMode="numeric" />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="listing-startsAt" label="Date and time (optional)">
          <Input {...field('startsAt')} type="datetime-local" />
        </Field>
        <Field id="listing-venue" label="Place (optional)">
          <Input {...field('venue')} maxLength={120} />
        </Field>
      </div>
      <Field id="listing-details" label="Details (optional)">
        <Textarea {...field('details')} maxLength={500} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={value.active}
          onChange={(e) => setValue({ ...value, active: e.target.checked })}
        />
        On sale
      </label>
      {problem ? <p className="text-sm text-destructive">{problem}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" variant="brand" disabled={save.isPending}>
          {save.isPending ? <Loader2 className="animate-spin" /> : null}
          Save listing
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
