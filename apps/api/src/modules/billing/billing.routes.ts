import { createSubscriptionInputSchema, verifyCheckoutInputSchema } from '@zevora/contracts';
import express, { Router, type RequestHandler } from 'express';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { BillingService } from './billing.service.js';

/**
 * Called by the payment provider, not by a browser: the signature over the raw body is the
 * only credential, so this must be mounted before the JSON parser.
 */
export function billingWebhook(billing: BillingService): RequestHandler[] {
  return [
    express.raw({ type: () => true, limit: '256kb' }),
    async (req, res) => {
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      await billing.handleWebhook(
        body,
        req.get('x-razorpay-signature') ?? '',
        req.get('x-razorpay-event-id'),
      );
      res.json({ ok: true });
    },
  ];
}

/** Mounted at /api/v1. */
export function billingRouter({
  billing,
  limiter,
  requireAuth,
}: {
  billing: BillingService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const change = rateLimit(limiter, RULES.billingChange, (req) => authOf(req).userId);

  router.use('/billing', requireAuth);
  router.get('/billing', async (req, res) => {
    res.json(await billing.overview(authOf(req).userId));
  });
  router.post('/billing/subscriptions', change, async (req, res) => {
    const input = parse(createSubscriptionInputSchema, req.body);
    res.status(201).json(await billing.subscribe(authOf(req).userId, input));
  });
  router.post('/billing/subscriptions/verify', async (req, res) => {
    const input = parse(verifyCheckoutInputSchema, req.body);
    await billing.verifyCheckout(authOf(req).userId, input);
    res.status(204).end();
  });
  router.post('/billing/subscriptions/cancel', change, async (req, res) => {
    await billing.cancel(authOf(req).userId);
    res.status(204).end();
  });

  return router;
}
