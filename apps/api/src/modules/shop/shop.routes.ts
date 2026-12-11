import { idSchema, listingInputSchema, sellerKeysInputSchema } from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { ShopService } from './shop.service.js';

/** Mounted at /api/v1. */
export function shopRouter({
  shop,
  limiter,
  requireAuth,
}: {
  shop: ShopService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const keyChange = rateLimit(limiter, RULES.billingChange, (req) => authOf(req).userId);

  router.use('/shop', requireAuth);
  router.get('/shop', async (req, res) => {
    res.json(await shop.overview(authOf(req).userId));
  });
  router.put('/shop/account', keyChange, async (req, res) => {
    await shop.connect(authOf(req).userId, parse(sellerKeysInputSchema, req.body));
    res.status(204).end();
  });
  router.delete('/shop/account', async (req, res) => {
    await shop.disconnect(authOf(req).userId);
    res.status(204).end();
  });
  router.post('/shop/listings', async (req, res) => {
    const input = parse(listingInputSchema, req.body);
    res.status(201).json(await shop.create(authOf(req).userId, input));
  });
  router.put('/shop/listings/:id', async (req, res) => {
    const input = parse(listingInputSchema, req.body);
    res.json(await shop.update(authOf(req).userId, parse(idSchema, req.params.id), input));
  });
  router.delete('/shop/listings/:id', async (req, res) => {
    await shop.remove(authOf(req).userId, parse(idSchema, req.params.id));
    res.status(204).end();
  });

  return router;
}
