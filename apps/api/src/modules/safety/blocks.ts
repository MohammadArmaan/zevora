import type { PrismaClient } from '@zevora/db';
import { AppError } from '../../lib/app-error.js';
import { requireInside } from '../organizations/walls.js';

/**
 * Stops anything new passing through a chat that the organisation lock has closed, or through
 * a DIRECT chat once either person has blocked the other.
 */
export async function requireNotBlocked(
  db: Pick<PrismaClient, 'userBlock' | 'organizationMember' | 'conversation'>,
  userId: string,
  conversationId: string,
): Promise<void> {
  await requireInside(db, userId, conversationId);
  const inThisChat = {
    memberships: { some: { conversationId, conversation: { type: 'DIRECT' as const } } },
  };
  const block = await db.userBlock.findFirst({
    where: {
      OR: [
        { blockerId: userId, blocked: inThisChat },
        { blockedId: userId, blocker: inThisChat },
      ],
    },
    select: { blockerId: true },
  });
  if (!block) return;
  throw new AppError(
    'FORBIDDEN',
    block.blockerId === userId
      ? 'Unblock this person first'
      : "You can't send messages to this person",
  );
}

/** Everyone separated from `userId` by a block, whichever side made it. */
export async function blockedWith(
  db: Pick<PrismaClient, 'userBlock'>,
  userId: string,
): Promise<Set<string>> {
  const rows = await db.userBlock.findMany({
    where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
    select: { blockerId: true, blockedId: true },
  });
  return new Set(rows.map((r) => (r.blockerId === userId ? r.blockedId : r.blockerId)));
}

/** The nicknames `ownerId` has given, by contact id. */
export async function aliasesOf(
  db: Pick<PrismaClient, 'contactAlias'>,
  ownerId: string,
  contactIds: string[],
): Promise<Map<string, string>> {
  if (contactIds.length === 0) return new Map();
  const rows = await db.contactAlias.findMany({
    where: { ownerId, contactId: { in: contactIds } },
    select: { contactId: true, name: true },
  });
  return new Map(rows.map((r) => [r.contactId, r.name]));
}
