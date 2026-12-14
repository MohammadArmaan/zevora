import { disappearInputSchema, hideChatInputSchema, idSchema } from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { ChatControlsService } from './controls.service.js';

/** Mounted at /api/v1. */
export function controlsRouter({
  controls,
  limiter,
  requireAuth,
}: {
  controls: ChatControlsService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const change = rateLimit(limiter, RULES.groupChange, (req) => authOf(req).userId);
  const id = (value: unknown) => parse(idSchema, value);

  router.put('/conversations/:id/hidden', requireAuth, change, async (req, res) => {
    const { hidden } = parse(hideChatInputSchema, req.body);
    res.json(await controls.setHidden(authOf(req).userId, id(req.params.id), hidden));
  });
  router.delete('/conversations/:id', requireAuth, change, async (req, res) => {
    await controls.deleteForMe(authOf(req).userId, id(req.params.id));
    res.status(204).end();
  });
  router.put('/conversations/:id/disappearing', requireAuth, change, async (req, res) => {
    const { seconds } = parse(disappearInputSchema, req.body);
    res.json(await controls.setDisappearing(authOf(req).userId, id(req.params.id), seconds));
  });
  return router;
}
