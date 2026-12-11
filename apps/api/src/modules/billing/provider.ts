import type { BillingInterval } from '@zevora/contracts';

/** A provider event, reduced to what we act on. */
export interface BillingEvent {
  /** Unique per delivery, so a redelivery can be recognised. */
  id: string;
  type: string;
  at: Date;
  subscription?: { id: string; periodEnd: Date | null };
  payment?: {
    id: string;
    amountPaise: number;
    currency: string;
    method: string | null;
    status: string;
  };
}

export interface BillingProvider {
  /** Public key the browser needs to open checkout. */
  readonly keyId: string;
  createPlan(input: {
    name: string;
    amountPaise: number;
    interval: BillingInterval;
  }): Promise<string>;
  createSubscription(input: {
    planId: string;
    interval: BillingInterval;
    userId: string;
  }): Promise<string>;
  cancelSubscription(subscriptionId: string, options: { atPeriodEnd: boolean }): Promise<void>;
  verifyCheckout(input: { paymentId: string; subscriptionId: string; signature: string }): boolean;
  /** `null` when the signature does not match or the body is not an event. */
  readWebhook(body: Buffer, signature: string, eventId: string | undefined): BillingEvent | null;
}
