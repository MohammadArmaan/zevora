import { z } from 'zod';
import { idSchema } from './common';

// ── Stickers, memes and GIFs ────────────────────────────────────────────────

export const STICKER_EDGE = 512;
export const STICKER_MAX = 200;
/** One picture, or a zip / .wastickers pack of them. */
export const STICKER_UPLOAD_MAX_BYTES = 12 * 1024 * 1024;

export const stickerDtoSchema = z.object({
  id: idSchema,
  pack: z.string(),
  url: z.string(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
});
export type StickerDto = z.infer<typeof stickerDtoSchema>;
export const stickerListSchema = z.object({ items: z.array(stickerDtoSchema) });
export const stickerFromMessageInputSchema = z.object({ messageId: idSchema });

export const memeTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** For the picker's thumbnail; captioning uses the same-origin copy. */
  previewUrl: z.string(),
  width: z.number().int(),
  height: z.number().int(),
});
export type MemeTemplate = z.infer<typeof memeTemplateSchema>;
export const memeListSchema = z.object({ items: z.array(memeTemplateSchema) });

/** Ready-made memes, grouped by where they come from. */
export const MEME_FEEDS = [
  'memes',
  'dankmemes',
  'wholesomememes',
  'ProgrammerHumor',
  'IndianDankMemes',
  'me_irl',
] as const;
export const memeFeedQuerySchema = z.object({ sub: z.enum(MEME_FEEDS).default('memes') });
export const memePostSchema = z.object({
  id: z.string(),
  title: z.string(),
  subreddit: z.string(),
  previewUrl: z.string(),
});
export type MemePost = z.infer<typeof memePostSchema>;
export const memeFeedSchema = z.object({ items: z.array(memePostSchema) });

export const gifSchema = z.object({ id: z.string(), title: z.string(), previewUrl: z.string() });
export type Gif = z.infer<typeof gifSchema>;
export const gifListSchema = z.object({
  /** False when no GIF provider key is set on the server. */
  available: z.boolean(),
  items: z.array(gifSchema),
});
export const gifQuerySchema = z.object({
  q: z.string().trim().max(80).default(''),
  /** Moving pictures, or stickers (GIFs with a see-through background). */
  kind: z.enum(['gif', 'sticker']).default('gif'),
});

// ── Bots ────────────────────────────────────────────────────────────────────

export const BOTS_PER_USER = 10;
export const BOTS_PER_CHAT = 5;
export const BOT_INSTRUCTIONS_MAX = 2000;

const notOurName = (value: string) => !/zevora/i.test(value);

export const botInputSchema = z.object({
  name: z.string().trim().min(2).max(40).refine(notOurName, 'That name is reserved'),
  handle: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9_]{1,28}bot$/, 'Letters, numbers and _, ending in "bot"')
    .refine(notOurName, 'That handle is reserved'),
  emoji: z.string().trim().min(1).max(16),
  about: z.string().trim().max(160).default(''),
  instructions: z.string().trim().min(10, 'Say what the bot should do').max(BOT_INSTRUCTIONS_MAX),
});
export type BotInput = z.infer<typeof botInputSchema>;

export const botDtoSchema = z.object({
  id: idSchema,
  name: z.string(),
  handle: z.string(),
  emoji: z.string(),
  about: z.string(),
  instructions: z.string(),
  /** Anyone can find and message it. */
  published: z.boolean().default(false),
});
export type BotDto = z.infer<typeof botDtoSchema>;
export const botPublishInputSchema = z.object({ published: z.boolean() });
export const botListSchema = z.object({ items: z.array(botDtoSchema) });

/** What everyone in a chat sees about a bot there (never its instructions). */
export const chatBotSchema = z.object({
  id: idSchema,
  name: z.string(),
  handle: z.string(),
  emoji: z.string(),
  mine: z.boolean(),
  /** This chat's settings for the bot; blank unless you manage the chat. */
  notes: z.string().default(''),
  answersQuestions: z.boolean().default(false),
});
export type ChatBot = z.infer<typeof chatBotSchema>;

export const botDraftInputSchema = z.object({ description: z.string().trim().min(5).max(600) });
export const botTestInputSchema = z.object({ message: z.string().trim().min(1).max(1000) });
export const botTestDtoSchema = z.object({ reply: z.string() });
