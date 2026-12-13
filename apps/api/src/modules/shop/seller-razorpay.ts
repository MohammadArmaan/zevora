import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';

export interface SellerKeys {
  keyId: string;
  keySecret: string;
}

export interface RazorpayPayment {
  id: string;
  order_id: string | null;
  amount: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
}

/** What Razorpay sends back to the browser after paying: proves the order and payment match. */
export function paymentSignature(secret: string, orderId: string, paymentId: string): string {
  return createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
}

export function signatureMatches(expected: string, given: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Talks to Razorpay as the seller, with the seller's own keys, so the money goes to them.
 * Everything here is a plain HTTPS call; `request` lets tests stand in for Razorpay.
 */
export class SellerRazorpay {
  constructor(
    private readonly logger: Logger,
    private readonly request: typeof fetch = fetch,
  ) {}

  createOrder(
    keys: SellerKeys,
    input: { amountPaise: number; receipt: string; notes: Record<string, string> },
  ): Promise<{ id: string }> {
    return this.call(keys, 'POST', '/orders', {
      amount: input.amountPaise,
      currency: 'INR',
      receipt: input.receipt,
      notes: input.notes,
    });
  }

  payment(keys: SellerKeys, paymentId: string): Promise<RazorpayPayment> {
    return this.call(keys, 'GET', `/payments/${encodeURIComponent(paymentId)}`);
  }

  async orderPayments(keys: SellerKeys, orderId: string): Promise<RazorpayPayment[]> {
    const result = await this.call<{ items: RazorpayPayment[] }>(
      keys,
      'GET',
      `/orders/${encodeURIComponent(orderId)}/payments`,
    );
    return result.items ?? [];
  }

  capture(keys: SellerKeys, paymentId: string, amountPaise: number): Promise<RazorpayPayment> {
    return this.call(keys, 'POST', `/payments/${encodeURIComponent(paymentId)}/capture`, {
      amount: amountPaise,
      currency: 'INR',
    });
  }

  refund(keys: SellerKeys, paymentId: string, amountPaise: number): Promise<{ id: string }> {
    return this.call(keys, 'POST', `/payments/${encodeURIComponent(paymentId)}/refund`, {
      amount: amountPaise,
    });
  }

  private async call<T>(
    keys: SellerKeys,
    method: 'GET' | 'POST',
    path: string,
    body?: object,
  ): Promise<T> {
    const auth = Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString('base64');
    let response: Response;
    try {
      response = await this.request(`https://api.razorpay.com/v1${path}`, {
        method,
        headers: {
          Authorization: `Basic ${auth}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      this.logger.warn({ err: error, path }, 'could not reach razorpay for a seller');
      throw new AppError('SERVICE_UNAVAILABLE', 'The payment service could not be reached.');
    }
    if (!response.ok) {
      this.logger.warn({ status: response.status, path }, 'razorpay refused a seller request');
      throw new AppError(
        response.status >= 500 ? 'SERVICE_UNAVAILABLE' : 'VALIDATION_FAILED',
        'The payment service did not accept that.',
      );
    }
    return (await response.json()) as T;
  }
}
