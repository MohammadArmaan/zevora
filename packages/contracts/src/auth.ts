import { z } from 'zod';

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'Enter a valid email address' }).max(254));

/** Long passphrases are encouraged; the max bounds hashing cost (DoS protection). */
export const passwordSchema = z
  .string()
  .min(10, 'Use at least 10 characters')
  .max(128, 'Use at most 128 characters');

export const displayNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter your name')
  .max(64, 'Use at most 64 characters');

export const devicePlatformSchema = z.enum(['WEB', 'IOS', 'ANDROID', 'DESKTOP']);

export const deviceInfoSchema = z.object({
  platform: devicePlatformSchema.default('WEB'),
  label: z.string().trim().max(100).optional(),
});

export const registerInputSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
  timezone: z.string().max(64).optional(),
});
export type RegisterInput = z.infer<typeof registerInputSchema>;

export const loginInputSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password').max(128),
  device: deviceInfoSchema.default({ platform: 'WEB' }),
});
export type LoginInput = z.infer<typeof loginInputSchema>;

export const tokenInputSchema = z.object({ token: z.string().min(20).max(200) });
export type TokenInput = z.infer<typeof tokenInputSchema>;

/** The 6-digit code from the verification email (an alternative to opening its link). */
export const verifyEmailCodeInputSchema = z.object({
  email: emailSchema,
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});
export type VerifyEmailCodeInput = z.infer<typeof verifyEmailCodeInputSchema>;

export const emailInputSchema = z.object({ email: emailSchema });
export type EmailInput = z.infer<typeof emailInputSchema>;

export const resetPasswordInputSchema = z.object({
  token: z.string().min(20).max(200),
  newPassword: passwordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordInputSchema>;

export const changePasswordInputSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordInputSchema>;

/** Response of login / refresh. The refresh token travels only in an httpOnly cookie. */
export const authTokenResponseSchema = z.object({
  accessToken: z.string(),
  expiresIn: z.number().int(),
});
export type AuthTokenResponse = z.infer<typeof authTokenResponseSchema>;

export const sessionDtoSchema = z.object({
  id: z.string(),
  current: z.boolean(),
  device: z.object({
    platform: devicePlatformSchema,
    label: z.string().nullable(),
    userAgent: z.string().nullable(),
  }),
  ipAddress: z.string().nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string(),
});
export type SessionDto = z.infer<typeof sessionDtoSchema>;

/** Header the browser must send on cookie-authenticated endpoints (CSRF defence). */
export const CSRF_HEADER = 'x-zevora-csrf';
