import { z } from 'zod';
import { idSchema } from './common';

/** Public identity of a user inside conversations. Never includes email. */
export const userSummarySchema = z.object({
  id: idSchema,
  username: z.string().nullable(),
  displayName: z.string(),
  avatarUrl: z.string().nullable(),
});
export type UserSummary = z.infer<typeof userSummarySchema>;

export const conversationTypeSchema = z.enum(['DIRECT', 'GROUP', 'CHANNEL']);
export const conversationContextSchema = z.enum(['PERSONAL', 'PROFESSIONAL']);
export const memberRoleSchema = z.enum(['OWNER', 'ADMIN', 'MEMBER']);
export const messageTypeSchema = z.enum([
  'TEXT',
  'IMAGE',
  'VIDEO',
  'AUDIO',
  'DOCUMENT',
  'VOICE_NOTE',
  'LOCATION',
  'STICKER',
  'SYSTEM',
]);
export type ConversationType = z.infer<typeof conversationTypeSchema>;
export type MessageType = z.infer<typeof messageTypeSchema>;

export const MESSAGE_BODY_MAX = 4000;
export const GROUP_MEMBER_MAX = 256;
export const GROUP_TITLE_MAX = 80;

export const messageDtoSchema = z.object({
  id: idSchema,
  conversationId: idSchema,
  /** Per-conversation sequence number: the authoritative order. */
  seq: z.number().int().nonnegative(),
  senderId: idSchema.nullable(),
  type: messageTypeSchema,
  body: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  clientMessageId: idSchema,
  replyToMessageId: idSchema.nullable(),
  editedAt: z.string().nullable(),
  deletedForEveryone: z.boolean(),
  createdAt: z.string(),
});
export type MessageDto = z.infer<typeof messageDtoSchema>;

export const conversationMemberDtoSchema = z.object({
  user: userSummarySchema,
  role: memberRoleSchema,
});

export const conversationDtoSchema = z.object({
  id: idSchema,
  type: conversationTypeSchema,
  context: conversationContextSchema,
  title: z.string().nullable(),
  description: z.string().nullable(),
  /** For DIRECT conversations: the other person. */
  peer: userSummarySchema.nullable(),
  members: z.array(conversationMemberDtoSchema),
  lastSeq: z.number().int().nonnegative(),
  lastMessage: messageDtoSchema.nullable(),
  unreadCount: z.number().int().nonnegative(),
  mutedUntil: z.string().nullable(),
  pinnedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ConversationDto = z.infer<typeof conversationDtoSchema>;

export const conversationListSchema = z.object({ items: z.array(conversationDtoSchema) });
export const messagePageSchema = z.object({
  items: z.array(messageDtoSchema),
  /** True when older (or, for afterSeq, newer) messages remain. */
  hasMore: z.boolean(),
});
export type MessagePage = z.infer<typeof messagePageSchema>;

export const syncResponseSchema = z.object({
  serverTime: z.string(),
  conversations: z.array(conversationDtoSchema),
});

// ── Inputs ───────────────────────────────────────────────────────────────────

export const createDirectInputSchema = z.object({ userId: idSchema });

export const createGroupInputSchema = z.object({
  title: z.string().trim().min(1).max(GROUP_TITLE_MAX),
  memberIds: z
    .array(idSchema)
    .min(1)
    .max(GROUP_MEMBER_MAX - 1),
});
export type CreateGroupInput = z.infer<typeof createGroupInputSchema>;

/** What a client may set on a new message. The sender and sequence are always server-side. */
export const sendMessageBodySchema = z.object({
  clientMessageId: idSchema,
  type: z.literal('TEXT').default('TEXT'),
  body: z.string().trim().min(1).max(MESSAGE_BODY_MAX),
  replyToMessageId: idSchema.optional(),
});
export type SendMessageBody = z.infer<typeof sendMessageBodySchema>;

export const sendMessageInputSchema = sendMessageBodySchema.extend({
  conversationId: idSchema,
});
export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;

export const listMessagesQuerySchema = z
  .object({
    beforeSeq: z.coerce.number().int().positive().optional(),
    afterSeq: z.coerce.number().int().nonnegative().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((q) => q.beforeSeq === undefined || q.afterSeq === undefined, {
    message: 'Use either beforeSeq or afterSeq, not both',
  });

export const markReadInputSchema = z.object({
  conversationId: idSchema,
  upToSeq: z.number().int().nonnegative(),
});
export type MarkReadInput = z.infer<typeof markReadInputSchema>;

export const userSearchQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .min(2)
    .max(32)
    .transform((value) => value.replace(/^@/, '').toLowerCase()),
});

// ── Presence ────────────────────────────────────────────────────────────────

export const presenceStateSchema = z.enum(['online', 'away', 'offline']);
export type PresenceState = z.infer<typeof presenceStateSchema>;

export const presenceEntrySchema = z.object({
  userId: idSchema,
  state: presenceStateSchema,
  /** Only present when the user shares their last-seen time with you. */
  lastSeenAt: z.string().optional(),
});
export type PresenceEntry = z.infer<typeof presenceEntrySchema>;

export const presenceSubscribeInputSchema = z.object({
  userIds: z.array(idSchema).min(1).max(200),
});
