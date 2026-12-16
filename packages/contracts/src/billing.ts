import { z } from 'zod';

export const PLAN_KEYS = ['free', 'business_bots', 'enterprise'] as const;
export const planKeySchema = z.enum(PLAN_KEYS);
export type PlanKey = z.infer<typeof planKeySchema>;
export const paidPlanKeySchema = planKeySchema.exclude(['free']);

export const billingIntervalSchema = z.enum(['monthly', 'yearly']);
export type BillingInterval = z.infer<typeof billingIntervalSchema>;

/** What a plan allows. The API enforces these; the web app only shows them. */
export const planLimitsSchema = z.object({
  businessBots: z.number().int().min(0),
  ordersPerMonth: z.number().int().min(0),
  promoMessagesPerMonth: z.number().int().min(0),
  aiRequestsPerDay: z.number().int().min(0),
  groupCallSize: z.number().int().min(2),
  whiteboard: z.boolean(),
  codeRunsPerMonth: z.number().int().min(0),
});
export type PlanLimits = z.infer<typeof planLimitsSchema>;

export const planSchema = z.object({
  key: planKeySchema,
  name: z.string(),
  tagline: z.string(),
  monthlyPaise: z.number().int(),
  yearlyPaise: z.number().int(),
  limits: planLimitsSchema,
});
export type PlanDto = z.infer<typeof planSchema>;

export const subscriptionSchema = z.object({
  planKey: planKeySchema,
  interval: billingIntervalSchema,
  /** `past_due`: a renewal failed and access continues until `accessUntil`. */
  status: z.enum(['active', 'past_due', 'cancelling']),
  accessUntil: z.iso.datetime().nullable(),
});
export type SubscriptionDto = z.infer<typeof subscriptionSchema>;

export const paymentSchema = z.object({
  id: z.string(),
  amountPaise: z.number().int(),
  currency: z.string(),
  status: z.string(),
  method: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type PaymentDto = z.infer<typeof paymentSchema>;

export const billingOverviewSchema = z.object({
  /** False when this server has no payment provider: plans are shown but cannot be bought. */
  configured: z.boolean(),
  plans: z.array(planSchema),
  currentPlan: planKeySchema,
  subscription: subscriptionSchema.nullable(),
  usage: z.object({
    aiRequestsToday: z.number().int(),
    aiRequestsPerDay: z.number().int(),
    /** The organisation raising your allowance above your own plan, if one is. */
    organization: z.string().nullable(),
  }),
  payments: z.array(paymentSchema),
});
export type BillingOverview = z.infer<typeof billingOverviewSchema>;

export const createSubscriptionInputSchema = z.object({
  planKey: paidPlanKeySchema,
  interval: billingIntervalSchema,
});
export type CreateSubscriptionInput = z.infer<typeof createSubscriptionInputSchema>;

/** What the web app needs to open Razorpay Checkout. */
export const checkoutSchema = z.object({
  keyId: z.string(),
  subscriptionId: z.string(),
  description: z.string(),
  email: z.string(),
  name: z.string(),
});
export type CheckoutDto = z.infer<typeof checkoutSchema>;

export const verifyCheckoutInputSchema = z.object({
  razorpayPaymentId: z.string().min(1).max(100),
  razorpaySubscriptionId: z.string().min(1).max(100),
  razorpaySignature: z.string().min(1).max(200),
});
export type VerifyCheckoutInput = z.infer<typeof verifyCheckoutInputSchema>;
