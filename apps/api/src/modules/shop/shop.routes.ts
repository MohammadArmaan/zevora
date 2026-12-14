import {
  checkInInputSchema,
  confirmOrderInputSchema,
  idSchema,
  listingInputSchema,
  orderInputSchema,
  sellerKeysInputSchema,
} from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { OrdersService } from './orders.service.js';
import type { SalesService } from './sales.service.js';
import type { ShopService } from './shop.service.js';

/** Mounted at /api/v1. */
export function shopRouter({
  shop,
  orders,
  sales,
  limiter,
  requireAuth,
}: {
  shop: ShopService;
  orders: OrdersService;
  sales: SalesService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const keyChange = rateLimit(limiter, RULES.billingChange, (req) => authOf(req).userId);

  const door = rateLimit(limiter, RULES.checkIn, (req) => authOf(req).userId);
  const buying = rateLimit(limiter, RULES.orderCreate, (req) => authOf(req).userId);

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

  router.get('/shop/stores/:botId', async (req, res) => {
    res.json(await orders.store(authOf(req).userId, parse(idSchema, req.params.botId)));
  });
  router.post('/shop/orders', buying, async (req, res) => {
    res
      .status(201)
      .json(await orders.create(authOf(req).userId, parse(orderInputSchema, req.body)));
  });
  router.get('/shop/orders/:id', async (req, res) => {
    res.json(await orders.get(authOf(req).userId, parse(idSchema, req.params.id)));
  });
  router.post('/shop/orders/:id/confirm', async (req, res) => {
    const input = parse(confirmOrderInputSchema, req.body);
    res.json(await orders.confirm(authOf(req).userId, parse(idSchema, req.params.id), input));
  });
  router.post('/shop/orders/:id/cancel', async (req, res) => {
    res.json(await orders.cancel(authOf(req).userId, parse(idSchema, req.params.id)));
  });

  router.get('/shop/sales', async (req, res) => {
    const { cursor, listingId } = req.query;
    res.json(
      await sales.overview(authOf(req).userId, {
        cursor: cursor === undefined ? undefined : parse(idSchema, cursor),
        listingId: listingId === undefined ? undefined : parse(idSchema, listingId),
      }),
    );
  });
  router.get('/shop/sales/export', async (req, res) => {
    res
      .type('text/csv')
      .set('Content-Disposition', 'attachment; filename="zevora-sales.csv"')
      .send(await sales.exportCsv(authOf(req).userId));
  });
  router.post('/shop/sales/check-in', door, async (req, res) => {
    const { code } = parse(checkInInputSchema, req.body);
    res.json(await sales.checkIn(authOf(req).userId, code));
  });
  router.post('/shop/sales/orders/:id/refund', keyChange, async (req, res) => {
    await orders.refund(authOf(req).userId, parse(idSchema, req.params.id));
    res.status(204).end();
  });

  return router;
}
