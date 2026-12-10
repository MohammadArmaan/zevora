import { z } from 'zod';
import { idSchema } from './common';

/** One piece of speech sent for transcription; about 30 seconds of audio is far smaller. */
export const NOTES_AUDIO_MAX_BYTES = 3 * 1024 * 1024;

/** Zevora AI, or a bot that has been added to the chat. */
export const noteTakerIdSchema = z.union([z.literal('zevora'), idSchema]);
export const startNotesInputSchema = z.object({ botId: noteTakerIdSchema.default('zevora') });
export const notesConsentInputSchema = z.object({ agree: z.boolean() });

export const callNotesDtoSchema = z.object({
  id: idSchema,
  conversationId: idSchema,
  startedByName: z.string(),
  startedAt: z.string(),
  noteTaker: z.object({ id: z.string(), name: z.string(), emoji: z.string() }),
  /** People whose voice is being transcribed. */
  consented: z.array(idSchema),
  declined: z.array(idSchema),
  /** Stopped: browsers should send what they have; the summary is being written. */
  ending: z.boolean().default(false),
});
export type CallNotesDto = z.infer<typeof callNotesDtoSchema>;

export const callNotesStateSchema = z.object({
  /** False when this server has no speech-to-text, or AI is off in this chat. */
  available: z.boolean(),
  notes: callNotesDtoSchema.nullable(),
});
export type CallNotesState = z.infer<typeof callNotesStateSchema>;

export const callNotesSummarySchema = z.object({ summary: z.string() });
