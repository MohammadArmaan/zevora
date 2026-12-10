import {
  NOTES_AUDIO_MAX_BYTES,
  idSchema,
  notesConsentInputSchema,
  startNotesInputSchema,
} from '@zevora/contracts';
import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import { parse } from '../../lib/validate.js';
import { authOf } from '../../middleware/auth.js';
import type { CallNotesService } from './call-notes.service.js';

/** Mounted at /api/v1. */
export function callNotesRouter({
  notes,
  requireAuth,
}: {
  notes: CallNotesService;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const path = '/conversations/:id/call-notes';
  const id = (value: unknown) => parse(idSchema, value);
  // Held in memory only while it is transcribed.
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: NOTES_AUDIO_MAX_BYTES, files: 1, fields: 2 },
  }).single('audio');

  router.get(path, requireAuth, async (req, res) => {
    res.json(await notes.state(authOf(req).userId, id(req.params.id)));
  });

  router.post(path, requireAuth, async (req, res) => {
    const { botId } = parse(startNotesInputSchema, req.body);
    res.status(201).json(await notes.start(authOf(req).userId, id(req.params.id), botId));
  });

  router.put(`${path}/consent`, requireAuth, async (req, res) => {
    const { agree } = parse(notesConsentInputSchema, req.body);
    res.json(await notes.consent(authOf(req).userId, id(req.params.id), agree));
  });

  router.post(`${path}/audio`, requireAuth, upload, async (req, res) => {
    const file = req.file;
    if (!file || !/^audio\/(webm|ogg|mp4)/.test(file.mimetype)) {
      throw new AppError('VALIDATION_FAILED', 'Send a recording in the "audio" field');
    }
    const { at } = parse(z.object({ at: z.coerce.number().int().nonnegative() }), req.body);
    await notes.addAudio(authOf(req).userId, id(req.params.id), {
      buffer: file.buffer,
      mimeType: file.mimetype,
      at,
    });
    res.status(204).end();
  });

  router.post(`${path}/summary`, requireAuth, async (req, res) => {
    res.json(await notes.soFar(authOf(req).userId, id(req.params.id)));
  });

  router.delete(path, requireAuth, async (req, res) => {
    await notes.stop(authOf(req).userId, id(req.params.id));
    res.status(202).end();
  });

  return router;
}
