import type { Plan, PrismaClient, Subscription } from '@zevora/db';
import { planLimitsSchema, type PlanKey, type PlanLimits } from '@zevora/contracts';
import type { Redis } from 'ioredis';

export const FREE_PLAN: PlanKey = 'free';
/** The plan whose owner can run an organisation. */
export const ORGANIZATION_PLAN: PlanKey = 'enterprise';

/** How long an active subscription is trusted past its period end while the renewal event is due. */
const RENEWAL_SLACK_MS = 3 * 86_400_000;

type Access = Pick<
  Subscription,
  'status' | 'currentPeriodEnd' | 'graceUntil' | 'cancelAtPeriodEnd'
>;

/** Until when a subscription gives paid access; `null` when it gives none now. */
export function accessUntil(subscription: Access, now = new Date()): Date | null {
  const { status, currentPeriodEnd, graceUntil, cancelAtPeriodEnd } = subscription;
  let until: Date | null = null;
  if (status === 'ACTIVE' && currentPeriodEnd) {
    const slack = cancelAtPeriodEnd ? 0 : RENEWAL_SLACK_MS;
    until = new Date(currentPeriodEnd.getTime() + slack);
  } else if (status === 'PENDING' || status === 'HALTED') {
    until = graceUntil;
  } else if (status === 'CANCELLED') {
    until = currentPeriodEnd;
  }
  return until && until > now ? until : null;
}

export interface Entitlements {
  plan: Plan;
  limits: PlanLimits;
  /** The subscription paying for the plan, if it is not the free one. */
  subscription: Subscription | null;
}

const dayKey = (userId: string, now = new Date()) =>
  `quota:ai:${userId}:${now.toISOString().slice(0, 10)}`;

/** The one place that decides what a person's plan allows. */
export class EntitlementsService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly redis: Redis,
  ) {}

  async of(userId: string): Promise<Entitlements> {
    const subscriptions = await this.prisma.subscription.findMany({
      where: { userId, status: { in: ['ACTIVE', 'PENDING', 'HALTED', 'CANCELLED'] } },
      include: { plan: true },
    });
    const best = subscriptions
      .filter((s) => accessUntil(s))
      .sort(
        (a, b) => b.plan.rank - a.plan.rank || b.createdAt.getTime() - a.createdAt.getTime(),
      )[0];
    const plan =
      best?.plan ?? (await this.prisma.plan.findUniqueOrThrow({ where: { key: FREE_PLAN } }));
    return {
      plan,
      limits: planLimitsSchema.parse(plan.limits),
      subscription: best ?? null,
    };
  }

  /**
   * The daily AI allowance and group call size: your own plan's, raised while you belong to an
   * organisation whose owner pays for Enterprise. Read live, so removal ends it at once. Other
   * limits (bots, orders) stay personal, or every member would get the organisation's share.
   */
  async usageLimits(userId: string): Promise<{ limits: PlanLimits; organization: string | null }> {
    const [own, memberships] = await Promise.all([
      this.of(userId),
      this.prisma.organizationMember.findMany({
        where: { userId, organization: { ownerId: { not: userId } } },
        select: { organization: { select: { name: true, ownerId: true } } },
        orderBy: { joinedAt: 'asc' },
      }),
    ]);
    for (const { organization } of memberships) {
      const { plan, limits } = await this.of(organization.ownerId);
      if (plan.key !== ORGANIZATION_PLAN || plan.rank <= own.plan.rank) continue;
      return {
        limits: {
          ...own.limits,
          aiRequestsPerDay: Math.max(own.limits.aiRequestsPerDay, limits.aiRequestsPerDay),
          groupCallSize: Math.max(own.limits.groupCallSize, limits.groupCallSize),
        },
        organization: organization.name,
      };
    }
    return { limits: own.limits, organization: null };
  }

  /** Uses one of today's AI requests (UTC day). False when the allowance is spent. */
  async takeAiRequest(userId: string): Promise<boolean> {
    const { limits } = await this.usageLimits(userId);
    const key = dayKey(userId);
    const used = await this.redis.incr(key);
    if (used === 1) await this.redis.expire(key, 2 * 86_400);
    if (used <= limits.aiRequestsPerDay) return true;
    // Not counted, so an upgrade later today starts from what was really used.
    await this.redis.decr(key);
    return false;
  }

  async aiRequestsToday(userId: string): Promise<number> {
    return Number((await this.redis.get(dayKey(userId))) ?? 0);
  }
}
