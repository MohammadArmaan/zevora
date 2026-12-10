import { pushSubscriptionSchema } from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import type { PushService } from './push.service.js';

/** Mounted at /api/v1. */
export function pushRouter({
  push,
  requireAuth,
}: {
  push: PushService;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();

  router.get('/push/key', requireAuth, (_req, res) => {
    res.json({ publicKey: push.publicKey });
  });

  router.put('/push/subscription', requireAuth, async (req, res) => {
    const { userId, sessionId } = authOf(req);
    await push.subscribe(userId, sessionId, parse(pushSubscriptionSchema, req.body));
    res.status(204).end();
  });

  router.delete('/push/subscription', requireAuth, async (req, res) => {
    const { endpoint } = parse(z.object({ endpoint: z.string().max(2000) }), req.body);
    await push.unsubscribe(authOf(req).userId, endpoint);
    res.status(204).end();
  });

  return router;
}
