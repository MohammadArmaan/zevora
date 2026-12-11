import { createHmac } from 'node:crypto';
import type { BillingOverview } from '@zevora/contracts';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeUser, type ChatUser } from '../../__tests__/chat.js';
import {
  createTestContext,
  integrationEnabled,
  type TestContext,
} from '../../__tests__/integration.js';
import { RazorpayProvider } from './razorpay.js';

const KEYS = { keyId: 'rzp_test_fake', keySecret: 'checkout-secret', webhookSecret: 'hook-secret' };
const sign = (secret: string, data: string) =>
  createHmac('sha256', secret).update(data).digest('hex');

describe.skipIf(!integrationEnabled)('billing and plan limits', () => {
  let ctx: TestContext;
  let ada: ChatUser;
  const calls: string[] = [];
  let ids = 0;

  /** Stands in for Razorpay's API; nothing leaves the machine. */
  const fakeFetch = ((url: string, init: RequestInit) => {
    calls.push(`${url.replace('https://api.razorpay.com/v1', '')} ${init.body as string}`);
    return Promise.resolve(Response.json({ id: `rzp_${++ids}` }));
  }) as typeof fetch;

  beforeAll(async () => {
    ctx = await createTestContext({
      billingProvider: new RazorpayProvider(KEYS, pino({ level: 'silent' }), fakeFetch),
    });
  });
  beforeEach(async () => {
    await ctx.reset();
    calls.length = 0;
    ada = await makeUser(ctx, 'ada', 'Ada');
  });
  afterAll(() => ctx?.close());

  const overview = async () =>
    (await request(ctx.app).get('/api/v1/billing').set(ada.auth).expect(200))
      .body as BillingOverview;

  const subscribe = async (planKey: string) =>
    (
      await request(ctx.app)
        .post('/api/v1/billing/subscriptions')
        .set(ada.auth)
        .send({ planKey, interval: 'monthly' })
        .expect(201)
    ).body.subscriptionId as string;

  const now = () => Math.floor(Date.now() / 1000);
  const webhook = (
    event: string,
    subscriptionId: string,
    options: { at?: number; eventId?: string; paymentId?: string; secret?: string } = {},
  ) => {
    const body = JSON.stringify({
      event,
      created_at: options.at ?? now(),
      payload: {
        subscription: { entity: { id: subscriptionId, current_end: now() + 30 * 86_400 } },
        ...(options.paymentId && {
          payment: {
            entity: {
              id: options.paymentId,
              amount: 30_000,
              currency: 'INR',
              method: 'upi',
              status: 'captured',
            },
          },
        }),
      },
    });
    return request(ctx.app)
      .post('/api/v1/billing/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', sign(options.secret ?? KEYS.webhookSecret, body))
      .set('X-Razorpay-Event-Id', options.eventId ?? `${event}-${subscriptionId}-${Math.random()}`)
      .send(body);
  };

  it('starts free and grants a plan only on a signed webhook', async () => {
    expect(await overview()).toMatchObject({ currentPlan: 'free', subscription: null });
    const id = await subscribe('business_bots');

    const verify = (razorpaySignature: string) =>
      request(ctx.app).post('/api/v1/billing/subscriptions/verify').set(ada.auth).send({
        razorpayPaymentId: 'pay_1',
        razorpaySubscriptionId: id,
        razorpaySignature,
      });
    await verify('forged').expect(400);
    await verify(sign(KEYS.keySecret, `pay_1|${id}`)).expect(204);
    expect((await overview()).currentPlan).toBe('free');

    await webhook('subscription.charged', id, { secret: 'wrong' }).expect(400);
    expect((await overview()).currentPlan).toBe('free');

    const charge = { eventId: 'evt_1', paymentId: 'pay_1' };
    await webhook('subscription.charged', id, charge).expect(200);
    await webhook('subscription.charged', id, charge).expect(200);
    const after = await overview();
    expect(after).toMatchObject({
      currentPlan: 'business_bots',
      subscription: { status: 'active', interval: 'monthly' },
    });
    expect(after.payments).toHaveLength(1);
  });

  it('ignores late events, allows grace, then drops to free', async () => {
    const id = await subscribe('business_bots');
    await webhook('subscription.activated', id).expect(200);

    await webhook('subscription.pending', id, { at: now() - 600 }).expect(200);
    expect((await overview()).subscription?.status).toBe('active');

    await webhook('subscription.pending', id, { at: now() + 1 }).expect(200);
    expect(await overview()).toMatchObject({
      currentPlan: 'business_bots',
      subscription: { status: 'past_due' },
    });

    await ctx.container.prisma.subscription.updateMany({
      data: { graceUntil: new Date(Date.now() - 1000) },
    });
    expect((await overview()).currentPlan).toBe('free');
  });

  it('keeps a cancelled plan until the period ends', async () => {
    const id = await subscribe('business_bots');
    await webhook('subscription.activated', id).expect(200);
    const cancel = () =>
      request(ctx.app).post('/api/v1/billing/subscriptions/cancel').set(ada.auth);
    await cancel().expect(204);
    await cancel().expect(409);
    expect(calls.at(-1)).toBe(`/subscriptions/${id}/cancel {"cancel_at_cycle_end":1}`);
    expect(await overview()).toMatchObject({
      currentPlan: 'business_bots',
      subscription: { status: 'cancelling' },
    });

    await ctx.container.prisma.subscription.updateMany({
      data: { currentPeriodEnd: new Date(Date.now() - 1000) },
    });
    expect((await overview()).currentPlan).toBe('free');
  });

  it('upgrades, and stops the old plan from charging', async () => {
    const small = await subscribe('business_bots');
    await webhook('subscription.activated', small).expect(200);
    const big = await subscribe('enterprise');
    expect((await overview()).currentPlan).toBe('business_bots');
    await webhook('subscription.activated', big).expect(200);

    expect((await overview()).currentPlan).toBe('enterprise');
    expect(calls.at(-1)).toBe(`/subscriptions/${small}/cancel {"cancel_at_cycle_end":0}`);
    await request(ctx.app)
      .post('/api/v1/billing/subscriptions')
      .set(ada.auth)
      .send({ planKey: 'business_bots', interval: 'monthly' })
      .expect(409);
  });

  it('refuses AI requests once the daily allowance is spent', async () => {
    const day = new Date().toISOString().slice(0, 10);
    await ctx.container.redis.set(`quota:ai:${ada.id}:${day}`, '30');
    const bots = ctx.container.bots as unknown as {
      gate: { require: (userId: string, busy: string) => Promise<void> };
    };
    await expect(bots.gate.require(ada.id, 'busy')).rejects.toMatchObject({
      code: 'PLAN_LIMIT_REACHED',
    });
    expect((await overview()).usage.aiRequestsToday).toBe(30);

    const id = await subscribe('business_bots');
    await webhook('subscription.activated', id).expect(200);
    await expect(bots.gate.require(ada.id, 'busy')).resolves.toBeUndefined();
  });
});
