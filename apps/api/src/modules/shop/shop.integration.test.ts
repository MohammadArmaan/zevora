import type { ShopDto } from '@zevora/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeUser, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';

const KEYS = { keyId: 'rzp_test_seller', keySecret: 'seller-secret-value' };

describe.skipIf(!integrationEnabled)('selling setup', () => {
  let ctx: TestContext;
  let ada: ChatUser;
  let bob: ChatUser;

  beforeAll(async () => {
    ctx = await createTestContext({
      env: { SELLER_SECRETS_KEY: 'k'.repeat(32) },
      // Accepts one key pair; nothing leaves the machine.
      sellerFetch: ((_url: string, init: RequestInit) => {
        const auth = (init.headers as Record<string, string>).Authorization;
        const good = `Basic ${Buffer.from(`${KEYS.keyId}:${KEYS.keySecret}`).toString('base64')}`;
        return Promise.resolve(new Response('{}', { status: auth === good ? 200 : 401 }));
      }) as typeof fetch,
    });
  });
  beforeEach(async () => {
    await ctx.reset();
    ada = await makeUser(ctx, 'ada', 'Ada');
    bob = await makeUser(ctx, 'bob', 'Bob');
  });
  afterAll(() => ctx?.close());

  const api = (user: ChatUser) => ({
    shop: async () =>
      (await request(ctx.app).get('/api/v1/shop').set(user.auth).expect(200)).body as ShopDto,
    connect: (keys: object) =>
      request(ctx.app).put('/api/v1/shop/account').set(user.auth).send(keys),
    sell: (botId: string) =>
      request(ctx.app)
        .post('/api/v1/shop/listings')
        .set(user.auth)
        .send({ botId, title: 'Evening show', pricePaise: 20_000, quantity: 50 }),
  });

  const bot = (user: ChatUser, handle: string) =>
    ctx.container.prisma.bot.create({
      data: { ownerId: user.id, handle, name: handle, emoji: '🎟️', instructions: 'Sell' },
    });

  /** A paid plan, without going through checkout. */
  const upgrade = (user: ChatUser) =>
    ctx.container.prisma.subscription.create({
      data: {
        userId: user.id,
        planKey: 'business_bots',
        interval: 'MONTHLY',
        status: 'ACTIVE',
        providerSubscriptionId: `sub_${user.id}`,
        currentPeriodEnd: new Date(Date.now() + 86_400_000),
      },
    });

  it('is only for plans that include selling', async () => {
    const { id } = await bot(ada, 'tickets');
    expect((await api(ada).shop()).allowedBots).toBe(0);
    await api(ada).connect(KEYS).expect(403);
    await api(ada).sell(id).expect(403);
  });

  it('checks seller keys and never gives the secret back', async () => {
    await upgrade(ada);
    await api(ada)
      .connect({ ...KEYS, keySecret: 'wrong-secret' })
      .expect(400);
    await api(ada).connect(KEYS).expect(204);

    const shop = await api(ada).shop();
    expect(shop.account).toEqual({ keyId: KEYS.keyId, live: false });
    expect(JSON.stringify(shop)).not.toContain(KEYS.keySecret);
    const row = await ctx.container.prisma.sellerAccount.findFirstOrThrow();
    expect(row.keySecretEnc).not.toContain(KEYS.keySecret);

    await request(ctx.app).delete('/api/v1/shop/account').set(ada.auth).expect(204);
    expect((await api(ada).shop()).account).toBeNull();
  });

  it('limits how many bots sell and keeps listings private to their owner', async () => {
    await upgrade(ada);
    await upgrade(bob);
    const bots = [];
    for (const handle of ['one', 'two', 'three', 'four']) bots.push(await bot(ada, handle));
    const listed: string[] = [];
    for (const { id } of bots.slice(0, 3)) {
      listed.push((await api(ada).sell(id).expect(201)).body.id);
    }
    await api(ada).sell(bots[3]!.id).expect(403);
    await api(ada).sell(bots[0]!.id).expect(201);

    await api(bob).sell(bots[0]!.id).expect(404);
    await request(ctx.app).delete(`/api/v1/shop/listings/${listed[0]}`).set(bob.auth).expect(404);
    expect((await api(bob).shop()).listings).toEqual([]);
  });
});
