import { z } from 'zod';

export const ASSISTANT_NAME = 'Zevora AI';
/** Stands in for the assistant in `typing:update`; no real account has this id. */
export const ASSISTANT_ID = '00000000-0000-0000-0000-000000000000';
/** "@zevora" or "@zevoraAI", but not "@zevorafan" or an email address. */
export const ASSISTANT_MENTION = /(^|\s)@zevora(ai)?(?![a-z0-9_]|\.[a-z0-9_])/i;

export const AI_DRAFT_MAX = 1000;

export const aiSummaryInputSchema = z.object({
  /** Only messages after this one (what you missed). Omit for the recent conversation. */
  afterSeq: z.number().int().nonnegative().optional(),
});
export type AiSummaryInput = z.infer<typeof aiSummaryInputSchema>;
export const aiSummaryDtoSchema = z.object({
  summary: z.string(),
  messageCount: z.number().int().nonnegative(),
});
export type AiSummaryDto = z.infer<typeof aiSummaryDtoSchema>;

export const aiSuggestInputSchema = z.object({
  /** What is typed so far. Empty asks for reply ideas, otherwise for ways to finish it. */
  draft: z.string().max(AI_DRAFT_MAX).default(''),
});
export type AiSuggestInput = z.infer<typeof aiSuggestInputSchema>;
export const aiSuggestDtoSchema = z.object({ suggestions: z.array(z.string()).max(3) });
export type AiSuggestDto = z.infer<typeof aiSuggestDtoSchema>;

export const aiChatSettingInputSchema = z.object({ enabled: z.boolean() });
