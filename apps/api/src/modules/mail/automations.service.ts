import { preferencesSchema } from '@zevora/contracts';
import type { PrismaClient } from '@zevora/db';
import type { Redis } from 'ioredis';
import type { Env } from '../../config/env.js';
import type { Logger } from '../../infra/logger.js';
import type { PresenceService } from '../presence/presence.service.js';
import type { EmailQueue, MailJobHandlers } from './email-queue.js';
import { feedbackRequestMessage, messageDigestMessage, welcomeMessage } from './templates.js';

/** How long after verifying we ask for feedback. */
export const FEEDBACK_DELAY_MS = 3 * 24 * 3600 * 1000;
/** A first unread message waits this long, so people who open the app in time get no email. */
export const DIGEST_GRACE_MS = 2 * 60_000;
/** Still unread after the first email: remind (or send what's new) this much later… */
export const DIGEST_COOLDOWN_MS = 5 * 60_000;
/** …and from the second email on, this much later. */
export const DIGEST_REPEAT_COOLDOWN_MS = 10 * 60_000;
/** Emails per unread stretch before reminders stop (new messages still get one). */
export const DIGEST_MAX_REMINDERS = 3;
/** After a flood, the next one waits longer. */
export const DIGEST_FLOOD_COOLDOWN_MS = 10 * 60_000;
/** This many unseen messages in one go counts as a flood: the email goes out right away. */
export const DIGEST_FLOOD_THRESHOLD = 150;
/** A flood may skip the cooldown at most once per this long. */
const FLOOD_BYPASS_WINDOW_S = 10 * 60;
const PENDING_TTL_S = 3600;
const ELIGIBLE_TTL_S = 600;
const MAX_RECIPIENTS = 200;
const MAX_LINES = 8;

const pendingKey = (userId: string) => `mailq:pending:${userId}`;
const coolKey = (userId: string) => `mailq:cool:${userId}`;
const schedKey = (userId: string) => `mailq:sched:${userId}`;
const floodKey = (userId: string) => `mailq:flood:${userId}`;
/** How many emails this unread stretch has had. */
const stepKey = (userId: string) => `mailq:step:${userId}`;
const eligibleKey = (userId: string) => `mailq:ok:${userId}`;
const welcomedKey = (userId: string) => `mail:welcomed:${userId}`;
/** Hash field that holds the running total next to the per-chat counts. */
const TOTAL = '*';

/**
 * The emails the app sends on its own: a welcome, one feedback request, and a throttled
 * "you have unread messages" digest. Digests carry names and counts only, never message text.
 */
export class EmailAutomations implements MailJobHandlers {
  constructor(
    private readonly redis: Redis,
    private readonly prisma: PrismaClient,
    private readonly emails: EmailQueue,
    private readonly presence: PresenceService,
    private readonly env: Pick<Env, 'FRONTEND_URL'>,
    private readonly logger: Logger,
  ) {}

  private link(path: string): string {
    return new URL(path, this.env.FRONTEND_URL).toString();
  }

  private async load(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        email: true,
        status: true,
        emailVerifiedAt: true,
        profile: { select: { displayName: true, preferences: true } },
      },
    });
    if (!user || user.status !== 'ACTIVE' || !user.emailVerifiedAt) return null;
    const prefs = preferencesSchema.safeParse(user.profile?.preferences ?? {});
    return {
      email: user.email,
      name: user.profile?.displayName ?? 'there',
      emailNotifications: prefs.success ? prefs.data.emailNotifications : true,
    };
  }

  // ── Welcome and feedback ──────────────────────────────────────────────────

  /** Set by the container: whatever else waits for an address to be proven. */
  onVerified?: (userId: string) => Promise<void>;

  /** Once per account, however the email was verified (link, code or Google). */
  async onUserVerified(userId: string): Promise<void> {
    if (!(await this.redis.set(welcomedKey(userId), '1', 'EX', 90 * 24 * 3600, 'NX'))) return;
    await this.onVerified?.(userId).catch((error: unknown) =>
      this.logger.warn({ err: error, userId }, 'after-verification work failed'),
    );
    // The account is already verified at this point: a mail problem must not fail the request.
    try {
      const user = await this.load(userId);
      if (!user) return;
      await this.emails.enqueue(welcomeMessage(user.email, user.name, this.link('/app')));
      await this.emails.schedule(
        { kind: 'feedback', userId },
        FEEDBACK_DELAY_MS,
        // BullMQ rejects ':' in custom job ids.
        `feedback-${userId}`,
      );
    } catch (error) {
      this.logger.error({ err: error, userId }, 'welcome email scheduling failed');
    }
  }

  async feedback(userId: string): Promise<void> {
    const user = await this.load(userId);
    if (!user || !user.emailNotifications) return;
    await this.emails.enqueue(
      feedbackRequestMessage(
        user.email,
        user.name,
        this.link('/app'),
        this.link('/app/settings/notifications'),
      ),
    );
  }

  // ── Message digest ────────────────────────────────────────────────────────

  /** Called for every new message; cheap and best-effort (a failure never blocks chat). */
  async onMessage(conversationId: string, senderId: string, memberIds: string[]): Promise<void> {
    const candidates = memberIds.filter((id) => id !== senderId).slice(0, MAX_RECIPIENTS);
    if (candidates.length === 0) return;
    const muted = await this.prisma.conversationMember.findMany({
      where: { conversationId, userId: { in: candidates }, mutedUntil: { gt: new Date() } },
      select: { userId: true },
    });
    const mutedIds = new Set(muted.map((m) => m.userId));
    for (const userId of candidates) {
      if (mutedIds.has(userId)) continue;
      await this.note(conversationId, userId).catch((error: unknown) =>
        this.logger.warn({ err: error, userId }, 'digest bookkeeping failed'),
      );
    }
  }

  /** Whether this person wants and can receive digests, remembered briefly. */
  private async eligible(userId: string): Promise<boolean> {
    const cached = await this.redis.get(eligibleKey(userId));
    if (cached) return cached === '1';
    const user = await this.load(userId);
    const ok = !!user && user.emailNotifications;
    await this.redis.set(eligibleKey(userId), ok ? '1' : '0', 'EX', ELIGIBLE_TTL_S);
    return ok;
  }

  /**
   * Whether they are in the app is decided when the email is due, not now: someone can be
   * online as the message lands and leave a second later without reading it.
   */
  private async note(conversationId: string, userId: string): Promise<void> {
    if (!(await this.eligible(userId))) return;

    const pending = pendingKey(userId);
    const [, total] = (await this.redis
      .multi()
      .hincrby(pending, conversationId, 1)
      .hincrby(pending, TOTAL, 1)
      .expire(pending, PENDING_TTL_S)
      .exec()
      .then((rows) => rows?.map((row) => row[1]) ?? [])) as [number, number];

    const cooldownMs = Math.max(0, await this.redis.pttl(coolKey(userId)));
    if (await this.scheduleDigest(userId, Math.max(cooldownMs, DIGEST_GRACE_MS))) return;
    // Already scheduled. A flood doesn't wait out the cooldown, but only once in a while.
    if (
      total >= DIGEST_FLOOD_THRESHOLD &&
      (await this.redis.set(floodKey(userId), '1', 'EX', FLOOD_BYPASS_WINDOW_S, 'NX'))
    ) {
      const scheduled = await this.redis.get(schedKey(userId));
      if (scheduled) await this.emails.promote(scheduled);
    }
  }

  /** Schedules the next digest unless one is already waiting. */
  private async scheduleDigest(userId: string, delayMs: number): Promise<boolean> {
    const jobId = `digest-${userId}-${Date.now()}`;
    const claimed = await this.redis.set(
      schedKey(userId),
      jobId,
      'PX',
      delayMs + 10 * 60_000,
      'NX',
    );
    if (!claimed) return false;
    await this.emails.schedule({ kind: 'digest', userId }, delayMs, jobId);
    return true;
  }

  /** They caught up on a chat: drop it, and start the 2/5/10 minute ladder over. */
  async onRead(userId: string, conversationId: string): Promise<void> {
    const pending = pendingKey(userId);
    const count = Number((await this.redis.hget(pending, conversationId)) ?? 0);
    await this.redis.del(stepKey(userId), coolKey(userId));
    if (count === 0) return;
    await this.redis.hdel(pending, conversationId);
    if ((await this.redis.hincrby(pending, TOTAL, -count)) > 0) return;
    const jobId = await this.redis.get(schedKey(userId));
    await this.redis.del(pending, schedKey(userId));
    if (jobId) await this.emails.cancel(jobId);
  }

  /** Runs when a scheduled digest comes due. */
  async digest(userId: string): Promise<void> {
    const pending = pendingKey(userId);
    const counts = await this.redis.hgetall(pending);
    await this.redis.del(schedKey(userId));
    const total = Number(counts[TOTAL] ?? 0);
    if (total <= 0) return;

    const user = await this.load(userId);
    if (!user || !user.emailNotifications) {
      await this.redis.del(pending);
      return;
    }

    const conversationIds = Object.keys(counts).filter((k) => k !== TOTAL);
    const members = await this.prisma.conversationMember.findMany({
      where: { userId, conversationId: { in: conversationIds }, leftAt: null },
      select: {
        conversationId: true,
        unreadCount: true,
        conversation: {
          select: {
            type: true,
            title: true,
            members: {
              where: { userId: { not: userId }, leftAt: null },
              select: { user: { select: { profile: { select: { displayName: true } } } } },
              take: 1,
            },
          },
        },
      },
    });
    // Only what is still unread: anything they have read by now needs no email.
    const lines = members
      .filter((m) => m.unreadCount > 0)
      .map((m) => ({
        title:
          m.conversation.type === 'DIRECT'
            ? (m.conversation.members[0]?.user.profile?.displayName ?? 'Someone')
            : (m.conversation.title ?? 'A group'),
        count: Math.min(m.unreadCount, Number(counts[m.conversationId] ?? m.unreadCount)),
      }))
      .sort((a, b) => b.count - a.count);
    if (lines.length === 0) {
      await this.redis.del(pending, stepKey(userId));
      return;
    }
    // In the app right now, so they can see it. Look again shortly in case they leave.
    if (await this.presence.isActive(userId)) {
      await this.scheduleDigest(userId, DIGEST_GRACE_MS);
      return;
    }

    const shown = lines.slice(0, MAX_LINES);
    const rest = lines.slice(MAX_LINES).reduce((sum, l) => sum + l.count, 0);
    if (rest > 0) shown.push({ title: 'Other chats', count: rest });
    await this.emails.enqueue(
      messageDigestMessage(
        user.email,
        user.name,
        shown,
        lines.reduce((sum, l) => sum + l.count, 0),
        this.link('/app'),
        this.link('/app/settings/notifications'),
      ),
    );
    const step = await this.redis.incr(stepKey(userId));
    await this.redis.expire(stepKey(userId), PENDING_TTL_S);
    const flood = total >= DIGEST_FLOOD_THRESHOLD;
    const gap = flood
      ? DIGEST_FLOOD_COOLDOWN_MS
      : step === 1
        ? DIGEST_COOLDOWN_MS
        : DIGEST_REPEAT_COOLDOWN_MS;
    await this.redis.set(coolKey(userId), '1', 'PX', gap);
    if (step < DIGEST_MAX_REMINDERS) await this.scheduleDigest(userId, gap);
  }
}
