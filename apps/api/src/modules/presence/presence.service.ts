import type { PresenceEntry, PresenceState } from '@zevora/contracts';
import type { PrismaClient } from '@zevora/db';
import type { Redis } from 'ioredis';
import type { Logger } from '../../infra/logger.js';
import { blockedWith } from '../safety/blocks.js';
import { unreachable } from '../organizations/walls.js';

/** A connection that hasn't heartbeated for this long is treated as gone (crashed instance). */
export const PRESENCE_STALE_MS = 75_000;
const KEY_TTL_MS = 120_000;
const LAST_SEEN_TTL_SECONDS = 30 * 24 * 3600;

// Applies one change to a user's connection table and returns the aggregate state before and
// after, atomically. Aggregate: online if any live connection is online, away if all are away.
const APPLY = `
local key, field, value = KEYS[1], ARGV[1], ARGV[2]
local now, stale, ttl = tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
local function aggregate()
  local all = redis.call('HGETALL', key)
  local online, away = false, false
  for i = 1, #all, 2 do
    local state, ts = string.match(all[i + 1], '^(%a+)|(%d+)$')
    if ts and tonumber(ts) >= now - stale then
      if state == 'online' then online = true else away = true end
    else
      redis.call('HDEL', key, all[i])
    end
  end
  if online then return 'online' elseif away then return 'away' end
  return 'offline'
end
local before = aggregate()
if value == '' then redis.call('HDEL', key, field) else redis.call('HSET', key, field, value) end
redis.call('PEXPIRE', key, ttl)
return { before, aggregate() }
`;

export interface PresenceChange {
  userId: string;
  before: PresenceState;
  after: PresenceState;
}

export class PresenceService {
  constructor(
    private readonly redis: Redis,
    private readonly prisma: PrismaClient,
    private readonly logger: Logger,
  ) {}

  private key = (userId: string) => `presence:conn:${userId}`;
  private lastSeenKey = (userId: string) => `presence:last:${userId}`;

  private async apply(userId: string, socketId: string, value: string): Promise<PresenceChange> {
    try {
      const [before, after] = (await this.redis.eval(
        APPLY,
        1,
        this.key(userId),
        socketId,
        value,
        Date.now(),
        PRESENCE_STALE_MS,
        KEY_TTL_MS,
      )) as [PresenceState, PresenceState];
      return { userId, before, after };
    } catch (error) {
      // Who is online is a nicety: losing it must not disconnect anyone's chat.
      this.logger.warn({ err: error }, 'presence unavailable');
      return { userId, before: 'offline', after: 'offline' };
    }
  }

  /** Registers or refreshes one connection. Called on connect, state change and every heartbeat. */
  set(userId: string, socketId: string, state: 'online' | 'away'): Promise<PresenceChange> {
    return this.apply(userId, socketId, `${state}|${Date.now()}`);
  }

  async remove(userId: string, socketId: string): Promise<PresenceChange> {
    const change = await this.apply(userId, socketId, '');
    if (change.after === 'offline' && change.before !== 'offline') {
      await this.redis.set(
        this.lastSeenKey(userId),
        new Date().toISOString(),
        'EX',
        LAST_SEEN_TTL_SECONDS,
      );
    }
    return change;
  }

  /** What an offline transition should tell subscribers (respecting the user's last-seen setting). */
  async changedPayload(userId: string, state: PresenceState): Promise<PresenceEntry> {
    if (state !== 'offline') return { userId, state };
    const [entry] = await this.lookup([userId], false);
    return entry ?? { userId, state };
  }

  /**
   * Presence of the given users, limited to people who share a conversation with the
   * requester (so presence can't be used to track strangers). Others are simply omitted.
   */
  async snapshot(requesterId: string, userIds: string[]): Promise<PresenceEntry[]> {
    const shared = await this.prisma.conversationMember.findMany({
      where: {
        userId: { in: userIds },
        leftAt: null,
        conversation: { deletedAt: null, members: { some: { userId: requesterId, leftAt: null } } },
      },
      select: { userId: true },
      distinct: ['userId'],
    });
    const blocked = await blockedWith(this.prisma, requesterId);
    const ids = shared.map((m) => m.userId).filter((id) => !blocked.has(id));
    const outside = await unreachable(this.prisma, requesterId, ids);
    return this.lookup(
      ids.filter((id) => !outside.has(id)),
      true,
    );
  }

  /** Subset of `userIds` the requester may watch. */
  async watchable(requesterId: string, userIds: string[]): Promise<string[]> {
    const entries = await this.snapshot(requesterId, userIds);
    return entries.map((e) => e.userId);
  }

  private async lookup(userIds: string[], withState: boolean): Promise<PresenceEntry[]> {
    if (userIds.length === 0) return [];
    const now = Date.now();
    const pipeline = this.redis.pipeline();
    for (const id of userIds) {
      if (withState) pipeline.hvals(this.key(id));
      pipeline.get(this.lastSeenKey(id));
    }
    const replies = (await pipeline.exec()) ?? [];
    const profiles = await this.prisma.userProfile.findMany({
      where: { userId: { in: userIds } },
      select: { userId: true, lastSeenVisibility: true },
    });
    const visibility = new Map(profiles.map((p) => [p.userId, p.lastSeenVisibility]));

    const step = withState ? 2 : 1;
    return userIds.map((userId, index) => {
      const connections = withState ? ((replies[index * step]?.[1] as string[] | null) ?? []) : [];
      const lastSeen = replies[index * step + (withState ? 1 : 0)]?.[1] as string | null;
      let state: PresenceState = 'offline';
      for (const value of connections) {
        const [s, ts] = value.split('|');
        if (Number(ts) < now - PRESENCE_STALE_MS) continue;
        if (s === 'online') state = 'online';
        else if (state === 'offline') state = 'away';
      }
      const entry: PresenceEntry = { userId, state };
      if (state === 'offline' && lastSeen && visibility.get(userId) !== 'NOBODY') {
        entry.lastSeenAt = lastSeen;
      }
      return entry;
    });
  }

  /** True while the person is actively in the app (a hidden or idle tab is "away", not active). */
  async isActive(userId: string): Promise<boolean> {
    const [entry] = await this.lookup([userId], true);
    return entry?.state === 'online';
  }

  warn(message: string, error: unknown): void {
    this.logger.warn({ err: error }, message);
  }
}
