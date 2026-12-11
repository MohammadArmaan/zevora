import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { BillingInterval } from '@zevora/contracts';
import { z } from 'zod';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';
import type { BillingEvent, BillingProvider } from './provider.js';

const API = 'https://api.razorpay.com/v1';
/** Razorpay wants a fixed number of cycles; this is ten years either way. */
const CYCLES: Record<BillingInterval, number> = { monthly: 120, yearly: 10 };

const created = z.object({ id: z.string().min(1) });

const webhookSchema = z.object({
  event: z.string(),
  created_at: z.number(),
  payload: z.object({
    subscription: z
      .object({ entity: z.object({ id: z.string(), current_end: z.number().nullish() }) })
      .optional(),
    payment: z
      .object({
        entity: z.object({
          id: z.string(),
          amount: z.number().int(),
          currency: z.string(),
          method: z.string().nullish(),
          status: z.string(),
        }),
      })
      .optional(),
  }),
});

export interface RazorpayKeys {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}

const matches = (secret: string, data: string | Buffer, signature: string) => {
  const expected = Buffer.from(createHmac('sha256', secret).update(data).digest('hex'));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

export class RazorpayProvider implements BillingProvider {
  constructor(
    private readonly keys: RazorpayKeys,
    private readonly logger: Logger,
    private readonly request: typeof fetch = fetch,
  ) {}

  get keyId() {
    return this.keys.keyId;
  }

  private async post(path: string, body: unknown): Promise<unknown> {
    const auth = Buffer.from(`${this.keys.keyId}:${this.keys.keySecret}`).toString('base64');
    const unavailable = new AppError(
      'SERVICE_UNAVAILABLE',
      'The payment service could not be reached. Please try again.',
    );
    let response: Response;
    try {
      response = await this.request(`${API}${path}`, {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      this.logger.error({ err: error, path }, 'razorpay request failed');
      throw unavailable;
    }
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 500);
      this.logger.error({ path, status: response.status, detail }, 'razorpay rejected a request');
      throw unavailable;
    }
    return response.json();
  }

  async createPlan(input: { name: string; amountPaise: number; interval: BillingInterval }) {
    const plan = await this.post('/plans', {
      period: input.interval,
      interval: 1,
      item: { name: input.name, amount: input.amountPaise, currency: 'INR' },
    });
    return created.parse(plan).id;
  }

  async createSubscription(input: { planId: string; interval: BillingInterval; userId: string }) {
    const subscription = await this.post('/subscriptions', {
      plan_id: input.planId,
      total_count: CYCLES[input.interval],
      customer_notify: 1,
      notes: { userId: input.userId },
    });
    return created.parse(subscription).id;
  }

  async cancelSubscription(subscriptionId: string, options: { atPeriodEnd: boolean }) {
    await this.post(`/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, {
      cancel_at_cycle_end: options.atPeriodEnd ? 1 : 0,
    });
  }

  verifyCheckout(input: { paymentId: string; subscriptionId: string; signature: string }) {
    const data = `${input.paymentId}|${input.subscriptionId}`;
    return matches(this.keys.keySecret, data, input.signature);
  }

  readWebhook(body: Buffer, signature: string, eventId: string | undefined): BillingEvent | null {
    if (!matches(this.keys.webhookSecret, body, signature)) return null;
    let json: unknown;
    try {
      json = JSON.parse(body.toString('utf8'));
    } catch {
      return null;
    }
    const parsed = webhookSchema.safeParse(json);
    if (!parsed.success) return null;
    const { event, created_at, payload } = parsed.data;
    const subscription = payload.subscription?.entity;
    const payment = payload.payment?.entity;
    return {
      id: eventId || createHash('sha256').update(body).digest('hex'),
      type: event,
      at: new Date(created_at * 1000),
      ...(subscription && {
        subscription: {
          id: subscription.id,
          periodEnd: subscription.current_end ? new Date(subscription.current_end * 1000) : null,
        },
      }),
      ...(payment && {
        payment: {
          id: payment.id,
          amountPaise: payment.amount,
          currency: payment.currency,
          method: payment.method ?? null,
          status: payment.status,
        },
      }),
    };
  }
}
