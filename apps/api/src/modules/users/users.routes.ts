import {
  AVATAR_MAX_BYTES,
  updatePreferencesInputSchema,
  updateProfileInputSchema,
  updateSettingsInputSchema,
  usernameInputSchema,
} from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import type { Env } from '../../config/env.js';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { AppError } from '../../lib/app-error.js';
import { clientIp } from '../../lib/client-ip.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { UsersService } from './users.service.js';

export interface UsersRouteDeps {
  env: Env;
  users: UsersService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}

/** Mounted at /api/v1. Every route acts on the authenticated user only. */
export function usersRouter({ env, users, limiter, requireAuth }: UsersRouteDeps): Router {
  const router = Router();
  const avatarUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: AVATAR_MAX_BYTES, files: 1, fields: 0 },
  }).single('avatar');

  router.use(['/me', '/users'], requireAuth);

  router.get('/me', async (req, res) => {
    res.json(await users.getMe(authOf(req).userId));
  });

  router.patch('/me/profile', async (req, res) => {
    res.json(
      await users.updateProfile(authOf(req).userId, parse(updateProfileInputSchema, req.body)),
    );
  });

  router.patch('/me/preferences', async (req, res) => {
    res.json(
      await users.updatePreferences(
        authOf(req).userId,
        parse(updatePreferencesInputSchema, req.body),
      ),
    );
  });

  router.patch('/me/settings', async (req, res) => {
    res.json(
      await users.updateSettings(authOf(req).userId, parse(updateSettingsInputSchema, req.body)),
    );
  });

  router.get(
    '/users/username-available',
    rateLimit(limiter, RULES.usernameCheck, (req) => authOf(req).userId),
    async (req, res) => {
      res.json(await users.usernameAvailability(req.query.u, authOf(req).userId));
    },
  );

  router.patch('/me/username', async (req, res) => {
    const { username } = parse(usernameInputSchema, req.body);
    res.json(await users.setUsername(authOf(req).userId, username, clientIp(req, env)));
  });

  router.put(
    '/me/avatar',
    rateLimit(limiter, RULES.avatarUpload, (req) => authOf(req).userId),
    avatarUpload,
    async (req, res) => {
      if (!req.file)
        throw new AppError('VALIDATION_FAILED', 'Attach an image in the "avatar" field');
      res.json(await users.setAvatar(authOf(req).userId, req.file, clientIp(req, env)));
    },
  );

  router.delete('/me/avatar', async (req, res) => {
    res.json(await users.removeAvatar(authOf(req).userId));
  });

  return router;
}
