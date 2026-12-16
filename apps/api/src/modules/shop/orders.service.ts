import { randomBytes } from 'node:crypto';
import {
  ORDER_HOLD_MINUTES,
  type ConfirmOrderInput,
  type OrderCheckoutDto,
  type OrderDto,
  type OrderInput,
  type StoreDto,
} from '@zevora/contracts';
import type { Order, PrismaClient, Ticket } from '@zevora/db';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';
import type { SecretBox } from '../../lib/secret-box.js';
import type { EntitlementsService } from '../billing/entitlements.service.js';
import type { ChatSettings, ConversationsService } from '../chat/conversations.service.js';
import type { MessagesService } from '../chat/messages.service.js';
import { loadSellerKeys } from './seller-keys.js';
import {
  paymentSignature,
  signatureMatches,
  type RazorpayPayment,
  type SellerKeys,
  type SellerRazorpay,
} from './seller-razorpay.js';
import { canReach } from '../organizations/walls.js';

const HOLD_MS = ORDER_HOLD_MINUTES * 60_000;
/** Someone who cannot be asked about a payment for this long has the hold released anyway. */
const GIVE_UP_MS = 3_600_000;
/** Stops one person holding a whole show's stock while they browse. */
const MAX_PENDING_PER_BUYER = 5;

type OrderRow = Order & { tickets: Ticket[] };

/** The stock ran out between the hold lapsing and the payment arriving. */
class SoldOut extends Error {}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`;

const toDto = (order: OrderRow): OrderDto => ({
  id: order.id,
  status: order.status,
  title: order.title,
  venue: order.venue,
  startsAt: order.startsAt?.toISOString() ?? null,
  quantity: order.quantity,
  amountPaise: order.amountPaise,
  holdExpiresAt: order.holdExpiresAt.toISOString(),
  tickets:
    order.status === 'PAID'
      ? order.tickets.map((t) => ({ code: t.code, checkedIn: t.checkedInAt !== null }))
      : [],
});

/**
 * Buying from a bot: stock is held, the buyer pays the seller directly through Razorpay, and a
 * payment only counts once Razorpay itself confirms it with the seller's own keys.
 */
export class OrdersService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly entitlements: EntitlementsService,
    private readonly conversations: ConversationsService,
    private readonly messages: MessagesService,
    private readonly box: SecretBox | undefined,
    private readonly allowLiveKeys: boolean,
    private readonly razorpay: SellerRazorpay,
    private readonly logger: Logger,
  ) {}

  /** What a bot has on sale, as its buyers see it. */
  async store(userId: string, botId: string): Promise<StoreDto> {
    await this.sweep();
    const bot = await this.prisma.bot.findFirst({
      where: { id: botId, OR: [{ published: true }, { ownerId: userId }] },
      select: { ownerId: true },
    });
    if (!bot) return { buyable: false, items: [] };
    const items = await this.prisma.listing.findMany({
      where: {
        botId,
        active: true,
        quantity: { gt: 0 },
        OR: [{ startsAt: null }, { startsAt: { gt: new Date() } }],
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });
    return {
      buyable: bot.ownerId !== userId && (await this.canTakePayments(bot.ownerId)),
      items: items.map((l) => ({
        id: l.id,
        title: l.title,
        details: l.details,
        venue: l.venue,
        startsAt: l.startsAt?.toISOString() ?? null,
        pricePaise: l.pricePaise,
        quantity: l.quantity,
      })),
    };
  }

  async create(buyerId: string, input: OrderInput): Promise<OrderCheckoutDto> {
    await this.sweep();
    const listing = await this.prisma.listing.findUnique({
      where: { id: input.listingId },
      include: { bot: { select: { ownerId: true, published: true } } },
    });
    const gone = new AppError('NOT_FOUND', 'That is no longer on sale');
    if (!listing?.active || !listing.bot.published) throw gone;
    if (!(await canReach(this.prisma, buyerId, listing.bot.ownerId))) throw gone;
    if (listing.startsAt && listing.startsAt <= new Date()) throw gone;
    if (listing.bot.ownerId === buyerId) {
      throw new AppError('VALIDATION_FAILED', 'You cannot buy from your own bot');
    }

    // Orders are placed in the buyer's own chat with that bot.
    await this.conversations.requireMember(buyerId, input.conversationId);
    const chat = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: input.conversationId },
      select: { settings: true },
    });
    if ((chat.settings as ChatSettings).botChat !== listing.botId) {
      throw new AppError('VALIDATION_FAILED', "Buy from this bot's own chat");
    }

    const sellerId = listing.bot.ownerId;
    if (!(await this.canTakePayments(sellerId))) {
      throw new AppError('SERVICE_UNAVAILABLE', 'This seller cannot take payments right now');
    }
    const keys = await this.keys(sellerId);

    // A new try replaces an earlier hold on the same thing.
    const earlier = await this.prisma.order.findMany({
      where: { buyerId, listingId: listing.id, status: 'PENDING' },
      select: { id: true },
    });
    for (const { id } of earlier) await this.release(id, 'CANCELLED');
    const pending = await this.prisma.order.count({ where: { buyerId, status: 'PENDING' } });
    if (pending >= MAX_PENDING_PER_BUYER) {
      throw new AppError('CONFLICT', 'Finish or cancel your other purchases first');
    }

    const amountPaise = listing.pricePaise * input.quantity;
    const order = await this.prisma.$transaction(async (tx) => {
      const held = await tx.listing.updateMany({
        where: { id: listing.id, active: true, quantity: { gte: input.quantity } },
        data: { quantity: { decrement: input.quantity } },
      });
      if (held.count === 0) return null;
      return tx.order.create({
        data: {
          listingId: listing.id,
          buyerId,
          sellerId,
          conversationId: input.conversationId,
          title: listing.title,
          venue: listing.venue,
          startsAt: listing.startsAt,
          quantity: input.quantity,
          unitPaise: listing.pricePaise,
          amountPaise,
          holdExpiresAt: new Date(Date.now() + HOLD_MS),
        },
        include: { tickets: true },
      });
    });
    if (!order) {
      const left =
        (await this.prisma.listing.findUnique({ where: { id: listing.id } }))?.quantity ?? 0;
      throw new AppError('CONFLICT', left > 0 ? `Only ${left} left` : 'Sold out');
    }

    let razorpayOrderId: string;
    try {
      ({ id: razorpayOrderId } = await this.razorpay.createOrder(keys, {
        amountPaise,
        receipt: order.id,
        notes: { orderId: order.id, listing: listing.title.slice(0, 60) },
      }));
      await this.prisma.order.update({ where: { id: order.id }, data: { razorpayOrderId } });
    } catch (error) {
      await this.release(order.id, 'CANCELLED');
      throw error;
    }

    const buyer = await this.prisma.user.findUniqueOrThrow({
      where: { id: buyerId },
      select: { email: true, profile: { select: { displayName: true } } },
    });
    return {
      order: toDto(order),
      keyId: keys.keyId,
      razorpayOrderId,
      name: buyer.profile?.displayName ?? '',
      email: buyer.email,
    };
  }

  /** After paying: check the proof, then ask Razorpay itself before trusting it. */
  async confirm(buyerId: string, orderId: string, input: ConfirmOrderInput): Promise<OrderDto> {
    const order = await this.mine(buyerId, orderId);
    if (order.status === 'PAID' || order.status === 'REFUNDED') return toDto(order);
    if (!order.razorpayOrderId)
      throw new AppError('CONFLICT', 'That order has no payment to check');

    const keys = await this.keys(order.sellerId);
    const unverified = new AppError('VALIDATION_FAILED', 'We could not verify that payment');
    const expected = paymentSignature(
      keys.keySecret,
      order.razorpayOrderId,
      input.razorpayPaymentId,
    );
    if (!signatureMatches(expected, input.razorpaySignature)) throw unverified;

    let payment = await this.razorpay.payment(keys, input.razorpayPaymentId);
    if (
      payment.order_id !== order.razorpayOrderId ||
      payment.amount !== order.amountPaise ||
      payment.currency !== 'INR'
    ) {
      throw unverified;
    }
    if (payment.status === 'authorized') {
      payment = await this.razorpay.capture(keys, payment.id, order.amountPaise);
    }
    if (payment.status !== 'captured') {
      throw new AppError('CONFLICT', 'The payment has not gone through');
    }
    return this.settle(order, payment.id);
  }

  /** Gives the stock back, unless it was paid for. */
  async cancel(buyerId: string, orderId: string): Promise<OrderDto> {
    const order = await this.mine(buyerId, orderId);
    if (order.status === 'PENDING') await this.release(order.id, 'CANCELLED');
    return toDto(await this.mine(buyerId, orderId));
  }

  /** The seller sends the money back and the stock goes back on sale. */
  async refund(sellerId: string, orderId: string): Promise<void> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, sellerId },
      include: { tickets: true },
    });
    if (!order) throw new AppError('NOT_FOUND', 'Order not found');
    if (order.status !== 'PAID' || !order.razorpayPaymentId) {
      throw new AppError('CONFLICT', 'Only a paid order can be refunded');
    }
    // Claimed first, so two clicks cannot send the money twice. Nothing can be checked in
    // once it is claimed, and a used ticket cannot be refunded.
    const claimed = await this.prisma.order.updateMany({
      where: { id: order.id, status: 'PAID', tickets: { none: { checkedInAt: { not: null } } } },
      data: { status: 'REFUNDED', refundedAt: new Date() },
    });
    if (claimed.count === 0) {
      throw new AppError('CONFLICT', 'Some tickets were already used, so it cannot be refunded');
    }
    try {
      await this.razorpay.refund(
        await this.keys(sellerId),
        order.razorpayPaymentId,
        order.amountPaise,
      );
    } catch (error) {
      await this.prisma.order.updateMany({
        where: { id: order.id, status: 'REFUNDED' },
        data: { status: 'PAID', refundedAt: null },
      });
      this.logger.warn({ err: error, orderId }, 'seller refund failed');
      throw new AppError(
        'VALIDATION_FAILED',
        'Razorpay did not accept the refund. If you already refunded it in Razorpay, nothing more is needed.',
      );
    }
    if (order.listingId) {
      await this.prisma.listing.updateMany({
        where: { id: order.listingId },
        data: { quantity: { increment: order.quantity } },
      });
    }
    await this.announce(
      { ...order, status: 'REFUNDED' },
      `${order.title}: the seller refunded your ${rupees(order.amountPaise)}. The ticket is no longer valid.`,
      true,
    );
  }

  async get(userId: string, orderId: string): Promise<OrderDto> {
    return toDto(await this.mine(userId, orderId));
  }

  /**
   * Holds that ran out. A buyer who paid and then closed the page is found here: Razorpay is
   * asked before the stock goes back on sale.
   */
  async sweep(limit = 25): Promise<void> {
    const due = await this.prisma.order.findMany({
      where: { status: 'PENDING', holdExpiresAt: { lt: new Date() } },
      include: { tickets: true },
      orderBy: { holdExpiresAt: 'asc' },
      take: limit,
    });
    for (const order of due) {
      try {
        const paid = await this.paidPayment(order);
        if (paid) await this.settle(order, paid.id);
        else await this.release(order.id, 'EXPIRED');
      } catch (error) {
        this.logger.warn({ err: error, orderId: order.id }, 'could not settle an expired hold');
        // Could not ask Razorpay: keep the stock held a while longer rather than risk a paid
        // order losing its seat. After an hour it is released; paying later still works.
        if (Date.now() - order.holdExpiresAt.getTime() > GIVE_UP_MS) {
          await this.release(order.id, 'EXPIRED').catch(() => undefined);
        }
      }
    }
  }

  // ── Settling ──────────────────────────────────────────────────────────────

  /** Marks it paid and issues tickets, or refunds if the stock is gone. Safe to call twice. */
  private async settle(order: OrderRow, paymentId: string): Promise<OrderDto> {
    let outcome: 'paid' | 'already' | 'sold-out';
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        const current = await tx.order.findUniqueOrThrow({ where: { id: order.id } });
        if (current.status === 'PAID' || current.status === 'REFUNDED') return 'already';
        const claimed = await tx.order.updateMany({
          where: { id: order.id, status: current.status },
          data: { status: 'PAID', paidAt: new Date(), razorpayPaymentId: paymentId },
        });
        if (claimed.count === 0) return 'already';
        if (current.status !== 'PENDING') {
          // The hold had lapsed, so the stock was put back: take it again if it is still there.
          const retaken = order.listingId
            ? await tx.listing.updateMany({
                where: { id: order.listingId, quantity: { gte: order.quantity } },
                data: { quantity: { decrement: order.quantity } },
              })
            : { count: 0 };
          if (retaken.count === 0) throw new SoldOut();
        }
        await tx.ticket.createMany({
          data: Array.from({ length: order.quantity }, () => ({
            orderId: order.id,
            code: randomBytes(10).toString('base64url'),
          })),
        });
        return 'paid';
      });
    } catch (error) {
      if (!(error instanceof SoldOut)) throw error;
      outcome = 'sold-out';
    }

    if (outcome === 'sold-out') return this.refundSoldOut(order, paymentId);
    const settled = await this.mine(order.buyerId, order.id);
    if (outcome === 'paid') {
      await this.announce(
        settled,
        `Booked! ${settled.quantity} × ${settled.title} for ${rupees(settled.amountPaise)}. Your ticket is ready.`,
        false,
      );
    }
    return toDto(settled);
  }

  private async refundSoldOut(order: OrderRow, paymentId: string): Promise<OrderDto> {
    // Keep the payment id first, so nothing is lost even if the refund call fails.
    await this.prisma.order.updateMany({
      where: { id: order.id, status: { in: ['EXPIRED', 'CANCELLED'] } },
      data: { razorpayPaymentId: paymentId },
    });
    try {
      await this.razorpay.refund(await this.keys(order.sellerId), paymentId, order.amountPaise);
    } catch (error) {
      this.logger.error({ err: error, orderId: order.id }, 'refund after sold out failed');
      throw new AppError(
        'SERVICE_UNAVAILABLE',
        'It sold out while you were paying, and the refund could not be sent yet. Contact the seller.',
      );
    }
    await this.prisma.order.updateMany({
      where: { id: order.id, status: { in: ['EXPIRED', 'CANCELLED'] } },
      data: { status: 'REFUNDED', refundedAt: new Date() },
    });
    const refunded = await this.mine(order.buyerId, order.id);
    await this.announce(
      refunded,
      `It sold out while you were paying, so ${rupees(refunded.amountPaise)} is being refunded to you.`,
      true,
    );
    return toDto(refunded);
  }

  /** A card in the buyer's chat with the bot. A failure here never undoes the payment. */
  private async announce(order: OrderRow, body: string, refunded: boolean) {
    if (!order.conversationId) return;
    try {
      const chat = await this.prisma.conversation.findUnique({
        where: { id: order.conversationId },
        select: { settings: true },
      });
      const botId = (chat?.settings as ChatSettings | undefined)?.botChat;
      const bot = botId
        ? await this.prisma.bot.findUnique({
            where: { id: botId },
            select: { id: true, name: true, emoji: true },
          })
        : null;
      await this.messages.postAssistant(order.conversationId, {
        body,
        requestedBy: order.buyerId,
        ...(bot ? { bot } : {}),
        metadata: {
          order: {
            id: order.id,
            title: order.title,
            quantity: order.quantity,
            amountPaise: order.amountPaise,
            refunded,
          },
        },
      });
    } catch (error) {
      this.logger.warn({ err: error, orderId: order.id }, 'could not post the order to the chat');
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private async release(orderId: string, to: 'CANCELLED' | 'EXPIRED') {
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.order.updateMany({
        where: { id: orderId, status: 'PENDING' },
        data: { status: to },
      });
      if (moved.count === 0) return;
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
      if (order.listingId) {
        await tx.listing.updateMany({
          where: { id: order.listingId },
          data: { quantity: { increment: order.quantity } },
        });
      }
    });
  }

  /** A payment for this order that Razorpay says went through. */
  private async paidPayment(order: Order): Promise<RazorpayPayment | undefined> {
    if (!order.razorpayOrderId) return undefined;
    const keys = await this.keys(order.sellerId);
    const found = (await this.razorpay.orderPayments(keys, order.razorpayOrderId)).find(
      (p) =>
        (p.status === 'captured' || p.status === 'authorized') &&
        p.amount === order.amountPaise &&
        p.currency === 'INR',
    );
    if (found?.status === 'authorized') {
      return this.razorpay.capture(keys, found.id, order.amountPaise);
    }
    return found;
  }

  private async mine(userId: string, orderId: string): Promise<OrderRow> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, buyerId: userId },
      include: { tickets: { orderBy: { createdAt: 'asc' } } },
    });
    if (!order) throw new AppError('NOT_FOUND', 'Order not found');
    return order;
  }

  /** The seller can take payments: keys saved, a plan that includes selling, keys allowed here. */
  private async canTakePayments(sellerId: string): Promise<boolean> {
    if (!this.box) return false;
    const [{ limits }, account] = await Promise.all([
      this.entitlements.of(sellerId),
      this.prisma.sellerAccount.findUnique({ where: { userId: sellerId } }),
    ]);
    if (!account || limits.businessBots === 0) return false;
    if (!this.allowLiveKeys && account.keyId.startsWith('rzp_live_')) return false;
    // The plan's orders per month, counting holds so a rush cannot overshoot it.
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const used = await this.prisma.order.count({
      where: { sellerId, status: { in: ['PENDING', 'PAID'] }, createdAt: { gte: monthStart } },
    });
    return used < limits.ordersPerMonth;
  }

  private keys(sellerId: string): Promise<SellerKeys> {
    return loadSellerKeys(this.prisma, this.box, sellerId);
  }
}
