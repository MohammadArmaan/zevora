import { createHmac, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@zevora/db';
import type {
  CallDto,
  CallEndReason,
  CallKind,
  CallMediaState,
  CallSignal,
  IceServer,
  UserSummary,
} from '@zevora/contracts';
import type { Redis } from 'ioredis';
import type { Env } from '../../config/env.js';
import type { Logger } from '../../infra/logger.js';
import type { ObjectStorage } from '../../infra/storage.js';
import { AppError } from '../../lib/app-error.js';
import type { ConversationsService } from '../chat/conversations.service.js';
import { toUserSummary, userSummaryInclude } from '../chat/mappers.js';
import { aliasesOf, requireNotBlocked } from '../safety/blocks.js';
import type { MessagesService } from '../chat/messages.service.js';
import type { RealtimeHub } from '../realtime/hub.js';

const RING_TIMEOUT_MS = 45_000;
/** A dropped connection mid-call gets this long to come back before the call is ended. */
const DISCONNECT_GRACE_MS = 10_000;
const STATE_TTL_SECONDS = 3 * 3600;
const TURN_CREDENTIAL_TTL_SECONDS = 3600;

interface CallState {
  id: string;
  conversationId: string;
  kind: CallKind;
  callerId: string;
  calleeId: string;
  status: 'RINGING' | 'ACTIVE';
  callerSocketId: string;
  calleeSocketId?: string;
  startedAt?: number;
}

const callKey = (id: string) => `call:${id}`;
const busyKey = (userId: string) => `callof:${userId}`;

const toDto = (state: CallState): CallDto => ({
  id: state.id,
  conversationId: state.conversationId,
  kind: state.kind,
  callerId: state.callerId,
  calleeId: state.calleeId,
  status: state.status,
});

/**
 * One-to-one calls. The server never touches media: it rings the other person, hands out
 * ICE servers, and relays the WebRTC negotiation between the two sockets that are on the
 * call. Call state lives in Redis; each finished call leaves a line in the chat history.
 */
export class CallsService {
  private readonly ringTimers = new Map<string, NodeJS.Timeout>();
  private readonly graceTimers = new Map<string, NodeJS.Timeout>();
  /** Set by the container: whatever has to wrap up when a call is over. */
  onEnded?: (conversationId: string) => Promise<void>;
  /** Phones that are not in the app get a push while this rings (set up in the container). */
  onRinging?: (call: {
    id: string;
    conversationId: string;
    kind: CallKind;
    callerId: string;
    calleeId: string;
  }) => void;
  /** Stops that push; `ANSWERED` when someone picked up. */
  onRingEnded?: (callId: string, reason: CallEndReason | 'ANSWERED') => void;

  constructor(
    private readonly redis: Redis,
    private readonly prisma: PrismaClient,
    private readonly storage: ObjectStorage | undefined,
    private readonly conversations: ConversationsService,
    private readonly messages: MessagesService,
    private readonly hub: RealtimeHub,
    private readonly env: Pick<Env, 'STUN_URLS' | 'TURN_URLS' | 'TURN_SHARED_SECRET'>,
    private readonly logger: Logger,
  ) {}

  /** STUN, plus short-lived TURN credentials (coturn "REST API" scheme) when a relay is set up. */
  iceServers(userId: string): IceServer[] {
    const split = (value: string) =>
      value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    const servers: IceServer[] = [{ urls: split(this.env.STUN_URLS) }];
    if (this.env.TURN_URLS && this.env.TURN_SHARED_SECRET) {
      const expires = Math.floor(Date.now() / 1000) + TURN_CREDENTIAL_TTL_SECONDS;
      const username = `${expires}:${userId}`;
      servers.push({
        urls: split(this.env.TURN_URLS),
        username,
        credential: createHmac('sha1', this.env.TURN_SHARED_SECRET)
          .update(username)
          .digest('base64'),
      });
    }
    return servers;
  }

  private async load(callId: string): Promise<CallState | null> {
    const raw = await this.redis.get(callKey(callId));
    return raw ? (JSON.parse(raw) as CallState) : null;
  }

  private async save(state: CallState): Promise<void> {
    await this.redis.set(callKey(state.id), JSON.stringify(state), 'EX', STATE_TTL_SECONDS);
  }

  /** The call, only if this person is one of its two participants (otherwise it "doesn't exist"). */
  private async forParticipant(userId: string, callId: string): Promise<CallState> {
    const state = await this.load(callId);
    if (!state || (state.callerId !== userId && state.calleeId !== userId)) {
      throw new AppError('NOT_FOUND', 'Call not found');
    }
    return state;
  }

  async invite(
    userId: string,
    socketId: string,
    input: { conversationId: string; kind: CallKind },
  ): Promise<{ call: CallDto; iceServers: IceServer[] }> {
    await this.conversations.requireMember(userId, input.conversationId);
    const conversation = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: input.conversationId },
      select: { type: true },
    });
    if (conversation.type !== 'DIRECT') {
      throw new AppError('VALIDATION_FAILED', 'Group calls are not available yet');
    }
    await requireNotBlocked(this.prisma, userId, input.conversationId);
    const peer = await this.prisma.conversationMember.findFirst({
      where: { conversationId: input.conversationId, userId: { not: userId }, leftAt: null },
      select: { userId: true },
    });
    if (!peer) throw new AppError('VALIDATION_FAILED', 'There is no one to call');

    if (await this.redis.get(busyKey(userId))) {
      throw new AppError('CONFLICT', 'You are already on a call');
    }
    if (await this.redis.get(busyKey(peer.userId))) {
      throw new AppError('CONFLICT', 'They are on another call');
    }

    const state: CallState = {
      id: randomUUID(),
      conversationId: input.conversationId,
      kind: input.kind,
      callerId: userId,
      calleeId: peer.userId,
      status: 'RINGING',
      callerSocketId: socketId,
    };
    await this.save(state);
    await this.redis.set(busyKey(userId), state.id, 'EX', STATE_TTL_SECONDS);
    await this.redis.set(busyKey(peer.userId), state.id, 'EX', STATE_TTL_SECONDS);

    const caller = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: userSummaryInclude,
    });
    const from = await toUserSummary(caller, this.storage);
    const alias = (await aliasesOf(this.prisma, peer.userId, [userId])).get(userId);
    this.hub.toUser(peer.userId, 'call:incoming', {
      call: toDto(state),
      from: alias ? { ...from, displayName: alias } : from,
    });
    this.onRinging?.({
      id: state.id,
      conversationId: state.conversationId,
      kind: state.kind,
      callerId: state.callerId,
      calleeId: state.calleeId,
    });
    this.ringTimers.set(
      state.id,
      setTimeout(() => {
        void this.finish(state.id, 'MISSED').catch((error: unknown) =>
          this.logger.warn({ err: error }, 'failed to time out call'),
        );
      }, RING_TIMEOUT_MS),
    );
    return { call: toDto(state), iceServers: this.iceServers(userId) };
  }

  /**
   * A call that is still ringing for this person, so a device that connects a moment after the
   * invite (opened from the call notification) still gets to answer it.
   */
  async ringingFor(userId: string): Promise<{ call: CallDto; from: UserSummary } | null> {
    const callId = await this.redis.get(busyKey(userId));
    const state = callId ? await this.load(callId) : null;
    if (!state || state.status !== 'RINGING' || state.calleeId !== userId) return null;
    const caller = await this.prisma.user.findUniqueOrThrow({
      where: { id: state.callerId },
      include: userSummaryInclude,
    });
    const from = await toUserSummary(caller, this.storage);
    const alias = (await aliasesOf(this.prisma, userId, [state.callerId])).get(state.callerId);
    return { call: toDto(state), from: alias ? { ...from, displayName: alias } : from };
  }

  async accept(
    userId: string,
    socketId: string,
    callId: string,
  ): Promise<{ call: CallDto; iceServers: IceServer[] }> {
    const state = await this.forParticipant(userId, callId);
    if (state.calleeId !== userId) throw new AppError('VALIDATION_FAILED', 'You started this call');
    if (state.status !== 'RINGING')
      throw new AppError('CONFLICT', 'This call was already answered');

    clearTimeout(this.ringTimers.get(callId));
    this.ringTimers.delete(callId);
    const active: CallState = {
      ...state,
      status: 'ACTIVE',
      calleeSocketId: socketId,
      startedAt: Date.now(),
    };
    await this.save(active);
    this.onRingEnded?.(callId, 'ANSWERED');
    // Their other devices stop ringing; the caller can now send the offer.
    this.hub.toUserExcept(userId, socketId, 'call:answered-elsewhere', { callId });
    this.hub.toSocket(state.callerSocketId, 'call:accepted', { callId });
    return { call: toDto(active), iceServers: this.iceServers(userId) };
  }

  /** Decline (callee) or cancel (caller) a call that is still ringing. */
  async reject(userId: string, callId: string): Promise<void> {
    const state = await this.forParticipant(userId, callId);
    if (state.status !== 'RINGING') return;
    await this.finish(callId, state.callerId === userId ? 'CANCELLED' : 'DECLINED');
  }

  async end(userId: string, callId: string): Promise<void> {
    const state = await this.forParticipant(userId, callId);
    await this.finish(
      callId,
      state.status === 'RINGING' ? (state.callerId === userId ? 'CANCELLED' : 'DECLINED') : 'ENDED',
    );
  }

  /** Relays one negotiation message to the other person's socket. */
  async signal(userId: string, socketId: string, callId: string, data: CallSignal): Promise<void> {
    const target = await this.otherSocket(userId, socketId, callId);
    this.hub.toSocket(target, 'call:signal', { callId, data });
  }

  async mediaState(userId: string, socketId: string, state: CallMediaState): Promise<void> {
    const target = await this.otherSocket(userId, socketId, state.callId);
    this.hub.toSocket(target, 'call:media-state', { ...state, userId });
  }

  private async otherSocket(userId: string, socketId: string, callId: string): Promise<string> {
    const state = await this.forParticipant(userId, callId);
    const isCaller = state.callerId === userId;
    // Only the device that is actually on the call may speak for it.
    const mine = isCaller ? state.callerSocketId : state.calleeSocketId;
    const theirs = isCaller ? state.calleeSocketId : state.callerSocketId;
    if (mine !== socketId || !theirs) throw new AppError('CONFLICT', 'The call is not connected');
    return theirs;
  }

  /** Whether this person is on a connected call in this chat right now. */
  async isOnCall(userId: string, conversationId: string): Promise<boolean> {
    const callId = await this.redis.get(busyKey(userId));
    const state = callId ? await this.load(callId) : null;
    return state?.conversationId === conversationId && state.status === 'ACTIVE';
  }

  /** A device went away: end the call it was ringing, or give a live call a moment to recover. */
  async onDisconnect(userId: string, socketId: string): Promise<void> {
    const callId = await this.redis.get(busyKey(userId));
    const state = callId ? await this.load(callId) : null;
    if (!state) return;
    const mine = state.callerId === userId ? state.callerSocketId : state.calleeSocketId;
    if (mine !== socketId) return;
    if (state.status === 'RINGING') {
      if (state.callerId === userId) await this.finish(state.id, 'CANCELLED');
      return;
    }
    clearTimeout(this.graceTimers.get(state.id));
    this.graceTimers.set(
      state.id,
      setTimeout(() => {
        this.graceTimers.delete(state.id);
        void this.load(state.id)
          .then((latest) => {
            const same =
              latest &&
              (latest.callerId === userId ? latest.callerSocketId : latest.calleeSocketId) ===
                socketId;
            return same ? this.finish(state.id, 'DISCONNECTED') : undefined;
          })
          .catch((error: unknown) => this.logger.warn({ err: error }, 'call cleanup failed'));
      }, DISCONNECT_GRACE_MS),
    );
  }

  /** Ends this person's call in a chat that has just been closed to them. */
  async endIn(userId: string, conversationId: string): Promise<void> {
    const callId = await this.redis.get(busyKey(userId));
    const state = callId ? await this.load(callId) : null;
    if (state?.conversationId === conversationId) await this.finish(state.id, 'ENDED');
  }

  /** Ends a call exactly once, tells both people, and writes it into the chat history. */
  private async finish(callId: string, reason: CallEndReason): Promise<void> {
    const state = await this.load(callId);
    // Deleting the key is the "who ended it first" lock: only one caller sees count 1.
    if (!state || (await this.redis.del(callKey(callId))) === 0) return;
    clearTimeout(this.ringTimers.get(callId));
    clearTimeout(this.graceTimers.get(callId));
    this.ringTimers.delete(callId);
    this.graceTimers.delete(callId);
    await this.redis.del(busyKey(state.callerId), busyKey(state.calleeId));

    this.onRingEnded?.(callId, reason);
    const durationMs = state.startedAt ? Date.now() - state.startedAt : 0;
    for (const id of [state.callerId, state.calleeId]) {
      this.hub.toUser(id, 'call:ended', { callId, reason, durationMs });
    }
    try {
      await this.messages.recordCall(state.callerId, state.conversationId, {
        callKind: state.kind,
        outcome: reason,
        durationMs,
      });
    } catch (error) {
      this.logger.warn({ err: error, callId }, 'failed to record call in chat history');
    }
    // Not awaited: wrapping up must not delay hanging up.
    void this.onEnded?.(state.conversationId);
  }
}
