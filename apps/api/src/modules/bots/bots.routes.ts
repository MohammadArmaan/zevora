import {
  botDraftInputSchema,
  botInputSchema,
  botPublishInputSchema,
  botTestInputSchema,
} from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import type { BotsService } from './bots.service.js';

/** Mounted at /api/v1. */
export function botsRouter({
  bots,
  limiter,
  requireAuth,
}: {
  bots: BotsService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const limit = (rule: (typeof RULES)[keyof typeof RULES]) =>
    rateLimit(limiter, rule, (req) => authOf(req).userId);
  const inChat = '/conversations/:id/bots/:botId';

  router.use('/bots', requireAuth);
  router.get('/bots', async (req, res) => {
    res.json({ items: await bots.list(authOf(req).userId) });
  });
  router.post('/bots', async (req, res) => {
    res.status(201).json(await bots.create(authOf(req).userId, parse(botInputSchema, req.body)));
  });
  router.get('/bots/search', limit(RULES.botSearch), async (req, res) => {
    const query = parse(z.string().max(40), req.query.q);
    res.json({ items: await bots.search(authOf(req).userId, query) });
  });
  router.post('/bots/:botId/chat', limit(RULES.conversationCreate), async (req, res) => {
    res.json(await bots.openChat(authOf(req).userId, String(req.params.botId)));
  });
  router.post('/bots/draft', async (req, res) => {
    const { description } = parse(botDraftInputSchema, req.body);
    res.json(await bots.draft(authOf(req).userId, description));
  });
  router.put('/bots/:botId', async (req, res) => {
    const input = parse(botInputSchema, req.body);
    res.json(await bots.update(authOf(req).userId, String(req.params.botId), input));
  });
  router.put('/bots/:botId/published', async (req, res) => {
    const { published } = parse(botPublishInputSchema, req.body);
    res.json(await bots.setPublished(authOf(req).userId, String(req.params.botId), published));
  });
  router.delete('/bots/:botId', async (req, res) => {
    await bots.remove(authOf(req).userId, String(req.params.botId));
    res.status(204).end();
  });
  router.post('/bots/:botId/test', async (req, res) => {
    const { message } = parse(botTestInputSchema, req.body);
    res.json({ reply: await bots.test(authOf(req).userId, String(req.params.botId), message) });
  });

  router.put(inChat, requireAuth, async (req, res) => {
    const { id, botId } = req.params;
    await bots.addToChat(authOf(req).userId, String(id), String(botId));
    res.status(204).end();
  });
  router.delete(inChat, requireAuth, async (req, res) => {
    const { id, botId } = req.params;
    await bots.removeFromChat(authOf(req).userId, String(id), String(botId));
    res.status(204).end();
  });

  return router;
}
