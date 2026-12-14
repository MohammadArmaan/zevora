import {
  STICKER_UPLOAD_MAX_BYTES,
  gifQuerySchema,
  memeFeedQuerySchema,
  stickerFromMessageInputSchema,
} from '@zevora/contracts';
import { Router, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import type { RateLimiter } from '../../infra/rate-limit.js';
import { AppError } from '../../lib/app-error.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import { rateLimit, RULES } from '../../middleware/rate-limit.js';
import type { ContentSource, RemoteFile } from './content-source.js';
import type { StickersService } from './stickers.service.js';

const sendFile = (res: Response, file: RemoteFile) => {
  res.set('Content-Type', file.mime).set('Cache-Control', 'private, max-age=86400').send(file.body);
};

/** Mounted at /api/v1: stickers, meme templates and GIFs. */
export function funRouter({
  stickers,
  content,
  limiter,
  requireAuth,
}: {
  stickers: StickersService;
  content: ContentSource;
  limiter: RateLimiter;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  router.use(['/stickers', '/fun'], requireAuth);
  const browse = rateLimit(limiter, RULES.funBrowse, (req) => authOf(req).userId);
  const adding = rateLimit(limiter, RULES.stickerUpload, (req) => authOf(req).userId);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: STICKER_UPLOAD_MAX_BYTES, files: 1, fields: 0 },
  }).single('file');

  router.get('/stickers', async (req, res) => {
    res.json({ items: await stickers.list(authOf(req).userId) });
  });
  router.post('/stickers', adding, upload, async (req, res) => {
    if (!req.file) throw new AppError('VALIDATION_FAILED', 'Attach a file in the "file" field');
    res.status(201).json({ items: await stickers.upload(authOf(req).userId, req.file) });
  });
  router.post('/stickers/from-message', adding, async (req, res) => {
    const { messageId } = parse(stickerFromMessageInputSchema, req.body);
    res.status(201).json({ items: [await stickers.fromMessage(authOf(req).userId, messageId)] });
  });
  router.delete('/stickers/:id', async (req, res) => {
    await stickers.remove(authOf(req).userId, String(req.params.id));
    res.status(204).end();
  });

  router.get('/fun/memes', browse, async (_req, res) => {
    res.json({ items: await content.memes() });
  });
  router.get('/fun/memes/:id/image', browse, async (req, res) => {
    sendFile(res, await content.memeImage(String(req.params.id)));
  });
  router.get('/fun/meme-feed', browse, async (req, res) => {
    const { sub } = parse(memeFeedQuerySchema, req.query);
    res.json({ items: await content.feed(sub) });
  });
  router.get('/fun/meme-feed/:id/image', browse, async (req, res) => {
    sendFile(res, await content.feedImage(String(req.params.id)));
  });
  router.get('/fun/gifs', browse, async (req, res) => {
    const { q, kind } = parse(gifQuerySchema, req.query);
    res.json({ available: content.hasGifs, items: await content.gifs(q, kind) });
  });
  router.get('/fun/gifs/:id/file', browse, async (req, res) => {
    sendFile(res, await content.gifFile(String(req.params.id)));
  });

  return router;
}
