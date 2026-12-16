import { z } from 'zod';
import { chatAppearanceDtoSchema } from './appearance';
import { idSchema } from './common';
import { chatBotSchema } from './expression';
import { groupSettingsSchema } from './groups';

/** Public identity of a user inside conversations. Never includes email. */
export const userSummarySchema = z.object({
  id: idSchema,
  username: z.string().nullable(),
  displayName: z.string(),
  /** An https link, or `preset:p07` for one of the built-in avatars. */
  avatarUrl: z.string().nullable(),
  about: z.string().nullable().default(null),
  motto: z.string().nullable().default(null),
  /** When they joined Zevora. */
  memberSince: z.string().nullable().default(null),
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
  'CONTACT',
  'POLL',
  'EVENT',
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

// ── Attachments, location, link previews ────────────────────────────────────

export const attachmentKindSchema = z.enum(['IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT']);
export type AttachmentKind = z.infer<typeof attachmentKindSchema>;

const MB = 1024 * 1024;
/** Per-kind upload limits (bytes). Images are re-encoded smaller on the server. */
export const ATTACHMENT_MAX_BYTES: Record<AttachmentKind, number> = {
  IMAGE: 16 * MB,
  VIDEO: 50 * MB,
  AUDIO: 16 * MB,
  DOCUMENT: 25 * MB,
};
export const ATTACHMENTS_MAX_PER_MESSAGE = 10;
export const CAPTION_MAX = 1024;
export const VOICE_NOTE_MAX_MS = 5 * 60 * 1000;

export const attachmentDtoSchema = z.object({
  id: idSchema,
  kind: attachmentKindSchema,
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  fileName: z.string().nullable(),
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  /** Time-limited signed URLs; refresh through `GET /media/:id/url` if one has expired. */
  url: z.string(),
  thumbUrl: z.string().nullable(),
});
export type AttachmentDto = z.infer<typeof attachmentDtoSchema>;

export const locationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  /** Metres, as reported by the device. */
  accuracy: z.number().min(0).max(100_000).optional(),
  label: z.string().trim().max(100).optional(),
});
export type Location = z.infer<typeof locationSchema>;

/** A shared Zevora person. Only what is already public through search. */
export const contactSchema = z.object({
  userId: idSchema,
  displayName: z.string().max(100),
  username: z.string().nullable(),
});
export type ContactCard = z.infer<typeof contactSchema>;

export const POLL_OPTIONS_MIN = 2;
export const POLL_OPTIONS_MAX = 12;
/** What the sender writes; the server turns each option into `{ id, text }`. */
export const pollInputSchema = z.object({
  question: z.string().trim().min(1).max(200),
  options: z.array(z.string().trim().min(1).max(100)).min(POLL_OPTIONS_MIN).max(POLL_OPTIONS_MAX),
  multiple: z.boolean().default(false),
});
export const pollSchema = z.object({
  question: z.string(),
  options: z.array(z.object({ id: z.string(), text: z.string() })),
  multiple: z.boolean(),
});
export type Poll = z.infer<typeof pollSchema>;

export const eventInputSchema = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  startsAt: z.iso.datetime({ offset: true }),
  place: z.string().trim().max(150).optional(),
});
export type EventInfo = z.infer<typeof eventInputSchema>;
export const RSVP_VALUES = ['GOING', 'MAYBE', 'NOT_GOING'] as const;

export const linkPreviewDtoSchema = z.object({
  url: z.string(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  siteName: z.string().nullable(),
  imageUrl: z.string().nullable(),
  imageWidth: z.number().int().nullable(),
  imageHeight: z.number().int().nullable(),
});
export type LinkPreviewDto = z.infer<typeof linkPreviewDtoSchema>;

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
  attachments: z.array(attachmentDtoSchema),
  linkPreview: linkPreviewDtoSchema.nullable(),
  /** Poll votes (value = option id) or event RSVPs (GOING | MAYBE | NOT_GOING), by value. */
  responses: z.array(z.object({ value: z.string(), userIds: z.array(idSchema) })),
  reactions: z.array(reactionSummarySchema),
  editedAt: z.string().nullable(),
  deletedForEveryone: z.boolean(),
  /** Disappearing chats: when this message goes away. Null for messages that stay. */
  expiresAt: z.string().nullable().default(null),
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

/** The public face of a bot: what anyone searching for it can see. */
export const botCardSchema = z.object({
  id: z.string(),
  name: z.string(),
  handle: z.string(),
  emoji: z.string(),
  about: z.string(),
});
export type BotCard = z.infer<typeof botCardSchema>;

export const botSearchSchema = z.object({ items: z.array(botCardSchema) });

export const conversationDtoSchema = z.object({
  id: idSchema,
  type: conversationTypeSchema,
  context: conversationContextSchema,
  title: z.string().nullable(),
  description: z.string().nullable(),
  /** For DIRECT conversations: the other person. */
  /** Set when this is a private chat with a bot or Zevora AI. Defaults for servers that predate it. */
  botChat: botCardSchema.nullable().default(null),
  /** Closed by the organisation lock: the history can be read, nothing can be sent. */
  locked: z.boolean().default(false),
  /** Only Zevora writes here (organisation invitations). */
  notices: z.boolean().default(false),
  peer: userSummarySchema.nullable(),
  /** Your private settings for the other person in a DIRECT chat. */
  contact: z
    .object({
      /** The name they chose; `peer.displayName` shows your nickname when you set one. */
      realName: z.string(),
      alias: z.string().nullable(),
      blocked: z.boolean(),
    })
    .nullable()
    .default(null),
  members: z.array(conversationMemberDtoSchema),
  lastSeq: z.number().int().nonnegative(),
  lastMessage: messageDtoSchema.nullable(),
  unreadCount: z.number().int().nonnegative(),
  mutedUntil: z.string().nullable(),
  pinnedAt: z.string().nullable(),
  /** You hid this chat: it leaves the main list and waits under "Hidden chats". */
  hidden: z.boolean().default(false),
  /** Seconds until new messages disappear; 0 means they stay. */
  disappearAfter: z.number().int().nonnegative().default(0),
  /** Whether "@zevora" and AI help are allowed in this chat. */
  aiEnabled: z.boolean().default(true),
  bots: z.array(chatBotSchema).default([]),
  groupSettings: groupSettingsSchema.prefault({}),
  /** Extra instructions for Zevora AI here; only sent to people who manage the chat. */
  assistantNotes: z.string().default(''),
  /** Your own look for this chat; null means "use my app defaults". */
  appearance: chatAppearanceDtoSchema.nullable().default(null),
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

/** The timers a chat can use for disappearing messages, in seconds (0 turns it off). */
export const DISAPPEAR_CHOICES = [0, 3600, 86_400, 604_800, 7_776_000] as const;
export const hideChatInputSchema = z.object({ hidden: z.boolean() });
export const disappearInputSchema = z.object({
  seconds: z.union([
    z.literal(0),
    z.literal(3600),
    z.literal(86_400),
    z.literal(604_800),
    z.literal(7_776_000),
  ]),
});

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
const sendMessageObject = z.object({
  clientMessageId: idSchema,
  type: z
    .enum([
      'TEXT',
      'IMAGE',
      'VIDEO',
      'AUDIO',
      'DOCUMENT',
      'VOICE_NOTE',
      'LOCATION',
      'CONTACT',
      'POLL',
      'EVENT',
      'STICKER',
    ])
    .default('TEXT'),
  /** The text for TEXT messages; an optional caption for media. */
  body: z.string().trim().max(MESSAGE_BODY_MAX).optional(),
  replyToMessageId: idSchema.optional(),
  /** Users @-mentioned in the body. Validated against conversation members on the server. */
  mentions: z.array(idSchema).max(MENTIONS_MAX).optional(),
  /** Files already uploaded with `POST /conversations/:id/attachments`. */
  attachmentIds: z.array(idSchema).min(1).max(ATTACHMENTS_MAX_PER_MESSAGE).optional(),
  location: locationSchema.optional(),
  contactUserId: idSchema.optional(),
  poll: pollInputSchema.optional(),
  calendarEvent: eventInputSchema.optional(),
  /** One of your own stickers. */
  stickerId: idSchema.optional(),
});

/** Each message type needs exactly the right ingredients. */
function checkSendShape(value: z.infer<typeof sendMessageObject>, ctx: z.RefinementCtx): void {
  const fail = (message: string, path: string) =>
    ctx.addIssue({ code: 'custom', message, path: [path] });
  const caption = value.body ?? '';
  switch (value.type) {
    case 'TEXT':
      if (!caption) fail('Write a message', 'body');
      if (value.attachmentIds) fail('Text messages cannot have attachments', 'attachmentIds');
      if (value.location) fail('Text messages cannot have a location', 'location');
      break;
    case 'LOCATION':
      if (!value.location) fail('A location is required', 'location');
      if (value.attachmentIds) fail('Locations cannot have attachments', 'attachmentIds');
      break;
    case 'CONTACT':
      if (!value.contactUserId) fail('Choose a contact', 'contactUserId');
      break;
    case 'POLL':
      if (!value.poll) fail('A poll is required', 'poll');
      break;
    case 'EVENT':
      if (!value.calendarEvent) fail('An event is required', 'calendarEvent');
      break;
    case 'STICKER':
      if (!value.stickerId) fail('Choose a sticker', 'stickerId');
      if (value.attachmentIds) fail('Stickers cannot have attachments', 'attachmentIds');
      break;
    default:
      if (!value.attachmentIds) fail('Attach a file', 'attachmentIds');
      if (value.location) fail('Only location messages carry a location', 'location');
      if (caption.length > CAPTION_MAX)
        fail(`Captions are limited to ${CAPTION_MAX} characters`, 'body');
      if (
        (value.type === 'AUDIO' || value.type === 'VOICE_NOTE') &&
        (value.attachmentIds?.length ?? 0) > 1
      ) {
        fail('Send audio one file at a time', 'attachmentIds');
      }
  }
}

export const sendMessageBodySchema = sendMessageObject.superRefine(checkSendShape);
export type SendMessageBody = z.infer<typeof sendMessageBodySchema>;

export const sendMessageInputSchema = sendMessageObject
  .extend({ conversationId: idSchema })
  .superRefine(checkSendShape);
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

/** Poll: the option ids you chose (empty clears your vote). Event: one RSVP value, or empty. */
export const respondInputSchema = z.object({
  messageId: idSchema,
  values: z.array(z.string().min(1).max(32)).max(POLL_OPTIONS_MAX),
});
export type RespondInput = z.infer<typeof respondInputSchema>;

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
