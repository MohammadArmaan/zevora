import {
  addMembersInputSchema,
  chatBotSettingsSchema,
  idSchema,
  memberRoleInputSchema,
  updateGroupInputSchema,
} from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { GroupsService } from './groups.service.js';

/** Mounted at /api/v1. */
export function groupsRouter({
  groups,
  limiter,
  requireAuth,
}: {
  groups: GroupsService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const change = rateLimit(limiter, RULES.groupChange, (req) => authOf(req).userId);
  const id = (value: unknown) => parse(idSchema, value);

  router.patch('/conversations/:id', requireAuth, change, async (req, res) => {
    const input = parse(updateGroupInputSchema, req.body);
    res.json(await groups.update(authOf(req).userId, id(req.params.id), input));
  });
  router.post('/conversations/:id/members', requireAuth, change, async (req, res) => {
    const { memberIds } = parse(addMembersInputSchema, req.body);
    await groups.addMembers(authOf(req).userId, id(req.params.id), memberIds);
    res.status(204).end();
  });
  router.delete('/conversations/:id/members/:userId', requireAuth, change, async (req, res) => {
    await groups.removeMember(authOf(req).userId, id(req.params.id), id(req.params.userId));
    res.status(204).end();
  });
  router.patch('/conversations/:id/members/:userId', requireAuth, change, async (req, res) => {
    const { role } = parse(memberRoleInputSchema, req.body);
    await groups.setRole(authOf(req).userId, id(req.params.id), id(req.params.userId), role);
    res.status(204).end();
  });
  router.put('/conversations/:id/bot-settings/:botId', requireAuth, change, async (req, res) => {
    const botId = parse(z.union([z.literal('zevora'), idSchema]), req.params.botId);
    const input = parse(chatBotSettingsSchema, req.body);
    await groups.setBotSettings(authOf(req).userId, id(req.params.id), botId, input);
    res.status(204).end();
  });

  return router;
}
