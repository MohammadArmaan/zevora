import { Prisma, type PrismaClient, type Subscription } from '@zevora/db';
import {
  planKeySchema,
  planLimitsSchema,
  type BillingInterval,
  type BillingOverview,
  type CheckoutDto,
  type CreateSubscriptionInput,
  type SubscriptionDto,
  type VerifyCheckoutInput,
} from '@zevora/contracts';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';
import { accessUntil, type EntitlementsService } from './entitlements.service.js';
import type { BillingEvent, BillingProvider } from './provider.js';

/** A failed renewal keeps paid access this long. */
const GRACE_MS = 3 * 86_400_000;
const FINISHED = ['CANCELLED', 'COMPLETED', 'EXPIRED'];

const INTERVAL = { monthly: 'MONTHLY', yearly: 'YEARLY' } as const;
const toInterval = (value: 'MONTHLY' | 'YEARLY'): BillingInterval =>
  value === 'MONTHLY' ? 'monthly' : 'yearly';

function toDto(subscription: Subscription): SubscriptionDto {
  const failing = subscription.status === 'PENDING' || subscription.status === 'HALTED';
  const cancelling = subscription.status === 'CANCELLED' || subscription.cancelAtPeriodEnd;
  return {
    planKey: planKeySchema.parse(subscription.planKey),
    interval: toInterval(subscription.interval),
    status: failing ? 'past_due' : cancelling ? 'cancelling' : 'active',
    accessUntil:
      (failing ? subscription.graceUntil : subscription.currentPeriodEnd)?.toISOString() ?? null,
  };
}

export class BillingService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly entitlements: EntitlementsService,
    private readonly provider: BillingProvider | undefined,
    private readonly logger: Logger,
  ) {}

  async overview(userId: string): Promise<BillingOverview> {
    const [plans, current, usage, aiRequestsToday, payments] = await Promise.all([
      this.prisma.plan.findMany({ orderBy: { rank: 'asc' } }),
      this.entitlements.of(userId),
      this.entitlements.usageLimits(userId),
      this.entitlements.aiRequestsToday(userId),
      this.prisma.payment.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 24,
      }),
    ]);
    return {
      configured: !!this.provider,
      plans: plans.map((plan) => ({
        key: planKeySchema.parse(plan.key),
        name: plan.name,
        tagline: plan.tagline,
        monthlyPaise: plan.monthlyPaise,
        yearlyPaise: plan.yearlyPaise,
        limits: planLimitsSchema.parse(plan.limits),
      })),
      currentPlan: planKeySchema.parse(current.plan.key),
      subscription: current.subscription ? toDto(current.subscription) : null,
      usage: {
        aiRequestsToday,
        aiRequestsPerDay: usage.limits.aiRequestsPerDay,
        organization: usage.organization,
      },
      payments: payments.map((p) => ({
        id: p.id,
        amountPaise: p.amountPaise,
        currency: p.currency,
        status: p.status,
        method: p.method,
        createdAt: p.createdAt.toISOString(),
      })),
    };
  }

  // ── Buying and cancelling ────────────────────────────────────────────────

  async subscribe(userId: string, input: CreateSubscriptionInput): Promise<CheckoutDto> {
    const provider = this.requireProvider();
    const plan = await this.prisma.plan.findUniqueOrThrow({ where: { key: input.planKey } });
    const current = await this.entitlements.of(userId);
    if (current.subscription && plan.rank <= current.plan.rank) {
      throw new AppError(
        'CONFLICT',
        current.plan.key === plan.key
          ? 'You already have this plan'
          : 'You can move to a smaller plan once your current one ends. Cancel it first.',
      );
    }
    const amountPaise = input.interval === 'monthly' ? plan.monthlyPaise : plan.yearlyPaise;
    const planId = await this.providerPlan(plan.key, plan.name, input.interval, amountPaise);
    const subscriptionId = await provider.createSubscription({
      planId,
      interval: input.interval,
      userId,
    });
    await this.prisma.subscription.create({
      data: {
        userId,
        planKey: plan.key,
        interval: INTERVAL[input.interval],
        providerSubscriptionId: subscriptionId,
      },
    });
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, profile: { select: { displayName: true } } },
    });
    return {
      keyId: provider.keyId,
      subscriptionId,
      description: `${plan.name}, billed ${input.interval}`,
      email: user.email,
      name: user.profile?.displayName ?? '',
    };
  }

  /**
   * Checks what checkout handed back to the browser. It grants nothing: only the provider's
   * webhook does that, so this just tells the page to wait for it.
   */
  async verifyCheckout(userId: string, input: VerifyCheckoutInput): Promise<void> {
    const provider = this.requireProvider();
    const subscription = await this.prisma.subscription.findFirst({
      where: { userId, providerSubscriptionId: input.razorpaySubscriptionId },
    });
    const genuine = provider.verifyCheckout({
      paymentId: input.razorpayPaymentId,
      subscriptionId: input.razorpaySubscriptionId,
      signature: input.razorpaySignature,
    });
    if (!subscription || !genuine) {
      throw new AppError('VALIDATION_FAILED', 'That payment could not be verified');
    }
  }

  /** Stops renewal. What has been paid for stays usable until the period ends. */
  async cancel(userId: string): Promise<void> {
    const provider = this.requireProvider();
    const { subscription } = await this.entitlements.of(userId);
    if (!subscription || subscription.status === 'CANCELLED' || subscription.cancelAtPeriodEnd) {
      throw new AppError('CONFLICT', 'There is no renewing plan to cancel');
    }
    // A failing subscription has no paid period left to wait for.
    const atPeriodEnd = subscription.status === 'ACTIVE';
    await provider.cancelSubscription(subscription.providerSubscriptionId, { atPeriodEnd });
    await this.prisma.subscription.update({
      where: { id: subscription.id },
      data: atPeriodEnd ? { cancelAtPeriodEnd: true } : { status: 'CANCELLED' },
    });
  }

  // ── Webhooks ─────────────────────────────────────────────────────────────

  async handleWebhook(body: Buffer, signature: string, eventId: string | undefined) {
    const provider = this.requireProvider();
    const event = provider.readWebhook(body, signature, eventId);
    if (!event) throw new AppError('VALIDATION_FAILED', 'Invalid webhook signature');

    let userId: string | undefined;
    try {
      // Recording the event and applying it succeed or fail together, so a failure is retried.
      userId = await this.prisma.$transaction(async (tx) => {
        await tx.billingWebhookEvent.create({
          data: { providerEventId: event.id, type: event.type },
        });
        return this.apply(tx, event);
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
        throw error;
      }
      // Already handled. Still fall through: a failed cancellation below gets another go.
      const known = event.subscription
        ? await this.prisma.subscription.findUnique({
            where: { providerSubscriptionId: event.subscription.id },
          })
        : null;
      userId = known?.userId;
    }
    if (userId) await this.cancelSuperseded(userId);
  }

  private async apply(
    tx: Prisma.TransactionClient,
    event: BillingEvent,
  ): Promise<string | undefined> {
    if (!event.subscription) return undefined;
    const providerSubscriptionId = event.subscription.id;
    // Events for one subscription may arrive together; take them one at a time.
    await tx.$queryRaw`SELECT 1 FROM subscriptions WHERE provider_subscription_id = ${providerSubscriptionId} FOR UPDATE`;
    const subscription = await tx.subscription.findUnique({ where: { providerSubscriptionId } });
    if (!subscription) return undefined;

    // Money taken is recorded whatever order events arrive in.
    if (event.payment) {
      const { id, ...payment } = event.payment;
      await tx.payment.upsert({
        where: { providerPaymentId: id },
        create: {
          ...payment,
          providerPaymentId: id,
          userId: subscription.userId,
          subscriptionId: subscription.id,
        },
        update: { status: payment.status },
      });
    }

    const stale = subscription.lastEventAt && event.at < subscription.lastEventAt;
    if (stale || FINISHED.includes(subscription.status)) return subscription.userId;

    const { periodEnd } = event.subscription;
    const later =
      periodEnd && (!subscription.currentPeriodEnd || periodEnd > subscription.currentPeriodEnd)
        ? periodEnd
        : undefined;
    const grace = subscription.graceUntil ?? new Date(event.at.getTime() + GRACE_MS);

    const changes: Record<string, Prisma.SubscriptionUpdateInput> = {
      'subscription.authenticated':
        subscription.status === 'CREATED' ? { status: 'AUTHENTICATED' } : {},
      'subscription.activated': { status: 'ACTIVE', graceUntil: null },
      'subscription.charged': { status: 'ACTIVE', graceUntil: null },
      'subscription.resumed': { status: 'ACTIVE', graceUntil: null },
      'subscription.pending': { status: 'PENDING', graceUntil: grace },
      'subscription.halted': { status: 'HALTED', graceUntil: grace },
      'subscription.paused': { status: 'PAUSED' },
      'subscription.cancelled': { status: 'CANCELLED' },
      'subscription.completed': { status: 'COMPLETED' },
    };
    const change = changes[event.type];
    if (!change) return subscription.userId;
    const paidThrough = change.status === 'ACTIVE' || change.status === 'CANCELLED';
    await tx.subscription.update({
      where: { id: subscription.id },
      data: {
        ...change,
        lastEventAt: event.at,
        ...(paidThrough && later && { currentPeriodEnd: later }),
      },
    });
    return subscription.userId;
  }

  /**
   * After an upgrade (or a checkout paid twice) the newest paid subscription wins, and older
   * ones are cancelled at the provider so they stop charging.
   */
  private async cancelSuperseded(userId: string): Promise<void> {
    const provider = this.requireProvider();
    const live = await this.prisma.subscription.findMany({
      where: { userId, status: { in: ['AUTHENTICATED', 'ACTIVE', 'PENDING', 'HALTED'] } },
      orderBy: { createdAt: 'desc' },
    });
    const newest = live.find((s) => s.status === 'ACTIVE' && accessUntil(s));
    if (!newest) return;
    for (const old of live.filter((s) => s.createdAt < newest.createdAt)) {
      try {
        await provider.cancelSubscription(old.providerSubscriptionId, { atPeriodEnd: false });
        await this.prisma.subscription.update({
          where: { id: old.id },
          data: { status: 'CANCELLED', currentPeriodEnd: new Date() },
        });
      } catch (error) {
        // Its next charge event brings us back here.
        this.logger.error({ err: error, subscriptionId: old.id }, 'could not cancel old plan');
      }
    }
  }

  private requireProvider(): BillingProvider {
    if (!this.provider) {
      throw new AppError('SERVICE_UNAVAILABLE', 'Payments are not set up on this server');
    }
    return this.provider;
  }

  private async providerPlan(
    planKey: string,
    name: string,
    interval: BillingInterval,
    amountPaise: number,
  ): Promise<string> {
    const provider = this.requireProvider();
    const key = {
      planKey,
      interval: INTERVAL[interval],
      amountPaise,
      providerKeyId: provider.keyId,
    };
    const where = { planKey_interval_amountPaise_providerKeyId: key };
    const known = await this.prisma.providerPlan.findUnique({ where });
    if (known) return known.providerPlanId;
    const providerPlanId = await provider.createPlan({
      name: `Zevora ${name} (${interval})`,
      amountPaise,
      interval,
    });
    const row = await this.prisma.providerPlan.upsert({
      where,
      create: { ...key, providerPlanId },
      update: {},
    });
    return row.providerPlanId;
  }
}
