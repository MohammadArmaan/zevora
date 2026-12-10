import {
  aiChatSettingInputSchema,
  aiSuggestInputSchema,
  aiSummaryInputSchema,
} from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import type { AiService } from './ai.service.js';

/** Mounted at /api/v1. */
export function aiRouter({
  ai,
  requireAuth,
}: {
  ai: AiService;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const path = '/conversations/:id/ai';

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
