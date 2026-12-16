'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BillingInterval, BillingOverview, PlanDto, PlanKey } from '@zevora/contracts';
import { Check, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { billingApi, billingKey } from './api';
import { openCheckout } from './checkout';

const rupees = (paise: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: paise % 100 ? 2 : 0,
  }).format(paise / 100);

const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });

/** What each plan lists. Things not built yet say so, so nobody pays expecting them. */
function features({ limits }: PlanDto): { label: string; soon?: boolean }[] {
  const n = (value: number) => value.toLocaleString('en-IN');
  return [
    { label: `${n(limits.aiRequestsPerDay)} AI requests a day` },
    { label: `Group calls up to ${limits.groupCallSize} people` },
    ...(limits.businessBots
      ? [
          { label: `${limits.businessBots} business bots`, soon: true },
          { label: `${n(limits.ordersPerMonth)} orders a month`, soon: true },
          { label: `${n(limits.promoMessagesPerMonth)} promotion messages a month`, soon: true },
        ]
      : []),
    ...(limits.whiteboard
      ? [
          { label: 'Your organisation, with a group for everyone and more of your own' },
          { label: 'Live team whiteboards' },
        ]
      : []),
    ...(limits.codeRunsPerMonth
      ? [
          {
            label: `Shared code editor, ${limits.codeRunsPerMonth.toLocaleString()} server runs a month`,
          },
        ]
      : []),
  ];
}

export function BillingPanel() {
  const queryClient = useQueryClient();
  const [interval, setInterval] = useState<BillingInterval>('monthly');
  /** Paid for, and waiting for the payment provider to confirm it to our server. */
  const [awaiting, setAwaiting] = useState<{ plan: PlanKey; since: number } | null>(null);

  const { data, error } = useQuery({
    queryKey: billingKey,
    queryFn: billingApi.overview,
    refetchInterval: (query) =>
      awaiting &&
      query.state.data?.currentPlan !== awaiting.plan &&
      query.state.dataUpdatedAt - awaiting.since < 120_000
        ? 3_000
        : false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: billingKey });

  const buy = useMutation({
    mutationFn: async (planKey: Exclude<PlanKey, 'free'>) => {
      const result = await openCheckout(await billingApi.subscribe({ planKey, interval }));
      if (!result) return;
      await billingApi.verify(result);
      setAwaiting({ plan: planKey, since: Date.now() });
    },
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });
  const cancel = useMutation({
    mutationFn: billingApi.cancel,
    onSuccess: async () => {
      await refresh();
      toast.success('Your plan will not renew.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{errorMessage(error)}</AlertDescription>
      </Alert>
    );
  }
  if (!data) return <Skeleton className="h-96 rounded-3xl" />;

  const waiting = awaiting && data.currentPlan !== awaiting.plan;
  // Prices can be changed in the database; only claim the discount while it is real.
  const discounted = data.plans.every(
    (p) => p.yearlyPaise === Math.round(p.monthlyPaise * 12 * 0.9),
  );
  const currentIndex = data.plans.findIndex((p) => p.key === data.currentPlan);

  return (
    <div className="grid gap-6">
      {waiting && (
        <Alert>
          <AlertDescription className="flex items-center gap-2">
            <Loader2 className="size-4 animate-spin" />
            Payment received. Your plan switches on as soon as Razorpay confirms it, usually within
            a minute.
          </AlertDescription>
        </Alert>
      )}
      <CurrentPlan
        data={data}
        cancelling={cancel.isPending}
        onCancel={() => {
          if (window.confirm('Stop renewing this plan? You keep it until the paid period ends.')) {
            cancel.mutate();
          }
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Plans</h2>
        <div className="glass flex gap-1 rounded-full p-1" role="group" aria-label="Billing period">
          {(['monthly', 'yearly'] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={interval === value}
              onClick={() => setInterval(value)}
              className={cn(
                'rounded-full px-4 py-1.5 text-sm font-medium transition-colors',
                interval === value
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value === 'monthly' ? 'Monthly' : discounted ? 'Yearly · 10% off' : 'Yearly'}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {data.plans.map((plan, index) => {
          const current = plan.key === data.currentPlan;
          const key = plan.key;
          return (
            <section
              key={plan.key}
              aria-label={plan.name}
              className={cn(
                'glass flex flex-col gap-4 rounded-3xl p-5 outline-transparent',
                current && 'outline-2 outline-primary outline-solid',
              )}
            >
              <div className="grid gap-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold">{plan.name}</h3>
                  {current && <Badge>Current</Badge>}
                </div>
                <p className="text-sm text-muted-foreground">{plan.tagline}</p>
              </div>
              <p>
                <span className="text-3xl font-semibold tracking-tight">
                  {rupees(interval === 'monthly' ? plan.monthlyPaise : plan.yearlyPaise)}
                </span>
                {plan.monthlyPaise > 0 && (
                  <span className="text-sm text-muted-foreground">
                    {interval === 'monthly' ? ' / month' : ' / year'}
                  </span>
                )}
              </p>
              <ul className="grid gap-2 text-sm">
                {features(plan).map((feature) => (
                  <li key={feature.label} className="flex items-start gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                    <span>
                      {feature.label}
                      {feature.soon && (
                        <Badge variant="secondary" className="ml-1.5">
                          Soon
                        </Badge>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              {key !== 'free' && index > currentIndex && (
                <Button
                  className="mt-auto"
                  disabled={!data.configured || buy.isPending}
                  onClick={() => buy.mutate(key)}
                >
                  {buy.isPending && buy.variables === key && <Loader2 className="animate-spin" />}
                  {data.currentPlan === 'free' ? 'Choose' : 'Upgrade to'} {plan.name}
                </Button>
              )}
            </section>
          );
        })}
      </div>
      <p className="text-sm text-muted-foreground">
        {data.configured
          ? 'Upgrading starts the new plan today at full price and ends the old one. To move to a smaller plan, cancel and choose again once the paid period ends.'
          : 'Paid plans are not available yet.'}
      </p>

      {data.payments.length > 0 && <Payments payments={data.payments} />}
    </div>
  );
}

function CurrentPlan({
  data,
  cancelling,
  onCancel,
}: {
  data: BillingOverview;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const plan = data.plans.find((p) => p.key === data.currentPlan)!;
  const { subscription } = data;
  const allowed = data.usage.aiRequestsPerDay;
  const used = Math.min(data.usage.aiRequestsToday, allowed);
  const until = subscription?.accessUntil && date(subscription.accessUntil);

  return (
    <section className="glass grid gap-4 rounded-3xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <p className="text-sm text-muted-foreground">Your plan</p>
          <p className="text-xl font-semibold">{plan.name}</p>
          {subscription && until && (
            <p className="text-sm text-muted-foreground">
              {subscription.status === 'active' && `Renews ${subscription.interval} on ${until}`}
              {subscription.status === 'cancelling' && `Ends on ${until} and will not renew`}
              {subscription.status === 'past_due' &&
                `The last payment failed. Your plan stays until ${until} while it is retried.`}
            </p>
          )}
        </div>
        {subscription && subscription.status !== 'cancelling' && (
          <Button variant="ghost" size="sm" disabled={cancelling} onClick={onCancel}>
            {cancelling && <Loader2 className="animate-spin" />}
            Cancel plan
          </Button>
        )}
      </div>
      <div className="grid gap-1.5">
        <div className="flex justify-between text-sm">
          <span>AI requests today</span>
          <span className="text-muted-foreground">
            {used} of {allowed}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="AI requests used today"
          aria-valuenow={used}
          aria-valuemin={0}
          aria-valuemax={allowed}
          className="h-2 overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full bg-primary" style={{ width: `${(used / allowed) * 100}%` }} />
        </div>
        <p className="text-xs text-muted-foreground">
          Resets at midnight UTC.
          {data.usage.organization && ` Your allowance comes from ${data.usage.organization}.`}
        </p>
      </div>
    </section>
  );
}

function Payments({ payments }: { payments: BillingOverview['payments'] }) {
  return (
    <section className="grid gap-2">
      <h2 className="text-lg font-semibold">Payments</h2>
      <ul className="glass divide-y divide-border rounded-3xl px-5">
        {payments.map((payment) => (
          <li key={payment.id} className="flex items-center justify-between gap-3 py-3 text-sm">
            <span>
              {date(payment.createdAt)}
              {payment.method && (
                <span className="text-muted-foreground"> · {payment.method.toUpperCase()}</span>
              )}
            </span>
            <span className="flex items-center gap-3">
              <span className="text-muted-foreground capitalize">{payment.status}</span>
              <span className="font-medium">{rupees(payment.amountPaise)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
