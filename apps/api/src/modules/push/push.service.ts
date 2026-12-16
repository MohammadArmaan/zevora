import { preferencesSchema, type MessageDto, type PushSubscriptionInput } from '@zevora/contracts';
import type { PrismaClient } from '@zevora/db';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';
import { aliasesOf } from '../safety/blocks.js';
import { shutOut } from '../organizations/walls.js';
import type { PushOptions, PushSender, PushTarget } from './push-sender.js';
import type { CallEndReason } from '@zevora/contracts';

/**
 * The server POSTs to whatever endpoint a browser gives it, so only the browser vendors' push
 * services are accepted; anything else could point the server at an internal address.
 */
const PUSH_HOSTS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
  '.notify.windows.com',
];

const isPushService = (endpoint: string) => {
  const url = new URL(endpoint);
  return (
    url.protocol === 'https:' &&
    !url.port &&
    PUSH_HOSTS.some((host) =>
      host.startsWith('.') ? url.hostname.endsWith(host) : url.hostname === host,
    )
  );
};

const PREVIEW_MAX = 140;
/** A phone rings about this long; the server nudges the device every few seconds meanwhile. */
const RING_REPEAT_MS = 4_000;
const RING_MAX_MS = 45_000;
const CALL_TTL_SECONDS = 45;

interface RingTarget {
  target: PushTarget & { id: string };
  userId: string;
  title: string;
}
interface Ring {
  timer: NodeJS.Timeout;
  startedAt: number;
  kind: 'VOICE' | 'VIDEO';
  conversationId: string;
  targets: RingTarget[];
}
const LABELS: Partial<Record<MessageDto['type'], string>> = {
  IMAGE: '📷 Photo',
  VIDEO: '🎬 Video',
  AUDIO: '🎵 Audio',
  VOICE_NOTE: '🎤 Voice note',
  DOCUMENT: '📄 Document',
  LOCATION: '📍 Location',
  CONTACT: '👤 Contact',
  POLL: '📊 Poll',
  EVENT: '📅 Event',
  STICKER: 'Sticker',
};

/** Alerts for new messages that arrive even when Zevora is closed. */
export class PushService {
  private readonly rings = new Map<string, Ring>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly sender: PushSender | undefined,
    private readonly logger: Logger,
  ) {}

  get publicKey(): string | null {
    return this.sender?.publicKey ?? null;
  }

  async subscribe(
    userId: string,
    sessionId: string,
    { endpoint, keys }: PushSubscriptionInput,
  ): Promise<void> {
    if (!this.sender) throw new AppError('NOT_FOUND', 'Notifications are not set up here');
    if (!isPushService(endpoint)) {
      throw new AppError('VALIDATION_FAILED', 'That is not a browser push service');
    }
    // A browser has one endpoint; whoever signed in there last owns it.
    const data = { userId, familyId: sessionId, p256dh: keys.p256dh, auth: keys.auth };
    await this.prisma.pushSubscription.upsert({
      where: { endpoint },
      create: { endpoint, ...data },
      update: data,
    });
  }

  async unsubscribe(userId: string, endpoint: string): Promise<void> {
    await this.prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
  }

  /** Fans a new message out to everyone else in the chat who wants alerts. */
  async onMessage(message: MessageDto, senderId: string): Promise<void> {
    const sender = this.sender;
    if (!sender) return;
    const now = new Date();
    const shut = await shutOut(this.prisma, message.conversationId);
    const subscribed = await this.prisma.pushSubscription.findMany({
      where: {
        userId: { not: senderId, notIn: [...shut.keys()] },
        user: {
          status: 'ACTIVE',
          memberships: {
            some: {
              conversationId: message.conversationId,
              leftAt: null,
              OR: [{ mutedUntil: null }, { mutedUntil: { lte: now } }],
            },
          },
        },
      },
      include: { user: { select: { profile: { select: { preferences: true } } } } },
    });
    if (subscribed.length === 0) return;
    // Signed-out devices must stop receiving message text.
    const signedIn = new Set(
      (
        await this.prisma.authSession.findMany({
          where: {
            familyId: { in: subscribed.map((s) => s.familyId) },
            revokedAt: null,
            expiresAt: { gt: now },
          },
          select: { familyId: true },
        })
      ).map((s) => s.familyId),
    );
    const targets = subscribed.filter((s) => signedIn.has(s.familyId));
    if (targets.length === 0) return;

    const conversation = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: message.conversationId },
      select: { type: true, title: true },
    });
    const from = await this.senderName(message);

    await Promise.all(
      targets.map(async (target) => {
        const prefs = preferencesSchema.safeParse(target.user.profile?.preferences ?? {});
        if (!prefs.success || !prefs.data.desktopNotifications) return;
        const nickname = message.senderId
          ? (await aliasesOf(this.prisma, target.userId, [message.senderId])).get(message.senderId)
          : undefined;
        const name = nickname ?? from;
        const text = message.body || LABELS[message.type] || 'New message';
        const payload = JSON.stringify({
          title: conversation.type === 'DIRECT' ? name : `${name} · ${conversation.title}`,
          body: prefs.data.notificationPreview ? text.slice(0, PREVIEW_MAX) : 'New message',
          conversationId: message.conversationId,
        });
        try {
          if ((await sender.send(target, payload, { urgency: 'high' })) === 'gone') {
            await this.prisma.pushSubscription.deleteMany({ where: { id: target.id } });
          }
        } catch (error) {
          this.logger.warn({ err: error }, 'push notification failed');
        }
      }),
    );
  }

  /** Browsers of these people that may be alerted now (signed in, alerts switched on). */
  private async reachable(
    userIds: string[],
  ): Promise<Array<PushTarget & { id: string; userId: string }>> {
    if (!this.sender || userIds.length === 0) return [];
    const now = new Date();
    const subscribed = await this.prisma.pushSubscription.findMany({
      where: { userId: { in: userIds }, user: { status: 'ACTIVE' } },
      include: { user: { select: { profile: { select: { preferences: true } } } } },
    });
    if (subscribed.length === 0) return [];
    const signedIn = new Set(
      (
        await this.prisma.authSession.findMany({
          where: {
            familyId: { in: subscribed.map((s) => s.familyId) },
            revokedAt: null,
            expiresAt: { gt: now },
          },
          select: { familyId: true },
        })
      ).map((s) => s.familyId),
    );
    return subscribed
      .filter((s) => signedIn.has(s.familyId))
      .filter((s) => {
        const prefs = preferencesSchema.safeParse(s.user.profile?.preferences ?? {});
        return prefs.success && prefs.data.desktopNotifications;
      });
  }

  private async deliver(
    target: PushTarget & { id: string },
    payload: Record<string, unknown>,
    options: PushOptions,
  ): Promise<void> {
    try {
      if ((await this.sender!.send(target, JSON.stringify(payload), options)) === 'gone') {
        await this.prisma.pushSubscription.deleteMany({ where: { id: target.id } });
      }
    } catch (error) {
      this.logger.warn({ err: error }, 'call push failed');
    }
  }

  /**
   * A 1:1 call is ringing for these people. Sends a high-priority alert now and repeats it every
   * few seconds until the call is answered, declined or missed, so a closed phone keeps
   * buzzing like a ringing call. Never throws: the call itself must not depend on push.
   */
  async callRinging(call: {
    id: string;
    conversationId: string;
    kind: 'VOICE' | 'VIDEO';
    callerId: string;
    calleeId: string;
  }): Promise<void> {
    try {
      const reachable = await this.reachable([call.calleeId]);
      if (reachable.length === 0) return;
      const nickname = (await aliasesOf(this.prisma, call.calleeId, [call.callerId])).get(
        call.callerId,
      );
      const caller = nickname ?? (await this.userName(call.callerId));
      const targets: RingTarget[] = reachable.map((t) => ({
        target: t,
        userId: t.userId,
        title: caller,
      }));
      const ring: Ring = {
        timer: setInterval(() => void this.ringBeat(call.id), RING_REPEAT_MS),
        startedAt: Date.now(),
        kind: call.kind,
        conversationId: call.conversationId,
        targets,
      };
      this.rings.set(call.id, ring);
      await this.ringBeat(call.id);
    } catch (error) {
      this.logger.warn({ err: error }, 'could not start call push');
    }
  }

  private async ringBeat(callId: string): Promise<void> {
    const ring = this.rings.get(callId);
    if (!ring) return;
    if (Date.now() - ring.startedAt >= RING_MAX_MS) {
      clearInterval(ring.timer);
      return;
    }
    await Promise.all(
      ring.targets.map(({ target, title }) =>
        this.deliver(
          target,
          {
            type: 'call',
            callId,
            conversationId: ring.conversationId,
            kind: ring.kind,
            title,
            body: ring.kind === 'VIDEO' ? 'Incoming video call' : 'Incoming voice call',
            expiresAt: ring.startedAt + RING_MAX_MS,
          },
          { urgency: 'high', ttl: CALL_TTL_SECONDS },
        ),
      ),
    );
  }

  /** The ring is over: stop nudging and tell the phones to clear (or turn it into "Missed call"). */
  async callEnded(callId: string, reason: CallEndReason | 'ANSWERED'): Promise<void> {
    const ring = this.rings.get(callId);
    if (!ring) return;
    clearInterval(ring.timer);
    this.rings.delete(callId);
    await Promise.all(
      ring.targets.map(({ target, title }) =>
        this.deliver(
          target,
          {
            type: 'call-end',
            callId,
            conversationId: ring.conversationId,
            kind: ring.kind,
            reason,
            title,
          },
          { urgency: 'high', ttl: 60 },
        ),
      ),
    );
  }

  /** A group call started: one high-priority alert to everyone else in the group. */
  async groupCallStarted(call: {
    conversationId: string;
    kind: 'VOICE' | 'VIDEO';
    startedBy: string;
  }): Promise<void> {
    try {
      const members = await this.prisma.conversationMember.findMany({
        where: {
          conversationId: call.conversationId,
          leftAt: null,
          userId: { not: call.startedBy },
        },
        select: { userId: true },
      });
      const shut = await shutOut(this.prisma, call.conversationId);
      const reachable = await this.reachable(
        members.map((m) => m.userId).filter((id) => !shut.has(id)),
      );
      if (reachable.length === 0) return;
      const conversation = await this.prisma.conversation.findUniqueOrThrow({
        where: { id: call.conversationId },
        select: { title: true },
      });
      const starter = await this.userName(call.startedBy);
      await Promise.all(
        reachable.map((target) =>
          this.deliver(
            target,
            {
              type: 'call',
              callId: `g-${call.conversationId}`,
              conversationId: call.conversationId,
              kind: call.kind,
              group: true,
              title: conversation.title ?? 'Group call',
              body: `${starter} started a ${call.kind === 'VIDEO' ? 'video' : 'voice'} call`,
              expiresAt: Date.now() + 60_000,
            },
            { urgency: 'high', ttl: 60 },
          ),
        ),
      );
    } catch (error) {
      this.logger.warn({ err: error }, 'could not send group call push');
    }
  }

  /** The group call is over: clear its alert from phones that still show it. */
  async groupCallEnded(conversationId: string, startedBy: string): Promise<void> {
    try {
      const members = await this.prisma.conversationMember.findMany({
        where: { conversationId, leftAt: null, userId: { not: startedBy } },
        select: { userId: true },
      });
      const reachable = await this.reachable(members.map((m) => m.userId));
      await Promise.all(
        reachable.map((target) =>
          this.deliver(
            target,
            { type: 'call-end', callId: `g-${conversationId}`, conversationId, reason: 'ENDED' },
            { urgency: 'high', ttl: 60 },
          ),
        ),
      );
    } catch (error) {
      this.logger.warn({ err: error }, 'could not clear group call push');
    }
  }

  private async userName(userId: string): Promise<string> {
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId },
      select: { displayName: true },
    });
    return profile?.displayName ?? 'Someone';
  }

  private async senderName(message: MessageDto): Promise<string> {
    const bot = (message.metadata as { bot?: { name?: string } }).bot;
    if (!message.senderId) return bot?.name ?? 'Zevora AI';
    const profile = await this.prisma.userProfile.findUnique({
      where: { userId: message.senderId },
      select: { displayName: true },
    });
    return profile?.displayName ?? 'Someone';
  }
}
