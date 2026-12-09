import type { ConversationDto, MessageDto, UserSummary } from '@zevora/contracts';
import type { Message } from '@zevora/db';
import type { ObjectStorage } from '../../infra/storage.js';

export const AVATAR_URL_TTL_SECONDS = 3600;

export function toMessageDto(row: Message): MessageDto {
  const deleted = row.deletedForEveryone;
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
    editedAt: row.editedAt?.toISOString() ?? null,
    deletedForEveryone: deleted,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface UserWithProfile {
  id: string;
  username: string | null;
  profile: { displayName: string; avatar: { storageKey: string } | null } | null;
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
    avatarUrl: key && storage ? await storage.signedGetUrl(key, AVATAR_URL_TTL_SECONDS) : null,
  };
}

export const userSummaryInclude = {
  profile: { select: { displayName: true, avatar: { select: { storageKey: true } } } },
} as const;

export type { ConversationDto };
