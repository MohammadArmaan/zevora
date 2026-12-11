import {
  aiChatSettingInputSchema,
  aiSuggestInputSchema,
  aiSummaryInputSchema,
} from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import type { AiService } from './ai.service.js';

/** Mounted at /api/v1. */
export function aiRouter({
  ai,
  limiter,
  requireAuth,
}: {
  ai: AiService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const path = '/conversations/:id/ai';

  router.post(
    '/ai/chat',
    requireAuth,
    rateLimit(limiter, RULES.conversationCreate, (req) => authOf(req).userId),
    async (req, res) => {
      res.json(await ai.openChat(authOf(req).userId));
    },
  );

  router.post(`${path}/summary`, requireAuth, async (req, res) => {
    const { afterSeq } = parse(aiSummaryInputSchema, req.body);
    res.json(await ai.summarise(authOf(req).userId, String(req.params.id), afterSeq));
  });

  router.post(`${path}/suggest`, requireAuth, async (req, res) => {
    const { draft } = parse(aiSuggestInputSchema, req.body);
    res.json(await ai.suggest(authOf(req).userId, String(req.params.id), draft));
  });

  router.put(path, requireAuth, async (req, res) => {
    const { enabled } = parse(aiChatSettingInputSchema, req.body);
    await ai.setEnabled(authOf(req).userId, String(req.params.id), enabled);
    res.status(204).end();
  });

  return router;
}
