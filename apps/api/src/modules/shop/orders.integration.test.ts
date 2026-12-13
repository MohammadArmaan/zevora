import type { ConversationDto, MessageDto, OrderCheckoutDto, OrderDto } from '@zevora/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeUser, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';
import { paymentSignature, type RazorpayPayment } from './seller-razorpay.js';

const KEYS = { keyId: 'rzp_test_seller', keySecret: 'seller-secret-value' };
const GOOD_AUTH = `Basic ${Buffer.from(`${KEYS.keyId}:${KEYS.keySecret}`).toString('base64')}`;

/** A stand-in for Razorpay: remembers orders, and pays only when a test says so. */
class FakeRazorpay {
  orders = new Map<string, { amount: number }>();
  payments = new Map<string, RazorpayPayment>();
  refunds: Array<{ paymentId: string; amount: number }> = [];
  unreachable = false;
  private n = 0;

  fetch = ((url: string, init: RequestInit = {}) => {
    const json = (body: unknown, status = 200) =>
      Promise.resolve(new Response(JSON.stringify(body), { status }));
    if (this.unreachable) return Promise.reject(new Error('offline'));
    const auth = (init.headers as Record<string, string>).Authorization;
    if (auth !== GOOD_AUTH) return json({}, 401);
    const path = new URL(url).pathname.replace('/v1', '');
    const body = init.body ? (JSON.parse(init.body as string) as Record<string, number>) : {};
    if (path === '/orders' && init.method === 'GET') return json({});
    if (path === '/orders') {
      const id = `order_${++this.n}`;
      this.orders.set(id, { amount: body.amount! });
      return json({ id });
    }
    const forOrder = /^\/orders\/(.+)\/payments$/.exec(path);
    if (forOrder) {
      return json({ items: [...this.payments.values()].filter((p) => p.order_id === forOrder[1]) });
    }
    const refund = /^\/payments\/(.+)\/refund$/.exec(path);
    if (refund) {
      this.refunds.push({ paymentId: refund[1]!, amount: body.amount! });
      return json({ id: 'rfnd_1' });
    }
    const capture = /^\/payments\/(.+)\/capture$/.exec(path);
    if (capture) {
      const payment = this.payments.get(capture[1]!)!;
      payment.status = 'captured';
      return json(payment);
    }
    const one = /^\/payments\/(.+)$/.exec(path);
    const payment = one ? this.payments.get(one[1]!) : undefined;
    return payment ? json(payment) : json({}, 400);
  }) as typeof fetch;

  /** The buyer pays: what Razorpay's window would hand back to the page. */
  pay(razorpayOrderId: string, status: RazorpayPayment['status'] = 'captured') {
    const id = `pay_${++this.n}`;
    this.payments.set(id, {
      id,
      order_id: razorpayOrderId,
      amount: this.orders.get(razorpayOrderId)!.amount,
      currency: 'INR',
      status,
    });
    return {
      razorpayPaymentId: id,
      razorpaySignature: paymentSignature(KEYS.keySecret, razorpayOrderId, id),
    };
  }
}

describe.skipIf(!integrationEnabled)('buying from a bot', () => {
  const razorpay = new FakeRazorpay();
  let ctx: TestContext;
  let seller: ChatUser;
  let bob: ChatUser;
  let cat: ChatUser;
  let listingId: string;
  let botId: string;
  let chatOf: (user: ChatUser) => Promise<string>;

  beforeAll(async () => {
    ctx = await createTestContext({
      env: { SELLER_SECRETS_KEY: 'k'.repeat(32) },
      sellerFetch: razorpay.fetch,
    });
  });
  beforeEach(async () => {
    await ctx.reset();
    razorpay.orders.clear();
    razorpay.payments.clear();
    razorpay.refunds.length = 0;
    razorpay.unreachable = false;
    seller = await makeUser(ctx, 'seller', 'Seller');
    bob = await makeUser(ctx, 'bob', 'Bob');
    cat = await makeUser(ctx, 'cat', 'Cat');
    const { prisma } = ctx.container;
    await prisma.subscription.create({
      data: {
        userId: seller.id,
        planKey: 'business_bots',
        interval: 'MONTHLY',
        status: 'ACTIVE',
        providerSubscriptionId: 'sub_seller',
        currentPeriodEnd: new Date(Date.now() + 86_400_000),
      },
    });
    const bot = await prisma.bot.create({
      data: {
        ownerId: seller.id,
        handle: 'shows_bot',
        name: 'Shows',
        emoji: '🎟️',
        instructions: 'Sell tickets',
        published: true,
      },
    });
    botId = bot.id;
    listingId = (
      await prisma.listing.create({
        data: { botId, title: 'Evening show', pricePaise: 20_000, quantity: 3 },
      })
    ).id;
    await request(ctx.app).put('/api/v1/shop/account').set(seller.auth).send(KEYS).expect(204);
    chatOf = async (user) =>
      (
        (await request(ctx.app).post(`/api/v1/bots/${botId}/chat`).set(user.auth).expect(200))
          .body as ConversationDto
      ).id;
  });
  afterAll(() => ctx?.close());

  const order = (user: ChatUser, chat: string, quantity = 1) =>
    request(ctx.app)
      .post('/api/v1/shop/orders')
      .set(user.auth)
      .send({ listingId, conversationId: chat, quantity });
  const place = async (user: ChatUser, quantity = 1) =>
    (await order(user, await chatOf(user), quantity).expect(201)).body as OrderCheckoutDto;
  const confirm = (user: ChatUser, id: string, proof: object) =>
    request(ctx.app).post(`/api/v1/shop/orders/${id}/confirm`).set(user.auth).send(proof);
  const stock = async () =>
    (await ctx.container.prisma.listing.findUniqueOrThrow({ where: { id: listingId } })).quantity;
  const lapse = (id: string) =>
    ctx.container.prisma.order.update({
      where: { id },
      data: { holdExpiresAt: new Date(Date.now() - 60_000) },
    });

  it('shows the store only to buyers, and only when the seller can take payments', async () => {
    const store = async (user: ChatUser) =>
      (await request(ctx.app).get(`/api/v1/shop/stores/${botId}`).set(user.auth).expect(200)).body;
    expect(await store(bob)).toMatchObject({
      buyable: true,
      items: [{ title: 'Evening show', pricePaise: 20_000, quantity: 3 }],
    });
    expect((await store(seller)).buyable).toBe(false);
    await ctx.container.prisma.sellerAccount.deleteMany();
    expect((await store(bob)).buyable).toBe(false);
    await ctx.container.prisma.bot.update({ where: { id: botId }, data: { published: false } });
    expect(await store(bob)).toEqual({ buyable: false, items: [] });
  });

  it('holds stock, charges the seller account, and lets go when cancelled or expired', async () => {
    const first = await place(bob, 2);
    expect(first).toMatchObject({
      keyId: KEYS.keyId,
      order: { status: 'PENDING', amountPaise: 40_000 },
    });
    expect(razorpay.orders.get(first.razorpayOrderId)?.amount).toBe(40_000);
    expect(await stock()).toBe(1);

    await request(ctx.app)
      .post(`/api/v1/shop/orders/${first.order.id}/cancel`)
      .set(bob.auth)
      .expect(200);
    expect(await stock()).toBe(3);

    const second = await place(bob, 3);
    expect(await stock()).toBe(0);
    await lapse(second.order.id);
    await ctx.container.orders.sweep();
    expect(await stock()).toBe(3);
    const row = await ctx.container.prisma.order.findUniqueOrThrow({
      where: { id: second.order.id },
    });
    expect(row.status).toBe('EXPIRED');
  });

  it('never sells more than there is, even when two people ask at once', async () => {
    const [bobChat, catChat] = [await chatOf(bob), await chatOf(cat)];
    const results = await Promise.all([order(bob, bobChat, 2), order(cat, catChat, 2)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await stock()).toBe(1);
    // Someone who already holds stock replaces that hold, so ask as the one who lost.
    const [loser, loserChat] = results[0].status === 409 ? [bob, bobChat] : [cat, catChat];
    const sold = await order(loser, loserChat, 3);
    expect(sold.status).toBe(409);
    expect(sold.body.error.message).toBe('Only 1 left');
  });

  it('only sells from the buyer’s own chat with that bot, and not to the seller', async () => {
    const mine = await chatOf(bob);
    await order(cat, mine).expect(404);
    await order(seller, await chatOf(seller)).expect(400);
    const other = await ctx.container.prisma.bot.create({
      data: {
        ownerId: seller.id,
        handle: 'other_bot',
        name: 'Other',
        emoji: '🤖',
        instructions: 'Hello there',
        published: true,
      },
    });
    const elsewhere = (
      await request(ctx.app).post(`/api/v1/bots/${other.id}/chat`).set(bob.auth).expect(200)
    ).body as ConversationDto;
    await order(bob, elsewhere.id).expect(400);
    expect(await stock()).toBe(3);
  });

  it('issues tickets and posts to the chat only after Razorpay confirms, once', async () => {
    const checkout = await place(bob, 2);
    const id = checkout.order.id;

    await confirm(bob, id, { razorpayPaymentId: 'pay_x', razorpaySignature: 'nope' }).expect(400);
    const unpaid = razorpay.pay(checkout.razorpayOrderId, 'created');
    await confirm(bob, id, unpaid).expect(409);
    expect(
      (await request(ctx.app).get(`/api/v1/shop/orders/${id}`).set(bob.auth)).body.tickets,
    ).toEqual([]);

    const proof = razorpay.pay(checkout.razorpayOrderId);
    await confirm(cat, id, proof).expect(404);
    const paid = (await confirm(bob, id, proof).expect(200)).body as OrderDto;
    expect(paid.status).toBe('PAID');
    expect(paid.tickets).toHaveLength(2);
    expect(new Set(paid.tickets.map((t) => t.code)).size).toBe(2);
    await confirm(bob, id, proof).expect(200);

    const chat = await chatOf(bob);
    const items = (
      await request(ctx.app).get(`/api/v1/conversations/${chat}/messages`).set(bob.auth)
    ).body.items as MessageDto[];
    const cards = items.filter((m) => m.metadata.order);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ senderId: null, metadata: { order: { id, quantity: 2 } } });
    expect(await stock()).toBe(1);
  });

  it('refuses a payment for the wrong amount, and one for another order', async () => {
    const checkout = await place(bob, 1);
    const other = await place(cat, 1);
    const proof = razorpay.pay(other.razorpayOrderId);
    await confirm(bob, checkout.order.id, proof).expect(400);

    const cheap = razorpay.pay(checkout.razorpayOrderId);
    razorpay.payments.get(cheap.razorpayPaymentId)!.amount = 100;
    await confirm(bob, checkout.order.id, cheap).expect(400);
    expect(await ctx.container.prisma.ticket.count()).toBe(0);
  });

  it('takes a late payment if the stock is still there, and refunds if it is not', async () => {
    const late = await place(bob, 1);
    await lapse(late.order.id);
    await ctx.container.orders.sweep();
    expect(await stock()).toBe(3);
    const paid = (await confirm(bob, late.order.id, razorpay.pay(late.razorpayOrderId)).expect(200))
      .body as OrderDto;
    expect(paid.status).toBe('PAID');
    expect(await stock()).toBe(2);

    const slow = await place(cat, 1);
    await lapse(slow.order.id);
    await ctx.container.orders.sweep();
    await ctx.container.prisma.listing.update({ where: { id: listingId }, data: { quantity: 0 } });
    const result = (
      await confirm(cat, slow.order.id, razorpay.pay(slow.razorpayOrderId)).expect(200)
    ).body as OrderDto;
    expect(result).toMatchObject({ status: 'REFUNDED', tickets: [] });
    expect(razorpay.refunds).toHaveLength(1);
    expect(razorpay.refunds[0]!.amount).toBe(20_000);
    expect(await stock()).toBe(0);
  });

  it('finds a buyer who paid and left, and does not release stock it cannot check', async () => {
    const gone = await place(bob, 1);
    razorpay.pay(gone.razorpayOrderId);
    await lapse(gone.order.id);
    await ctx.container.orders.sweep();
    const row = await ctx.container.prisma.order.findUniqueOrThrow({
      where: { id: gone.order.id },
      include: { tickets: true },
    });
    expect(row.status).toBe('PAID');
    expect(row.tickets).toHaveLength(1);

    const unsure = await place(cat, 1);
    await lapse(unsure.order.id);
    razorpay.unreachable = true;
    await ctx.container.orders.sweep();
    expect(
      (await ctx.container.prisma.order.findUniqueOrThrow({ where: { id: unsure.order.id } }))
        .status,
    ).toBe('PENDING');
  });
});
