import { z } from 'zod';
import { idSchema } from './common';

export const CHAT_NOTES_MAX = 800;
export const GROUP_DESCRIPTION_MAX = 500;

/** Group permissions, WhatsApp style. */
export const groupSettingsSchema = z.object({
  /** Announcement mode: everyone reads, only admins write. */
  onlyAdminsSend: z.boolean().default(false),
  onlyAdminsEditInfo: z.boolean().default(true),
  onlyAdminsAdd: z.boolean().default(true),
});
export type GroupSettings = z.infer<typeof groupSettingsSchema>;

export const updateGroupInputSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    description: z.string().trim().max(GROUP_DESCRIPTION_MAX),
    onlyAdminsSend: z.boolean(),
    onlyAdminsEditInfo: z.boolean(),
    onlyAdminsAdd: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, 'Nothing to update');
export type UpdateGroupInput = z.infer<typeof updateGroupInputSchema>;

export const addMembersInputSchema = z.object({ memberIds: z.array(idSchema).min(1).max(50) });
export const memberRoleInputSchema = z.object({ role: z.enum(['ADMIN', 'MEMBER']) });

/** How a bot (or Zevora AI, id "zevora") behaves in one particular chat. */
export const chatBotSettingsSchema = z.object({
  notes: z.string().trim().max(CHAT_NOTES_MAX).default(''),
  /** Also answer messages ending in "?" without being tagged. */
  answersQuestions: z.boolean().default(false),
});
export type ChatBotSettings = z.infer<typeof chatBotSettingsSchema>;
