import { z } from 'zod';
import { idSchema } from './common';

/** Your own name for someone. Only you ever see it. */
export const ALIAS_MAX = 60;
export const REPORT_DETAILS_MAX = 1000;
/** How many of the reported person's latest messages are kept with a report. */
export const REPORT_EVIDENCE_MESSAGES = 20;

export const REPORT_REASONS = [
  { id: 'SPAM', label: 'Spam or advertising' },
  { id: 'HARASSMENT', label: 'Bullying or harassment' },
  { id: 'HATE', label: 'Hate speech' },
  { id: 'SEXUAL', label: 'Sexual or explicit content' },
  { id: 'SCAM', label: 'Scam or fraud' },
  { id: 'IMPERSONATION', label: 'Pretending to be someone else' },
  { id: 'SAFETY', label: 'Threats, self-harm or someone in danger' },
  { id: 'OTHER', label: 'Something else' },
] as const;

export const reportReasonSchema = z.enum([
  'SPAM',
  'HARASSMENT',
  'HATE',
  'SEXUAL',
  'SCAM',
  'IMPERSONATION',
  'SAFETY',
  'OTHER',
]);
export type ReportReason = z.infer<typeof reportReasonSchema>;

export const aliasInputSchema = z.object({
  /** Empty or null goes back to their own name. */
  name: z.string().trim().max(ALIAS_MAX).nullable(),
});

export const reportInputSchema = z.object({
  reason: reportReasonSchema,
  details: z.string().trim().max(REPORT_DETAILS_MAX).default(''),
  /** The chat it happened in; their recent messages there are attached to the report. */
  conversationId: idSchema.optional(),
  block: z.boolean().default(false),
});
export type ReportInput = z.input<typeof reportInputSchema>;

export const blockedListSchema = z.object({
  items: z.array(
    z.object({
      id: idSchema,
      displayName: z.string(),
      username: z.string().nullable(),
      avatarUrl: z.string().nullable(),
    }),
  ),
});
