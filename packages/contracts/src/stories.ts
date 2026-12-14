import { z } from 'zod';
import { idSchema } from './common';

export const STORY_HOURS = 24;
export const STORY_CAPTION_MAX = 500;
export const STORY_MAX_ACTIVE = 30;
export const STORY_MAX_ZOOM = 4;
export const STORY_VIDEO_MAX_MS = 60_000;
export const STORY_MEDIA_MAX_BYTES = 25 * 1024 * 1024;
export const STORY_AUDIO_MAX_BYTES = 10 * 1024 * 1024;

/** Instrumental loops that ship with the app (made for it, so free to use). */
export const STORY_TRACKS = [
  { id: 'sunrise', title: 'Sunrise', mood: 'Bright' },
  { id: 'midnight', title: 'Midnight', mood: 'Calm' },
  { id: 'bounce', title: 'Bounce', mood: 'Party' },
  { id: 'rain', title: 'Rain', mood: 'Soft' },
] as const;
export const storyTrackIdSchema = z.enum(['sunrise', 'midnight', 'bounce', 'rain']);

/** Applied when shown, so the original picture is never altered. */
export const STORY_FILTERS = {
  none: 'none',
  mono: 'grayscale(1) contrast(1.1)',
  warm: 'sepia(0.35) saturate(1.35)',
  cool: 'hue-rotate(15deg) saturate(1.1) brightness(1.05)',
  vivid: 'saturate(1.7) contrast(1.1)',
  fade: 'brightness(1.12) contrast(0.85) saturate(0.8)',
} as const;
export const storyFilterSchema = z.enum(['none', 'mono', 'warm', 'cool', 'vivid', 'fade']);
export type StoryFilter = z.infer<typeof storyFilterSchema>;

/** Backgrounds for text stories. */
export const STORY_BACKGROUNDS = {
  blue: 'linear-gradient(135deg,#1d4ed8,#38bdf8)',
  violet: 'linear-gradient(135deg,#6d28d9,#ec4899)',
  sunset: 'linear-gradient(135deg,#ea580c,#e11d48)',
  forest: 'linear-gradient(135deg,#065f46,#84cc16)',
  night: 'linear-gradient(135deg,#0f172a,#334155)',
} as const;
export const storyBackgroundSchema = z.enum(['blue', 'violet', 'sunset', 'forest', 'night']);
export type StoryBackground = z.infer<typeof storyBackgroundSchema>;

/** One-tap answers to a story. */
export const STORY_REACTIONS = ['❤️', '😂', '😮', '😢', '👏', '🔥'] as const;

/** A reply or reaction to a story; it arrives as a message in the direct chat. */
export const storyReplyInputSchema = z
  .object({
    text: z.string().trim().min(1).max(STORY_CAPTION_MAX),
    reaction: z.boolean().default(false),
    clientMessageId: idSchema,
  })
  .refine((v) => !v.reaction || (STORY_REACTIONS as readonly string[]).includes(v.text), {
    message: 'That is not one of the reactions',
    path: ['text'],
  });
export type StoryReplyInput = z.infer<typeof storyReplyInputSchema>;

/** What such a message remembers about the story, which is gone after a day. */
export const storyReferenceSchema = z.object({
  id: idSchema,
  authorId: idSchema,
  preview: z.string(),
  reaction: z.boolean(),
});
export type StoryReference = z.infer<typeof storyReferenceSchema>;

/** Form fields sent beside the files. */
export const createStoryInputSchema = z.object({
  caption: z.string().trim().max(STORY_CAPTION_MAX).default(''),
  filter: storyFilterSchema.default('none'),
  background: storyBackgroundSchema.default('blue'),
  trackId: storyTrackIdSchema.optional(),
  durationMs: z.coerce.number().int().min(0).optional(),
  /** Videos: how it was zoomed and moved inside the 9:16 frame (shares of the frame). */
  zoom: z.coerce.number().min(1).max(STORY_MAX_ZOOM).default(1),
  panX: z.coerce.number().min(-2).max(2).default(0),
  panY: z.coerce.number().min(-2).max(2).default(0),
  /** Where in the song to start. */
  audioStartMs: z.coerce.number().int().min(0).max(3_600_000).default(0),
});
export type CreateStoryInput = z.infer<typeof createStoryInputSchema>;

export const storyDtoSchema = z.object({
  id: idSchema,
  kind: z.enum(['PHOTO', 'VIDEO', 'TEXT']),
  mediaUrl: z.string().nullable(),
  audioUrl: z.string().nullable(),
  trackId: storyTrackIdSchema.nullable(),
  caption: z.string(),
  filter: storyFilterSchema,
  background: storyBackgroundSchema,
  durationMs: z.number().nullable(),
  /** Videos made since framing existed; null means show it the old way. */
  framing: z.object({ zoom: z.number(), x: z.number(), y: z.number() }).nullable().default(null),
  audioStartMs: z.number().int().default(0),
  createdAt: z.string(),
  seen: z.boolean(),
  /** Only on your own stories. */
  views: z.number().int().nullable(),
});
export type StoryDto = z.infer<typeof storyDtoSchema>;

export const storyGroupSchema = z.object({
  author: z.object({
    id: idSchema,
    displayName: z.string(),
    username: z.string().nullable(),
    avatarUrl: z.string().nullable(),
  }),
  mine: z.boolean(),
  /** Oldest first. */
  stories: z.array(storyDtoSchema),
});
export type StoryGroup = z.infer<typeof storyGroupSchema>;
export const storyFeedSchema = z.object({ items: z.array(storyGroupSchema) });
export const storyViewersSchema = z.object({
  items: z.array(
    z.object({
      id: idSchema,
      displayName: z.string(),
      avatarUrl: z.string().nullable(),
      viewedAt: z.string(),
    }),
  ),
});
