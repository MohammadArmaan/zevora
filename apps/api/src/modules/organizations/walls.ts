import type { Prisma, PrismaClient } from '@zevora/db';
import { AppError } from '../../lib/app-error.js';
import { ORGANIZATION_PLAN } from '../billing/entitlements.service.js';

/**
 * The organisation lock, in one place. Anyone in an organisation (its owner included) can deal
 * only with people who share one with them, in both directions. It holds while the owner's
 * Enterprise plan is live, and ends the moment someone leaves or is removed.
 */

/** The same rule as `accessUntil`, as a query. */
export function liveEnterprise(now = new Date()): Prisma.SubscriptionWhereInput {
  const slack = new Date(now.getTime() - 3 * 86_400_000);
  return {
    planKey: ORGANIZATION_PLAN,
    OR: [
      { status: 'ACTIVE', cancelAtPeriodEnd: false, currentPeriodEnd: { gt: slack } },
      { status: 'ACTIVE', cancelAtPeriodEnd: true, currentPeriodEnd: { gt: now } },
      { status: { in: ['PENDING', 'HALTED'] }, graceUntil: { gt: now } },
      { status: 'CANCELLED', currentPeriodEnd: { gt: now } },
    ],
  };
}

const liveOrganization = (): Prisma.OrganizationWhereInput => ({
  owner: { subscriptions: { some: liveEnterprise() } },
});

type Db = Pick<PrismaClient, 'organizationMember' | 'conversation'>;

interface Walled {
  organizations: Set<string>;
  /** When the earliest of them was joined: nothing newer reaches a closed chat. */
  since: Date;
}

async function wallsOf(db: Db, userIds: string[]): Promise<Map<string, Walled>> {
  const rows = await db.organizationMember.findMany({
    where: { userId: { in: userIds }, organization: liveOrganization() },
    select: { userId: true, organizationId: true, joinedAt: true },
    orderBy: { joinedAt: 'asc' },
  });
  const walls = new Map<string, Walled>();
  for (const row of rows) {
    const mine = walls.get(row.userId) ?? { organizations: new Set(), since: row.joinedAt };
    mine.organizations.add(row.organizationId);
    walls.set(row.userId, mine);
  }
  return walls;
}

/** Both free, or both behind a wall they share. */
const meet = (a: Walled | undefined, b: Walled | undefined) =>
  a && b ? [...a.organizations].some((id) => b.organizations.has(id)) : !a && !b;

/** Which of `others` this person cannot deal with. */
export async function unreachable(db: Db, userId: string, others: string[]): Promise<Set<string>> {
  const walls = await wallsOf(db, [userId, ...others]);
  const mine = walls.get(userId);
  return new Set(others.filter((id) => id !== userId && !meet(mine, walls.get(id))));
}

export async function canReach(db: Db, userId: string, otherId: string): Promise<boolean> {
  return !(await unreachable(db, userId, [otherId])).has(otherId);
}

/** Whether everyone here may deal with everyone else (needed to put them in one group). */
export async function allTogether(db: Db, userIds: string[]): Promise<boolean> {
  const walls = await wallsOf(db, userIds);
  return userIds.every((a) => userIds.every((b) => a === b || meet(walls.get(a), walls.get(b))));
}

/** A filter for searching people: only those `userId` can deal with. */
export async function reachableBy(db: Db, userId: string): Promise<Prisma.UserWhereInput> {
  const mine = (await wallsOf(db, [userId])).get(userId);
  return mine
    ? { organizations: { some: { organizationId: { in: [...mine.organizations] } } } }
    : { organizations: { none: { organization: liveOrganization() } } };
}

export interface Shut {
  /** New content from this moment on is kept from them. */
  since: Date;
}

/**
 * Chat by chat, who is closed out. A direct chat closes for both sides. In a group only the
 * locked person drops out, so one member joining an organisation does not end it for the rest.
 */
export async function shutOutOf(
  db: Db,
  conversationIds: string[],
): Promise<Map<string, Map<string, Shut>>> {
  if (conversationIds.length === 0) return new Map();
  const chats = await db.conversation.findMany({
    where: { id: { in: conversationIds } },
    select: {
      id: true,
      type: true,
      settings: true,
      members: { where: { leftAt: null }, select: { userId: true } },
      bots: { select: { botId: true, bot: { select: { ownerId: true } } } },
    },
  });
  const botOwner = (chat: (typeof chats)[number]) => {
    const { botChat } = chat.settings as { botChat?: string };
    return chat.bots.find((b) => b.botId === botChat)?.bot.ownerId;
  };
  const people = new Set(
    chats.flatMap((c) => [...c.members.map((m) => m.userId), botOwner(c) ?? []].flat()),
  );
  const walls = await wallsOf(db, [...people]);
  return new Map(
    chats.map((chat) => {
      const ids = chat.members.map((m) => m.userId);
      const owner = botOwner(chat);
      const shut = new Map<string, Shut>();
      for (const id of ids) {
        const mine = walls.get(id);
        const others = [...ids.filter((other) => other !== id), ...(owner ? [owner] : [])];
        const strangers = others.filter((o) => o !== id && !meet(mine, walls.get(o)));
        if (strangers.length === 0) continue;
        if (chat.type !== 'DIRECT' && !mine) continue;
        // In a direct chat a free person is closed out by the other one's lock.
        const since = mine?.since ?? walls.get(strangers[0]!)!.since;
        shut.set(id, { since });
      }
      return [chat.id, shut];
    }),
  );
}

export async function shutOut(db: Db, conversationId: string): Promise<Map<string, Shut>> {
  return (await shutOutOf(db, [conversationId])).get(conversationId) ?? new Map();
}

export async function shutFor(db: Db, userId: string, conversationId: string) {
  return (await shutOut(db, conversationId)).get(userId);
}

export const LOCKED_MESSAGE = 'This chat is outside your organisation, so it is read-only';

export async function requireInside(db: Db, userId: string, conversationId: string): Promise<void> {
  if (await shutFor(db, userId, conversationId)) {
    throw new AppError('FORBIDDEN', LOCKED_MESSAGE);
  }
}
