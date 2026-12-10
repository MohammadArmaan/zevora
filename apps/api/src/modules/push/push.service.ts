import { preferencesSchema, type MessageDto, type PushSubscriptionInput } from '@zevora/contracts';
import type { PrismaClient } from '@zevora/db';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';
import { aliasesOf } from '../safety/blocks.js';
import type { PushSender } from './push-sender.js';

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
    const subscribed = await this.prisma.pushSubscription.findMany({
      where: {
        userId: { not: senderId },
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
          if ((await sender.send(target, payload)) === 'gone') {
            await this.prisma.pushSubscription.deleteMany({ where: { id: target.id } });
          }
        } catch (error) {
          this.logger.warn({ err: error }, 'push notification failed');
        }
      }),
    );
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
