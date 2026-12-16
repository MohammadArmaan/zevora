import {
  codeRunInputSchema,
  idSchema,
  workspaceCreateInputSchema,
  workspaceUpdateInputSchema,
} from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { WorkspacesService } from './workspaces.service.js';

/** Mounted at /api/v1. */
export function workspacesRouter({
  workspaces,
  limiter,
  requireAuth,
}: {
  workspaces: WorkspacesService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const create = rateLimit(limiter, RULES.workspaceCreate, (req) => authOf(req).userId);
  const change = rateLimit(limiter, RULES.groupChange, (req) => authOf(req).userId);
  const run = rateLimit(limiter, RULES.codeRun, (req) => authOf(req).userId);
  const id = (value: unknown) => parse(idSchema, value);

  router.get('/workspaces', requireAuth, async (req, res) => {
    res.json(await workspaces.list(authOf(req).userId));
  });
  router.post('/workspaces', requireAuth, create, async (req, res) => {
    const input = parse(workspaceCreateInputSchema, req.body);
    res.status(201).json(await workspaces.create(authOf(req).userId, input));
  });
  router.get('/workspaces/:id', requireAuth, async (req, res) => {
    res.json(await workspaces.access(authOf(req).userId, id(req.params.id)));
  });
  router.patch('/workspaces/:id', requireAuth, change, async (req, res) => {
    const input = parse(workspaceUpdateInputSchema, req.body);
    res.json(await workspaces.update(authOf(req).userId, id(req.params.id), input));
  });
  router.delete('/workspaces/:id', requireAuth, change, async (req, res) => {
    await workspaces.remove(authOf(req).userId, id(req.params.id));
    res.status(204).end();
  });
  router.post('/workspaces/:id/run', requireAuth, run, async (req, res) => {
    const input = parse(codeRunInputSchema, req.body);
    res.json(await workspaces.run(authOf(req).userId, id(req.params.id), input));
  });

  return router;
}
