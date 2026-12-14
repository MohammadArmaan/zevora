import type { ConversationDto, MessageDto, UserSummary } from '@zevora/contracts';
import type { Prisma } from '@zevora/db';
import type { ObjectStorage } from '../../infra/storage.js';
import { toAttachmentDto } from '../media/media.service.js';
import { toLinkPreviewDto } from './link-preview.js';

export const AVATAR_URL_TTL_SECONDS = 3600;

/** Every message query uses this include, so the DTO always has its reply preview and reactions. */
export const messageInclude = {
  reactions: { select: { userId: true, emoji: true }, orderBy: { createdAt: 'asc' } },
  replyTo: {
    select: { id: true, senderId: true, type: true, body: true, deletedForEveryone: true },
  },
  responses: { select: { userId: true, value: true }, orderBy: { createdAt: 'asc' } },
  attachments: { orderBy: { position: 'asc' }, include: { asset: true } },
  linkPreview: true,
} satisfies Prisma.MessageInclude;

export type MessageRow = Prisma.MessageGetPayload<{ include: typeof messageInclude }>;

const REPLY_PREVIEW_MAX = 160;

/** Groups reactions by emoji, keeping the order in which each emoji first appeared. */
function summariseReactions(reactions: MessageRow['reactions']): MessageDto['reactions'] {
  const byEmoji = new Map<string, string[]>();
  for (const { emoji, userId } of reactions) {
    byEmoji.set(emoji, [...(byEmoji.get(emoji) ?? []), userId]);
  }
  return [...byEmoji].map(([emoji, userIds]) => ({ emoji, userIds }));
}

function summariseResponses(responses: MessageRow['responses']): MessageDto['responses'] {
  const byValue = new Map<string, string[]>();
  for (const { value, userId } of responses) {
    byValue.set(value, [...(byValue.get(value) ?? []), userId]);
  }
  return [...byValue].map(([value, userIds]) => ({ value, userIds }));
}

export async function toMessageDto(
  row: MessageRow,
  storage: ObjectStorage | undefined,
): Promise<MessageDto> {
  const deleted = row.deletedForEveryone;
  const reply = row.replyTo;
  return {
    id: row.id,
    conversationId: row.conversationId,
    seq: Number(row.seq),
    senderId: row.senderId,
    type: row.type,
    // A tombstone keeps its place in the sequence but never leaks the old content.
    body: deleted ? null : row.body,
    metadata: deleted ? {} : (row.metadata as Record<string, unknown>),
    clientMessageId: row.clientMessageId,
    replyToMessageId: row.replyToMessageId,
    replyTo: reply
      ? {
          id: reply.id,
          senderId: reply.senderId,
          type: reply.type,
          body: reply.deletedForEveryone ? null : (reply.body?.slice(0, REPLY_PREVIEW_MAX) ?? null),
          deletedForEveryone: reply.deletedForEveryone,
        }
      : null,
    forwarded: row.forwarded,
    // A tombstone drops its files and link card along with its text.
    attachments: deleted
      ? []
      : await Promise.all(row.attachments.map((a) => toAttachmentDto(a.asset, storage))),
    linkPreview:
      deleted || !row.linkPreview ? null : await toLinkPreviewDto(row.linkPreview, storage),
    responses: deleted ? [] : summariseResponses(row.responses),
    reactions: deleted ? [] : summariseReactions(row.reactions),
    editedAt: row.editedAt?.toISOString() ?? null,
    deletedForEveryone: deleted,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface UserWithProfile {
  id: string;
  username: string | null;
  createdAt?: Date;
  profile: {
    displayName: string;
    about: string | null;
    motto: string | null;
    avatarPreset: string | null;
    avatar: { storageKey: string } | null;
  } | null;
}

export async function toUserSummary(
  user: UserWithProfile,
  storage: ObjectStorage | undefined,
): Promise<UserSummary> {
  const key = user.profile?.avatar?.storageKey;
  return {
    id: user.id,
    username: user.username,
    displayName: user.profile?.displayName ?? user.username ?? 'Zevora user',
    avatarUrl:
      key && storage
        ? await storage.signedGetUrl(key, AVATAR_URL_TTL_SECONDS)
        : user.profile?.avatarPreset
          ? `preset:${user.profile.avatarPreset}`
          : null,
    about: user.profile?.about ?? null,
    motto: user.profile?.motto ?? null,
    memberSince: user.createdAt?.toISOString() ?? null,
  };
}

export const userSummaryInclude = {
  profile: {
    select: {
      displayName: true,
      about: true,
      motto: true,
      avatarPreset: true,
      readReceiptsEnabled: true,
      avatar: { select: { storageKey: true } },
    },
  },
} as const;

export type { ConversationDto };
