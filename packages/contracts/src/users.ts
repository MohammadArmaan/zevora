import { z } from 'zod';
import { displayNameSchema } from './auth';
import { avatarPresetSchema, preferencesSchema } from './appearance';

export const RESERVED_USERNAMES = [
  'admin',
  'administrator',
  'root',
  'support',
  'help',
  'zevora',
  'zevoraai',
  'zevora.ai',
  'zevora_ai',
  'system',
  'api',
  'app',
  'me',
  'settings',
  'login',
  'logout',
  'register',
  'signup',
  'security',
  'billing',
  'null',
  'undefined',
] as const;

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, 'Use at least 3 characters')
  .max(30, 'Use at most 30 characters')
  .regex(/^[a-z0-9._]+$/, 'Use letters, numbers, dots and underscores only')
  .refine((value) => !/^[.]|[.]$|\.\./.test(value), 'Dots cannot be at the start, end or repeated')
  .refine(
    (value) => !(RESERVED_USERNAMES as readonly string[]).includes(value),
    'This username is reserved',
  );

export const visibilitySchema = z.enum(['EVERYONE', 'CONTACTS', 'NOBODY']);

export const timezoneSchema = z
  .string()
  .max(64)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'Unknown timezone');

export const meDtoSchema = z.object({
  id: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  username: z.string().nullable(),
  timezone: z.string(),
  locale: z.string(),
  hasPassword: z.boolean(),
  linkedProviders: z.array(z.string()),
  profile: z.object({
    displayName: z.string(),
    about: z.string().nullable(),
    motto: z.string().nullable(),
    avatarUrl: z.string().nullable(),
    avatarPreset: z.string().nullable(),
    preferences: preferencesSchema,
    lastSeenVisibility: visibilitySchema,
    profilePhotoVisibility: visibilitySchema,
    readReceiptsEnabled: z.boolean(),
  }),
  onboardingComplete: z.boolean(),
  createdAt: z.string(),
});
export type MeDto = z.infer<typeof meDtoSchema>;

export const updateProfileInputSchema = z
  .object({
    displayName: displayNameSchema,
    about: z.string().trim().max(160).nullable(),
    motto: z.string().trim().max(60).nullable(),
    /** Choosing a built-in avatar replaces an uploaded photo. */
    avatarPreset: avatarPresetSchema.nullable(),
    lastSeenVisibility: visibilitySchema,
    profilePhotoVisibility: visibilitySchema,
    readReceiptsEnabled: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');
export type UpdateProfileInput = z.infer<typeof updateProfileInputSchema>;

export const updateSettingsInputSchema = z
  .object({
    timezone: timezoneSchema,
    locale: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');
export type UpdateSettingsInput = z.infer<typeof updateSettingsInputSchema>;

export const usernameInputSchema = z.object({ username: usernameSchema });
export type UsernameInput = z.infer<typeof usernameInputSchema>;

export const usernameAvailabilitySchema = z.object({
  username: z.string(),
  available: z.boolean(),
  reason: z.string().optional(),
});
export type UsernameAvailability = z.infer<typeof usernameAvailabilitySchema>;

export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
