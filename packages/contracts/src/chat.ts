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

/** Edits are allowed shortly after sending; "delete for everyone" a bit longer. */
export const MESSAGE_EDIT_WINDOW_MS = 15 * 60 * 1000;
export const MESSAGE_DELETE_EVERYONE_WINDOW_MS = 48 * 60 * 60 * 1000;
export const FORWARD_MAX_TARGETS = 5;
export const MENTIONS_MAX = 20;

export const reactionSummarySchema = z.object({
  emoji: z.string(),
  userIds: z.array(idSchema),
});
export type ReactionSummary = z.infer<typeof reactionSummarySchema>;

/** A small quoted preview of the message being replied to, so bubbles render without extra lookups. */
export const replyPreviewSchema = z.object({
  id: idSchema,
  senderId: idSchema.nullable(),
  type: messageTypeSchema,
  body: z.string().nullable(),
  deletedForEveryone: z.boolean(),
});
export type ReplyPreview = z.infer<typeof replyPreviewSchema>;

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
  replyTo: replyPreviewSchema.nullable(),
  forwarded: z.boolean(),
  reactions: z.array(reactionSummarySchema),
  editedAt: z.string().nullable(),
  deletedForEveryone: z.boolean(),
  createdAt: z.string(),
});
export type MessageDto = z.infer<typeof messageDtoSchema>;

export const conversationMemberDtoSchema = z.object({
  user: userSummarySchema,
  role: memberRoleSchema,
  /** Receipt watermarks: this person has received / read everything up to these sequence numbers. */
  lastDeliveredSeq: z.number().int().nonnegative(),
  lastReadSeq: z.number().int().nonnegative(),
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
  /** Users @-mentioned in the body. Validated against conversation members on the server. */
  mentions: z.array(idSchema).max(MENTIONS_MAX).optional(),
});
export type SendMessageBody = z.infer<typeof sendMessageBodySchema>;

export const sendMessageInputSchema = sendMessageBodySchema.extend({
  conversationId: idSchema,
});
export type SendMessageInput = z.infer<typeof sendMessageInputSchema>;

export const editMessageInputSchema = z.object({
  messageId: idSchema,
  body: z.string().trim().min(1).max(MESSAGE_BODY_MAX),
});
export type EditMessageInput = z.infer<typeof editMessageInputSchema>;

export const deleteMessageInputSchema = z.object({
  messageId: idSchema,
  scope: z.enum(['me', 'everyone']),
});
export type DeleteMessageInput = z.infer<typeof deleteMessageInputSchema>;

/** `emoji: null` removes your reaction. */
export const reactInputSchema = z.object({
  messageId: idSchema,
  emoji: z
    .string()
    .min(1)
    .max(32)
    .regex(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u, 'Must be an emoji')
    .nullable(),
});
export type ReactInput = z.infer<typeof reactInputSchema>;

export const forwardInputSchema = z.object({
  messageId: idSchema,
  conversationIds: z.array(idSchema).min(1).max(FORWARD_MAX_TARGETS),
});
export type ForwardInput = z.infer<typeof forwardInputSchema>;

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
