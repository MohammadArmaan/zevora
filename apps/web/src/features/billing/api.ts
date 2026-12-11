'use client';

import {
  billingOverviewSchema,
  checkoutSchema,
  type CreateSubscriptionInput,
  type VerifyCheckoutInput,
} from '@zevora/contracts';
import { api } from '@/lib/api/client';

export const billingKey = ['billing'] as const;

export const billingApi = {
  overview: () => api('/billing', { schema: billingOverviewSchema }),
  subscribe: (input: CreateSubscriptionInput) =>
    api('/billing/subscriptions', { method: 'POST', body: input, schema: checkoutSchema }),
  verify: (input: VerifyCheckoutInput) =>
    api('/billing/subscriptions/verify', { method: 'POST', body: input }),
  cancel: () => api('/billing/subscriptions/cancel', { method: 'POST' }),
};
