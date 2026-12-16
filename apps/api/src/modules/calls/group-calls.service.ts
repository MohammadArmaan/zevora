import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@zevora/db';
import type { CallKind, GroupCallDto, GroupCallJoin } from '@zevora/contracts';
import type { Redis } from 'ioredis';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import type { Env } from '../../config/env.js';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { AppError } from '../../lib/app-error.js';
import type { EntitlementsService } from '../billing/entitlements.service.js';
import { requireInside, shutOut } from '../organizations/walls.js';
import type { ConversationsService } from '../chat/conversations.service.js';
import { toUserSummary, userSummaryInclude } from '../chat/mappers.js';
import type { MessagesService } from '../chat/messages.service.js';
import type { RealtimeHub } from '../realtime/hub.js';

const STATE_TTL_SECONDS = 12 * 3600;
/** Only needed to connect (LiveKit renews it), so a removed member's soon goes stale. */
const TOKEN_TTL = '10m';
const LOCK_MS = 3_000;

interface GroupCallState {
  id: string;
  conversationId: string;
  kind: CallKind;
  startedBy: string;
  startedAt: number;
  /** userId → the socket that is on the call (one device per person). */
  participants: Record<string, string>;
  /** Most people on the call at once; a call nobody else joined is recorded as missed. */
  peak: number;
}

const stateKey = (conversationId: string) => `gcall:${conversationId}`;
const busyKey = (userId: string) => `callof:${userId}`;
const lockKey = (conversationId: string) => `gcall-lock:${conversationId}`;
export const roomName = (conversationId: string) => `zevora-${conversationId}`;

const toDto = (state: GroupCallState): GroupCallDto => ({
  id: state.id,
  conversationId: state.conversationId,
  kind: state.kind,
  startedBy: state.startedBy,
  startedAt: new Date(state.startedAt).toISOString(),
  participantIds: Object.keys(state.participants),
});

/**
 * Calls in groups. Media goes through a LiveKit SFU, so the server's job is small: decide
 * who may be in the room, mint them a short-lived room token, keep a roster so the chat can
 * show "call in progress", and leave a line in the history when everyone has left.
 */
export class GroupCallsService {
  /** Set by the container: whatever has to wrap up when a call is over. */
  onEnded?: (conversationId: string) => Promise<void>;
  /** Push hooks (set up in the container): a group call began / is over. */
  onStarted?: (call: { conversationId: string; kind: CallKind; startedBy: string }) => void;
  onFinished?: (conversationId: string, startedBy: string) => void;
  /** Which call each socket is on, so a dropped connection frees its seat. */
  private readonly socketCalls = new Map<string, string>();

  constructor(
    private readonly redis: Redis,
    private readonly prisma: PrismaClient,
    private readonly storage: ObjectStorage | undefined,
    private readonly conversations: ConversationsService,
    private readonly messages: MessagesService,
    private readonly hub: RealtimeHub,
    private readonly env: Pick<Env, 'LIVEKIT_URL' | 'LIVEKIT_API_KEY' | 'LIVEKIT_API_SECRET'>,
    private readonly logger: Logger,
    private readonly entitlements: EntitlementsService,
  ) {}

  get configured(): boolean {
    return !!(this.env.LIVEKIT_URL && this.env.LIVEKIT_API_KEY && this.env.LIVEKIT_API_SECRET);
  }

  private async load(conversationId: string): Promise<GroupCallState | null> {
    const raw = await this.redis.get(stateKey(conversationId));
    return raw ? (JSON.parse(raw) as GroupCallState) : null;
  }

  private async save(state: GroupCallState) {
    await this.redis.set(
      stateKey(state.conversationId),
      JSON.stringify(state),
      'EX',
      STATE_TTL_SECONDS,
    );
  }

  /** Serialises changes to one group's call so two people joining at once can't lose a seat. */
  private async locked<T>(conversationId: string, work: () => Promise<T>): Promise<T> {
    const token = randomUUID();
    const deadline = Date.now() + LOCK_MS;
    while (!(await this.redis.set(lockKey(conversationId), token, 'PX', LOCK_MS, 'NX'))) {
      if (Date.now() > deadline) throw new AppError('CONFLICT', 'Please try again');
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    try {
      return await work();
    } finally {
      if ((await this.redis.get(lockKey(conversationId))) === token) {
        await this.redis.del(lockKey(conversationId));
      }
    }
  }

  private async requireGroup(userId: string, conversationId: string) {
    await this.conversations.requireMember(userId, conversationId);
    await requireInside(this.prisma, userId, conversationId);
    const conversation = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { type: true },
    });
    if (conversation.type !== 'GROUP') {
      throw new AppError('VALIDATION_FAILED', 'Group calls are for group chats');
    }
    if (!this.configured) {
      throw new AppError('VALIDATION_FAILED', 'Group calls are not set up on this server');
    }
  }

  private async mint(userId: string, state: GroupCallState): Promise<GroupCallJoin> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: userSummaryInclude,
    });
    const summary = await toUserSummary(user, this.storage);
    const token = new AccessToken(this.env.LIVEKIT_API_KEY, this.env.LIVEKIT_API_SECRET, {
      identity: userId,
      name: summary.displayName,
      ttl: TOKEN_TTL,
      metadata: JSON.stringify({ avatarUrl: summary.avatarUrl }),
    });
    token.addGrant({
      roomJoin: true,
      room: roomName(state.conversationId),
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
    });
    return {
      call: toDto(state),
      livekit: { url: this.env.LIVEKIT_URL!, token: await token.toJwt() },
    };
  }

  private async seat(state: GroupCallState, userId: string, socketId: string) {
    const previous = state.participants[userId];
    if (previous) this.socketCalls.delete(previous);
    state.participants[userId] = socketId;
    state.peak = Math.max(state.peak, Object.keys(state.participants).length);
    this.socketCalls.set(socketId, state.conversationId);
    await this.redis.set(busyKey(userId), `g:${state.conversationId}`, 'EX', STATE_TTL_SECONDS);
  }

  /** The plan of whoever started the call decides how many can be on it. */
  private async requireRoom(state: GroupCallState, userId: string) {
    if (state.participants[userId]) return;
    const { limits } = await this.entitlements.usageLimits(state.startedBy);
    if (Object.keys(state.participants).length >= limits.groupCallSize) {
      throw new AppError(
        'PLAN_LIMIT_REACHED',
        `This call is full: ${limits.groupCallSize} people is the most its plan allows`,
      );
    }
  }

  private announce(state: GroupCallState | null, conversationId: string) {
    this.hub.toConversation(conversationId, 'groupcall:updated', {
      conversationId,
      call: state ? toDto(state) : null,
    });
  }

  async start(
    userId: string,
    socketId: string,
    input: { conversationId: string; kind: CallKind },
  ): Promise<GroupCallJoin> {
    await this.requireGroup(userId, input.conversationId);
    const existing = await this.load(input.conversationId);
    if (existing) return this.join(userId, socketId, input.conversationId);

    const busy = await this.redis.get(busyKey(userId));
    if (busy) throw new AppError('CONFLICT', 'You are already on a call');

    const state = await this.locked(input.conversationId, async () => {
      // Someone else may have started it a moment ago.
      const again = await this.load(input.conversationId);
      if (again) return { state: again, created: false };
      const fresh: GroupCallState = {
        id: randomUUID(),
        conversationId: input.conversationId,
        kind: input.kind,
        startedBy: userId,
        startedAt: Date.now(),
        participants: {},
        peak: 0,
      };
      await this.seat(fresh, userId, socketId);
      await this.save(fresh);
      return { state: fresh, created: true };
    });
    if (!state.created) return this.join(userId, socketId, input.conversationId);

    const starter = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: userSummaryInclude,
    });
    const from = await toUserSummary(starter, this.storage);
    const others = await this.prisma.conversationMember.findMany({
      where: { conversationId: input.conversationId, leftAt: null, userId: { not: userId } },
      select: { userId: true },
    });
    const shut = await shutOut(this.prisma, input.conversationId);
    for (const { userId: other } of others.filter((o) => !shut.has(o.userId))) {
      this.hub.toUser(other, 'groupcall:incoming', { call: toDto(state.state), from });
    }
    this.announce(state.state, input.conversationId);
    this.onStarted?.({
      conversationId: input.conversationId,
      kind: input.kind,
      startedBy: userId,
    });
    return this.mint(userId, state.state);
  }

  async join(userId: string, socketId: string, conversationId: string): Promise<GroupCallJoin> {
    await this.requireGroup(userId, conversationId);
    const busy = await this.redis.get(busyKey(userId));
    if (busy && busy !== `g:${conversationId}`) {
      throw new AppError('CONFLICT', 'You are already on a call');
    }
    const state = await this.locked(conversationId, async () => {
      const current = await this.load(conversationId);
      if (!current) throw new AppError('NOT_FOUND', 'There is no call to join');
      await this.requireRoom(current, userId);
      await this.seat(current, userId, socketId);
      await this.save(current);
      return current;
    });
    this.announce(state, conversationId);
    return this.mint(userId, state);
  }

  async leave(userId: string, socketId: string, conversationId: string): Promise<void> {
    await this.conversations.requireMember(userId, conversationId);
    await this.remove(userId, conversationId, socketId);
  }

  async state(userId: string, conversationId: string): Promise<GroupCallDto | null> {
    await this.conversations.requireMember(userId, conversationId);
    await requireInside(this.prisma, userId, conversationId);
    const state = await this.load(conversationId);
    return state ? toDto(state) : null;
  }

  /** Whether this person is on this group's call right now. */
  async isOnCall(userId: string, conversationId: string): Promise<boolean> {
    return !!(await this.load(conversationId))?.participants[userId];
  }

  /** A device went away: free its seat (only if it is still the one holding it). */
  async onDisconnect(userId: string, socketId: string): Promise<void> {
    const conversationId = this.socketCalls.get(socketId);
    if (!conversationId) return;
    await this.remove(userId, conversationId, socketId).catch((error: unknown) =>
      this.logger.warn({ err: error, conversationId }, 'group call cleanup failed'),
    );
  }

  /** Someone left or was removed from the group: they leave its call too. */
  async evict(userId: string, conversationId: string): Promise<void> {
    const socketId = (await this.load(conversationId))?.participants[userId];
    if (!socketId) return;
    await this.remove(userId, conversationId, socketId);
    if (!this.configured) return;
    const host = this.env.LIVEKIT_URL!.replace(/^ws/, 'http');
    await new RoomServiceClient(host, this.env.LIVEKIT_API_KEY, this.env.LIVEKIT_API_SECRET)
      .removeParticipant(roomName(conversationId), userId)
      .catch((error: unknown) =>
        this.logger.warn({ err: error, conversationId }, 'could not remove from call room'),
      );
  }

  private async remove(userId: string, conversationId: string, socketId: string) {
    const result = await this.locked(conversationId, async () => {
      const current = await this.load(conversationId);
      if (!current || current.participants[userId] !== socketId) return null;
      delete current.participants[userId];
      this.socketCalls.delete(socketId);
      if ((await this.redis.get(busyKey(userId))) === `g:${conversationId}`) {
        await this.redis.del(busyKey(userId));
      }
      if (Object.keys(current.participants).length === 0) {
        await this.redis.del(stateKey(conversationId));
        return { state: current, ended: true };
      }
      await this.save(current);
      return { state: current, ended: false };
    });
    if (!result) return;
    if (!result.ended) return this.announce(result.state, conversationId);

    this.announce(null, conversationId);
    const { state } = result;
    await this.messages
      .recordCall(state.startedBy, conversationId, {
        callKind: state.kind,
        outcome: state.peak > 1 ? 'ENDED' : 'MISSED',
        durationMs: Date.now() - state.startedAt,
        group: true,
        participants: state.peak,
      })
      .catch((error: unknown) =>
        this.logger.warn({ err: error, conversationId }, 'could not record group call'),
      );
    this.onFinished?.(conversationId, state.startedBy);
    void this.onEnded?.(conversationId);
  }
}
