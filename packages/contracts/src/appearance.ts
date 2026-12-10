import { z } from 'zod';

/** App accent colours. Ultramarine is the default; the rest are calm, never neon. */
export const ACCENTS = [
  'ultramarine',
  'azure',
  'teal',
  'emerald',
  'violet',
  'rose',
  'crimson',
  'amber',
  'graphite',
] as const;
export const accentSchema = z.enum(ACCENTS);
export type Accent = z.infer<typeof accentSchema>;

export const AVATAR_PRESET_COUNT = 36;
/** Built-in avatars are named p01 … p36. */
export const avatarPresetSchema = z
  .string()
  .regex(/^p\d{2}$/)
  .refine(
    (v) => Number(v.slice(1)) >= 1 && Number(v.slice(1)) <= AVATAR_PRESET_COUNT,
    'Unknown avatar',
  );

/** A chat background: a built-in design, a flat colour, or the person's own picture. */
export const wallpaperInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('preset'), id: z.string().regex(/^[a-z0-9-]{1,24}$/) }),
  z.object({ kind: z.literal('color'), value: z.string().regex(/^#[0-9a-fA-F]{6}$/) }),
  z.object({ kind: z.literal('image'), assetId: z.uuid() }),
]);
export type WallpaperInput = z.infer<typeof wallpaperInputSchema>;

/** What the client receives: images come with a (signed, time-limited) url. */
export const wallpaperDtoSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('preset'), id: z.string() }),
  z.object({ kind: z.literal('color'), value: z.string() }),
  z.object({ kind: z.literal('image'), assetId: z.string(), url: z.string() }),
]);
export type WallpaperDto = z.infer<typeof wallpaperDtoSchema>;

export const chatAppearanceInputSchema = z.object({
  wallpaper: wallpaperInputSchema.nullable(),
  /** Overrides the app accent inside this chat only. */
  accent: accentSchema.nullable(),
});
export type ChatAppearanceInput = z.infer<typeof chatAppearanceInputSchema>;

export const chatAppearanceDtoSchema = z.object({
  wallpaper: wallpaperDtoSchema.nullable(),
  accent: accentSchema.nullable(),
});
export type ChatAppearanceDto = z.infer<typeof chatAppearanceDtoSchema>;

const preferenceFields = {
  accent: accentSchema,
  fontSize: z.enum(['sm', 'md', 'lg']),
  density: z.enum(['comfortable', 'compact']),
  reduceMotion: z.boolean(),
  /** Default for chats that have no look of their own. */
  defaultWallpaper: wallpaperInputSchema
    .refine((w) => w.kind !== 'image', 'Pictures are set per chat')
    .nullable(),
  enterToSend: z.boolean(),
  linkPreviews: z.boolean(),
  messageSounds: z.boolean(),
  desktopNotifications: z.boolean(),
  notificationPreview: z.boolean(),
  /** A short email when you have unread messages and are away from the app. */
  emailNotifications: z.boolean(),
  /** How Zevora AI talks to you. */
  aiTone: z.enum(['roast', 'chill']),
  /** Zevora AI answers for you when you are busy. Replies are always labelled as automatic. */
  autoReply: z.object({
    enabled: z.boolean(),
    when: z.enum(['away', 'always']),
    /** In groups, only when someone @mentions you. */
    groups: z.boolean(),
    instructions: z.string().max(1000),
    /** Per-chat override of `enabled`. */
    chats: z.record(z.string().max(64), z.enum(['on', 'off'])),
  }),
};

/** Look-and-behaviour settings. Every field has a default, so `{}` is a valid, complete set. */
export const preferencesSchema = z.object({
  accent: preferenceFields.accent.default('ultramarine'),
  fontSize: preferenceFields.fontSize.default('md'),
  density: preferenceFields.density.default('comfortable'),
  reduceMotion: preferenceFields.reduceMotion.default(false),
  defaultWallpaper: preferenceFields.defaultWallpaper.default(null),
  enterToSend: preferenceFields.enterToSend.default(true),
  linkPreviews: preferenceFields.linkPreviews.default(true),
  messageSounds: preferenceFields.messageSounds.default(true),
  desktopNotifications: preferenceFields.desktopNotifications.default(false),
  notificationPreview: preferenceFields.notificationPreview.default(true),
  emailNotifications: preferenceFields.emailNotifications.default(true),
  aiTone: preferenceFields.aiTone.default('roast'),
  autoReply: preferenceFields.autoReply.default({
    enabled: false,
    when: 'away',
    groups: false,
    instructions: '',
    chats: {},
  }),
});
export type Preferences = z.infer<typeof preferencesSchema>;

/** A patch: only the fields present change (no defaults are filled in). */
export const updatePreferencesInputSchema = z
  .object(preferenceFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesInputSchema>;
