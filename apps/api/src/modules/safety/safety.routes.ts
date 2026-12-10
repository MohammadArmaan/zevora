import { aliasInputSchema, idSchema, reportInputSchema } from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { SafetyService } from './safety.service.js';

/** Mounted at /api/v1. */
export function safetyRouter({
  safety,
  limiter,
  requireAuth,
}: {
  safety: SafetyService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const id = (value: unknown) => parse(idSchema, value);

  router.get('/blocks', requireAuth, async (req, res) => {
    res.json({ items: await safety.blocked(authOf(req).userId) });
  });

  router.put('/users/:id/block', requireAuth, async (req, res) => {
    await safety.block(authOf(req).userId, id(req.params.id));
    res.status(204).end();
  });

  router.delete('/users/:id/block', requireAuth, async (req, res) => {
    await safety.unblock(authOf(req).userId, id(req.params.id));
    res.status(204).end();
  });

  router.put('/users/:id/alias', requireAuth, async (req, res) => {
    const { name } = parse(aliasInputSchema, req.body);
    await safety.setAlias(authOf(req).userId, id(req.params.id), name || null);
    res.status(204).end();
  });

  router.post(
    '/users/:id/report',
    requireAuth,
    rateLimit(limiter, RULES.report, (req) => authOf(req).userId),
    async (req, res) => {
      const input = parse(reportInputSchema, req.body);
      await safety.report(authOf(req).userId, id(req.params.id), input);
      res.status(201).end();
    },
  );

  return router;
}
