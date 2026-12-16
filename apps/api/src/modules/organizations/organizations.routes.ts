import {
  idSchema,
  organizationConfirmationSchema,
  organizationCreateInputSchema,
  organizationInputSchema,
  organizationInviteInputSchema,
  organizationRoleInputSchema,
} from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { OrganizationsService } from './organizations.service.js';

/** Mounted at /api/v1. */
export function organizationsRouter({
  organizations,
  limiter,
  requireAuth,
}: {
  organizations: OrganizationsService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const change = rateLimit(limiter, RULES.groupChange, (req) => authOf(req).userId);
  const invite = rateLimit(limiter, RULES.orgInvite, (req) => authOf(req).userId);
  const id = (value: unknown) => parse(idSchema, value);

  router.get('/organizations', requireAuth, async (req, res) => {
    res.json(await organizations.overview(authOf(req).userId));
  });
  router.post('/organizations', requireAuth, change, async (req, res) => {
    const { name, confirmation } = parse(organizationCreateInputSchema, req.body);
    res.status(201).json(await organizations.create(authOf(req).userId, name, confirmation));
  });
  router.patch('/organizations/:id', requireAuth, change, async (req, res) => {
    const { name } = parse(organizationInputSchema, req.body);
    res.json(await organizations.rename(authOf(req).userId, id(req.params.id), name));
  });
  router.delete('/organizations/:id', requireAuth, change, async (req, res) => {
    const { confirmation } = parse(organizationConfirmationSchema, req.body);
    await organizations.remove(authOf(req).userId, id(req.params.id), confirmation);
    res.status(204).end();
  });
  router.post('/organizations/:id/invites', requireAuth, invite, async (req, res) => {
    const { person } = parse(organizationInviteInputSchema, req.body);
    await organizations.invite(authOf(req).userId, id(req.params.id), person);
    res.status(204).end();
  });
  router.delete('/organizations/:id/invites/:inviteId', requireAuth, change, async (req, res) => {
    const { userId } = authOf(req);
    await organizations.cancelInvite(userId, id(req.params.id), id(req.params.inviteId));
    res.status(204).end();
  });
  router.patch('/organizations/:id/members/:userId', requireAuth, change, async (req, res) => {
    const { role } = parse(organizationRoleInputSchema, req.body);
    const { userId } = authOf(req);
    await organizations.setRole(userId, id(req.params.id), id(req.params.userId), role);
    res.status(204).end();
  });
  router.delete('/organizations/:id/members/:userId', requireAuth, change, async (req, res) => {
    const { userId } = authOf(req);
    await organizations.removeMember(userId, id(req.params.id), id(req.params.userId));
    res.status(204).end();
  });
  router.post('/organization-invites/:id/accept', requireAuth, change, async (req, res) => {
    const { confirmation } = parse(organizationConfirmationSchema, req.body);
    await organizations.accept(authOf(req).userId, id(req.params.id), confirmation);
    res.status(204).end();
  });
  router.delete('/organization-invites/:id', requireAuth, change, async (req, res) => {
    await organizations.decline(authOf(req).userId, id(req.params.id));
    res.status(204).end();
  });

  return router;
}
