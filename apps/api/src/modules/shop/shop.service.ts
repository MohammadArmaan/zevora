import type { ListingDto, ListingInput, SellerKeysInput, ShopDto } from '@zevora/contracts';
import type { Listing, PrismaClient } from '@zevora/db';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';
import type { SecretBox } from '../../lib/secret-box.js';
import type { EntitlementsService } from '../billing/entitlements.service.js';

const LISTINGS_PER_BOT = 50;

const toDto = (row: Listing): ListingDto => ({
  id: row.id,
  botId: row.botId,
  title: row.title,
  details: row.details,
  venue: row.venue,
  startsAt: row.startsAt?.toISOString() ?? null,
  pricePaise: row.pricePaise,
  quantity: row.quantity,
  active: row.active,
});

/** What a seller sets up before their bot can sell: their payment account and their listings. */
export class ShopService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly entitlements: EntitlementsService,
    private readonly box: SecretBox | undefined,
    private readonly allowLiveKeys: boolean,
    private readonly logger: Logger,
    private readonly request: typeof fetch = fetch,
  ) {}

  async overview(userId: string): Promise<ShopDto> {
    const [{ limits }, account, listings] = await Promise.all([
      this.entitlements.of(userId),
      this.prisma.sellerAccount.findUnique({ where: { userId } }),
      this.prisma.listing.findMany({
        where: { bot: { ownerId: userId } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return {
      allowedBots: limits.businessBots,
      configured: !!this.box,
      account: account
        ? { keyId: account.keyId, live: account.keyId.startsWith('rzp_live_') }
        : null,
      listings: listings.map(toDto),
    };
  }

  async connect(userId: string, input: SellerKeysInput): Promise<void> {
    await this.allowance(userId);
    if (!this.box) {
      throw new AppError('SERVICE_UNAVAILABLE', 'Selling is not set up on this server');
    }
    if (input.keyId.startsWith('rzp_live_') && !this.allowLiveKeys) {
      throw new AppError('VALIDATION_FAILED', 'Use test keys outside the live site');
    }
    await this.checkKeys(input);
    const data = { keyId: input.keyId, keySecretEnc: this.box.seal(input.keySecret, userId) };
    await this.prisma.sellerAccount.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
  }

  /** Removing the account is always allowed, whatever the plan says now. */
  async disconnect(userId: string): Promise<void> {
    await this.prisma.sellerAccount.deleteMany({ where: { userId } });
  }

  async create(userId: string, input: ListingInput): Promise<ListingDto> {
    await this.checkBot(userId, input.botId);
    const count = await this.prisma.listing.count({ where: { botId: input.botId } });
    if (count >= LISTINGS_PER_BOT) {
      throw new AppError('CONFLICT', `A bot can have ${LISTINGS_PER_BOT} listings`);
    }
    return toDto(await this.prisma.listing.create({ data: input }));
  }

  async update(userId: string, listingId: string, input: ListingInput): Promise<ListingDto> {
    await this.own(userId, listingId);
    await this.checkBot(userId, input.botId);
    return toDto(await this.prisma.listing.update({ where: { id: listingId }, data: input }));
  }

  async remove(userId: string, listingId: string): Promise<void> {
    await this.own(userId, listingId);
    await this.prisma.listing.delete({ where: { id: listingId } });
  }

  private async own(userId: string, listingId: string) {
    const listing = await this.prisma.listing.findFirst({
      where: { id: listingId, bot: { ownerId: userId } },
    });
    if (!listing) throw new AppError('NOT_FOUND', 'Listing not found');
  }

  private async allowance(userId: string): Promise<number> {
    const { limits } = await this.entitlements.of(userId);
    if (limits.businessBots === 0) {
      throw new AppError('PLAN_LIMIT_REACHED', 'Selling needs the Business Bots plan');
    }
    return limits.businessBots;
  }

  /** The bot is theirs, and selling through it fits the plan. */
  private async checkBot(userId: string, botId: string) {
    const allowed = await this.allowance(userId);
    const bot = await this.prisma.bot.findFirst({ where: { id: botId, ownerId: userId } });
    if (!bot) throw new AppError('NOT_FOUND', 'Bot not found');
    const selling = await this.prisma.bot.findMany({
      where: { ownerId: userId, listings: { some: {} } },
      select: { id: true },
    });
    if (selling.length >= allowed && !selling.some((b) => b.id === botId)) {
      throw new AppError('PLAN_LIMIT_REACHED', `Your plan lets ${allowed} bots sell`);
    }
  }

  /** A harmless read that only succeeds with a matching key ID and secret. */
  private async checkKeys({ keyId, keySecret }: SellerKeysInput) {
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    let status: number;
    try {
      const response = await this.request('https://api.razorpay.com/v1/orders?count=1', {
        headers: { Authorization: `Basic ${auth}` },
        signal: AbortSignal.timeout(15_000),
      });
      status = response.status;
    } catch (error) {
      this.logger.warn({ err: error }, 'could not reach razorpay to check seller keys');
      status = 0;
    }
    if (status === 401) {
      throw new AppError('VALIDATION_FAILED', 'Razorpay rejected that key ID and secret');
    }
    if (status !== 200) {
      throw new AppError('SERVICE_UNAVAILABLE', 'Razorpay could not be reached. Please try again.');
    }
  }
}
