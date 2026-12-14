import {
  STORY_MEDIA_MAX_BYTES,
  createStoryInputSchema,
  idSchema,
  storyReplyInputSchema,
} from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { StoriesService } from './stories.service.js';

/** Mounted at /api/v1. */
export function storiesRouter({
  stories,
  limiter,
  requireAuth,
}: {
  stories: StoriesService;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const id = (value: unknown) => parse(idSchema, value);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: STORY_MEDIA_MAX_BYTES, files: 2, fields: 14 },
  }).fields([
    { name: 'media', maxCount: 1 },
    { name: 'audio', maxCount: 1 },
  ]);

  router.get('/stories', requireAuth, async (req, res) => {
    res.json({ items: await stories.feed(authOf(req).userId) });
  });

  router.post(
    '/stories',
    requireAuth,
    rateLimit(limiter, RULES.storyPost, (req) => authOf(req).userId),
    upload,
    async (req, res) => {
      const files = req.files as Record<string, Express.Multer.File[]> | undefined;
      const input = parse(createStoryInputSchema, req.body);
      res.status(201).json(
        await stories.create(authOf(req).userId, input, {
          media: files?.media?.[0],
          audio: files?.audio?.[0],
        }),
      );
    },
  );

  router.delete('/stories/:id', requireAuth, async (req, res) => {
    await stories.remove(authOf(req).userId, id(req.params.id));
    res.status(204).end();
  });

  router.post('/stories/:id/view', requireAuth, async (req, res) => {
    await stories.view(authOf(req).userId, id(req.params.id));
    res.status(204).end();
  });

  router.post(
    '/stories/:id/reply',
    requireAuth,
    rateLimit(limiter, RULES.messageSend, (req) => authOf(req).userId),
    async (req, res) => {
      const input = parse(storyReplyInputSchema, req.body);
      await stories.reply(authOf(req).userId, id(req.params.id), input);
      res.status(204).end();
    },
  );

  router.get('/stories/:id/viewers', requireAuth, async (req, res) => {
    res.json({ items: await stories.viewers(authOf(req).userId, id(req.params.id)) });
  });

  return router;
}
