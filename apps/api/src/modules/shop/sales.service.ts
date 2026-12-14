import type { CheckInResultDto, SalesDto, SellerOrderDto } from '@zevora/contracts';
import type { Order, PrismaClient } from '@zevora/db';
import { AppError } from '../../lib/app-error.js';

const PAGE = 30;
const EXPORT_LIMIT = 10_000;

type Row = Order & {
  buyer: { profile: { displayName: string } | null; username: string | null };
  tickets: Array<{ checkedInAt: Date | null }>;
};

const include = {
  buyer: { select: { username: true, profile: { select: { displayName: true } } } },
  tickets: { select: { checkedInAt: true } },
} as const;

const toDto = (row: Row): SellerOrderDto => ({
  id: row.id,
  status: row.status,
  title: row.title,
  venue: row.venue,
  startsAt: row.startsAt?.toISOString() ?? null,
  quantity: row.quantity,
  amountPaise: row.amountPaise,
  createdAt: row.createdAt.toISOString(),
  paidAt: row.paidAt?.toISOString() ?? null,
  refundedAt: row.refundedAt?.toISOString() ?? null,
  buyer: { name: row.buyer.profile?.displayName ?? 'Someone', username: row.buyer.username },
  ticketsUsed: row.tickets.filter((t) => t.checkedInAt).length,
});

/** A spreadsheet treats a cell starting with these as a formula: defuse it. */
const cell = (value: string | number | null) => {
  const text = value === null ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** What a seller sees of their sales, and the door: checking tickets in. */
export class SalesService {
  constructor(private readonly prisma: PrismaClient) {}

  async overview(
    sellerId: string,
    options: { cursor?: string | undefined; listingId?: string | undefined },
  ): Promise<SalesDto> {
    const where = {
      sellerId,
      status: { in: ['PAID', 'REFUNDED'] as Array<'PAID' | 'REFUNDED'> },
      ...(options.listingId ? { listingId: options.listingId } : {}),
    };
    const [rows, paid, refunded, used] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include,
        // Ids are time-ordered, so this is newest first and a stable cursor.
        orderBy: { id: 'desc' },
        take: PAGE + 1,
        ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
      }),
      this.prisma.order.aggregate({
        where: { sellerId, status: 'PAID' },
        _count: true,
        _sum: { amountPaise: true, quantity: true },
      }),
      this.prisma.order.aggregate({
        where: { sellerId, status: 'REFUNDED' },
        _sum: { amountPaise: true },
      }),
      this.prisma.ticket.count({
        where: { checkedInAt: { not: null }, order: { sellerId, status: 'PAID' } },
      }),
    ]);
    const more = rows.length > PAGE;
    const page = rows.slice(0, PAGE);
    return {
      summary: {
        paidOrders: paid._count,
        ticketsSold: paid._sum.quantity ?? 0,
        ticketsUsed: used,
        revenuePaise: paid._sum.amountPaise ?? 0,
        refundedPaise: refunded._sum.amountPaise ?? 0,
      },
      items: page.map(toDto),
      nextCursor: more ? page[page.length - 1]!.id : null,
    };
  }

  /** Marks a ticket used. Scanning one twice says so, and does not change when it was used. */
  async checkIn(sellerId: string, code: string): Promise<CheckInResultDto> {
    const ticket = await this.prisma.ticket.findFirst({
      where: { code, order: { sellerId } },
      include: {
        order: { include: { tickets: { select: { id: true }, orderBy: { createdAt: 'asc' } } } },
      },
    });
    if (!ticket) throw new AppError('NOT_FOUND', 'That is not a ticket for your sales');
    const { order } = ticket;
    if (order.status !== 'PAID') {
      throw new AppError('CONFLICT', 'That order was refunded, so the ticket is not valid');
    }
    // One atomic step: of two scans at the same moment, only one gets in.
    const claimed = await this.prisma.ticket.updateMany({
      where: { id: ticket.id, checkedInAt: null, order: { status: 'PAID' } },
      data: { checkedInAt: new Date() },
    });
    const fresh = await this.prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    if (!fresh.checkedInAt) throw new AppError('CONFLICT', 'That order was refunded');
    const buyer = await this.prisma.userProfile.findUnique({
      where: { userId: order.buyerId },
      select: { displayName: true },
    });
    return {
      result: claimed.count === 1 ? 'ok' : 'already',
      title: order.title,
      venue: order.venue,
      startsAt: order.startsAt?.toISOString() ?? null,
      buyerName: buyer?.displayName ?? 'Someone',
      number: order.tickets.findIndex((t) => t.id === ticket.id) + 1,
      of: order.tickets.length,
      usedAt: fresh.checkedInAt.toISOString(),
    };
  }

  /** Everything sold, for a spreadsheet. Buyers appear by name and username only. */
  async exportCsv(sellerId: string): Promise<string> {
    const rows = await this.prisma.order.findMany({
      where: { sellerId, status: { in: ['PAID', 'REFUNDED'] } },
      include,
      orderBy: { id: 'asc' },
      take: EXPORT_LIMIT,
    });
    const header = [
      'Order',
      'Date',
      'Status',
      'Item',
      'Venue',
      'Event time',
      'Quantity',
      'Total (INR)',
      'Tickets used',
      'Buyer',
      'Username',
    ];
    const lines = rows.map((row) => {
      const o = toDto(row);
      return [
        o.id,
        o.paidAt ?? o.createdAt,
        o.status === 'PAID' ? 'Paid' : 'Refunded',
        o.title,
        o.venue,
        o.startsAt,
        o.quantity,
        (o.amountPaise / 100).toFixed(2),
        o.ticketsUsed,
        o.buyer.name,
        o.buyer.username,
      ]
        .map(cell)
        .join(',');
    });
    return [header.join(','), ...lines].join('\r\n') + '\r\n';
  }
}
