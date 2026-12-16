import type { Server as HttpServer } from 'node:http';
import {
  callIdInputSchema,
  groupCallConversationInputSchema,
  groupCallStartInputSchema,
  callInviteInputSchema,
  callMediaStateSchema,
  callSignalInputSchema,
  deleteMessageInputSchema,
  editMessageInputSchema,
  forwardInputSchema,
  idSchema,
  markReadInputSchema,
  reactInputSchema,
  presenceSubscribeInputSchema,
  sendMessageInputSchema,
  type ClientToServerEvents,
  type InterServerEvents,
  type PresenceState,
  type ServerToClientEvents,
  type SocketData,
} from '@zevora/contracts';
import { createAdapter } from '@socket.io/redis-adapter';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import type { Container } from '../container.js';
import { createRedis } from '../infra/redis.js';
import type { RateLimitRule } from '../infra/rate-limit.js';
import { AppError } from '../lib/app-error.js';
import { RULES } from '../middleware/rate-limit.js';
import { registerWorkspaceSockets } from '../modules/workspaces/workspaces.socket.js';
import { rooms, type ChatServer } from '../modules/realtime/hub.js';
import { defineHandler } from './handler.js';

type ChatSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

const HEARTBEAT_MS = 30_000;
/** An already-open socket may outlive its access token by this long; it must `auth:refresh` before. */
const TOKEN_GRACE_SECONDS = 300;
const TYPING_EXPIRY_MS = 6_000;
const TYPING_MIN_GAP_MS = 2_000;

export type GatewayDeps = Pick<
  Container,
  | 'env'
  | 'logger'
  | 'hub'
  | 'tokens'
  | 'sessions'
  | 'limiter'
  | 'conversations'
  | 'messages'
  | 'calls'
  | 'groupCalls'
  | 'presence'
  | 'allowedOrigins'
  | 'workspaces'
  | 'workspaceDocs'
>;

export interface Gateway {
  io: ChatServer;
  close: () => Promise<void>;
}

/** Best-effort client IP for connect rate limits (the API sits behind Render's proxy). */
function addressOf(socket: ChatSocket, hops: number): string {
  const forwarded = socket.handshake.headers['x-forwarded-for'];
  if (hops > 0 && typeof forwarded === 'string') {
    const parts = forwarded.split(',').map((p) => p.trim());
    return parts[Math.max(0, parts.length - hops)] ?? socket.handshake.address;
  }
  return socket.handshake.address;
}

export function attachGateway(httpServer: HttpServer, deps: GatewayDeps): Gateway {
  const {
    env,
    logger,
    hub,
    tokens,
    sessions,
    limiter,
    conversations,
    messages,
    presence,
    calls,
    groupCalls,
    workspaces,
    workspaceDocs,
  } = deps;
  const closers: Array<() => Promise<unknown>> = [];

  const io: ChatServer = new Server(httpServer, {
    cors: { origin: deps.allowedOrigins, credentials: false },
    serveClient: false,
    // Messages are capped at 4000 characters; a change to a shared board is the largest frame.
    maxHttpBufferSize: 512 * 1024,
    connectionStateRecovery: undefined,
  });
  if (env.SOCKET_REDIS_ADAPTER) {
    const pub = createRedis(env.REDIS_URL, 'pubsub', logger);
    const sub = pub.duplicate();
    io.adapter(createAdapter(pub, sub));
    closers.push(
      () => pub.quit(),
      () => sub.quit(),
    );
  }
  hub.attach(io);
  sessions.onRevoked((familyIds) => {
    for (const id of familyIds) hub.disconnectSession(id, 'SESSION_REVOKED');
  });

  const enforce = async (rule: RateLimitRule, subject: string) => {
    const result = await limiter.consume(rule, subject);
    if (!result.allowed) throw new AppError('RATE_LIMITED', 'Slow down a little');
  };

  const broadcastPresence = async (userId: string, before: PresenceState, after: PresenceState) => {
    if (before === after) return;
    try {
      io.to(rooms.presence(userId)).emit(
        'presence:changed',
        await presence.changedPayload(userId, after),
      );
    } catch (error) {
      logger.warn({ err: error }, 'failed to broadcast presence');
    }
  };

  // ── Handshake: who is connecting? ──────────────────────────────────────────
  io.use(async (socket, next) => {
    try {
      await enforce(RULES.socketConnectIp, addressOf(socket, env.TRUST_PROXY_HOPS));
      const token: unknown = socket.handshake.auth?.token;
      if (typeof token !== 'string' || token.length === 0) return next(new Error('UNAUTHORIZED'));
      const { context, exp } = await tokens.inspect(token);
      if (!(await sessions.isActive(context.sessionId))) return next(new Error('UNAUTHORIZED'));
      await enforce(RULES.socketConnectUser, context.userId);
      socket.data.userId = context.userId;
      socket.data.sessionId = context.sessionId;
      socket.data.deviceId = context.deviceId;
      socket.data.tokenExp = exp;
      next();
    } catch (error) {
      if (error instanceof AppError) {
        const message =
          error.code === 'TOKEN_EXPIRED'
            ? 'TOKEN_EXPIRED'
            : error.code === 'RATE_LIMITED'
              ? 'RATE_LIMITED'
              : 'UNAUTHORIZED';
        return next(new Error(message));
      }
      logger.error({ err: error }, 'socket handshake failed');
      next(new Error('UNAUTHORIZED'));
    }
  });

  io.on('connection', (socket) => {
    const { userId, sessionId, deviceId } = socket.data;
    let state: 'online' | 'away' = 'online';
    const typingTimers = new Map<string, NodeJS.Timeout>();
    const lastTypingAt = new Map<string, number>();
    const log = logger.child({ socketId: socket.id, userId });

    const stopTyping = (conversationId: string) => {
      const timer = typingTimers.get(conversationId);
      if (!timer) return;
      clearTimeout(timer);
      typingTimers.delete(conversationId);
      socket.to(rooms.conversation(conversationId)).emit('typing:update', {
        conversationId,
        userId,
        isTyping: false,
      });
    };

    // ── Handlers (registered synchronously, before any await) ───────────────
    socket.on(
      'auth:refresh',
      defineHandler(z.object({ token: z.string().min(1) }), logger, async ({ token }) => {
        const { context, exp } = await tokens.inspect(token);
        if (context.sessionId !== sessionId || context.userId !== userId) {
          throw new AppError('UNAUTHENTICATED', 'Token belongs to a different session');
        }
        if (!(await sessions.isActive(sessionId))) {
          throw new AppError('UNAUTHENTICATED', 'Session has been signed out');
        }
        socket.data.tokenExp = exp;
        return {};
      }),
    );

    socket.on(
      'presence:update',
      defineHandler(z.object({ state: z.enum(['online', 'away']) }), logger, async (payload) => {
        state = payload.state;
        const change = await presence.set(userId, socket.id, state);
        await broadcastPresence(userId, change.before, change.after);
      }),
    );

    socket.on(
      'presence:subscribe',
      defineHandler(presenceSubscribeInputSchema, logger, async ({ userIds }) => {
        await enforce(RULES.presenceSubscribe, userId);
        const users = await presence.snapshot(userId, userIds);
        await socket.join(users.map((u) => rooms.presence(u.userId)));
        return { users };
      }),
    );

    socket.on(
      'presence:unsubscribe',
      defineHandler(presenceSubscribeInputSchema, logger, async ({ userIds }) => {
        for (const id of userIds) await socket.leave(rooms.presence(id));
      }),
    );

    socket.on(
      'conversation:join',
      defineHandler(z.object({ conversationId: idSchema }), logger, async ({ conversationId }) => {
        await conversations.requireMember(userId, conversationId);
        // A chat closed by the organisation lock can be read, but is never listened to.
        const locked = await conversations.lockedAmong(userId, [conversationId]);
        if (!locked.has(conversationId)) await socket.join(rooms.conversation(conversationId));
        const dto = await conversations.get(userId, conversationId);
        return { lastSeq: dto.lastSeq };
      }),
    );

    socket.on(
      'message:send',
      defineHandler(sendMessageInputSchema, logger, async (input) => {
        await enforce(RULES.messageSend, userId);
        await enforce(RULES.messageSendConversation, `${userId}:${input.conversationId}`);
        stopTyping(input.conversationId);
        return messages.send(userId, input);
      }),
    );

    socket.on(
      'message:read',
      defineHandler(markReadInputSchema, logger, async ({ conversationId, upToSeq }) => {
        await enforce(RULES.markRead, userId);
        return { unreadCount: await messages.markRead(userId, conversationId, upToSeq) };
      }),
    );

    socket.on(
      'message:delivered',
      defineHandler(markReadInputSchema, logger, async ({ conversationId, upToSeq }) => {
        await enforce(RULES.markRead, userId);
        await messages.markDelivered(userId, conversationId, upToSeq);
        return {};
      }),
    );

    socket.on(
      'message:edit',
      defineHandler(editMessageInputSchema, logger, async (input) => {
        await enforce(RULES.messageMutate, userId);
        return { message: await messages.edit(userId, input) };
      }),
    );

    socket.on(
      'message:delete',
      defineHandler(deleteMessageInputSchema, logger, async (input) => {
        await enforce(RULES.messageMutate, userId);
        await messages.remove(userId, input);
        return {};
      }),
    );

    socket.on(
      'message:react',
      defineHandler(reactInputSchema, logger, async (input) => {
        await enforce(RULES.messageMutate, userId);
        return { message: await messages.react(userId, input) };
      }),
    );

    socket.on(
      'message:forward',
      defineHandler(forwardInputSchema, logger, async (input) => {
        await enforce(RULES.messageForward, userId);
        return { messages: await messages.forward(userId, input) };
      }),
    );

    const typing = (isTyping: boolean) => (raw: unknown) => {
      const parsed = z.object({ conversationId: idSchema }).safeParse(raw);
      if (!parsed.success) return;
      const { conversationId } = parsed.data;
      // Rooms are only joined for conversations the user belongs to, so this is the access check.
      if (!socket.rooms.has(rooms.conversation(conversationId))) return;
      if (!isTyping) return stopTyping(conversationId);

      const now = Date.now();
      const refreshing = typingTimers.has(conversationId);
      if (now - (lastTypingAt.get(conversationId) ?? 0) < TYPING_MIN_GAP_MS && refreshing) return;
      lastTypingAt.set(conversationId, now);
      if (!refreshing) {
        socket.to(rooms.conversation(conversationId)).emit('typing:update', {
          conversationId,
          userId,
          isTyping: true,
        });
      }
      clearTimeout(typingTimers.get(conversationId));
      typingTimers.set(
        conversationId,
        setTimeout(() => stopTyping(conversationId), TYPING_EXPIRY_MS),
      );
    };
    // ── Calls ──────────────────────────────────────────────────────────────
    socket.on(
      'call:invite',
      defineHandler(callInviteInputSchema, logger, async (input) => {
        await enforce(RULES.callInvite, userId);
        return calls.invite(userId, socket.id, input);
      }),
    );
    socket.on(
      'call:accept',
      defineHandler(callIdInputSchema, logger, ({ callId }) =>
        calls.accept(userId, socket.id, callId),
      ),
    );
    socket.on(
      'call:reject',
      defineHandler(callIdInputSchema, logger, async ({ callId }) => {
        await calls.reject(userId, callId);
        return {};
      }),
    );
    socket.on(
      'call:end',
      defineHandler(callIdInputSchema, logger, async ({ callId }) => {
        await calls.end(userId, callId);
        return {};
      }),
    );
    socket.on(
      'call:signal',
      defineHandler(callSignalInputSchema, logger, async ({ callId, data }) => {
        await enforce(RULES.callSignal, userId);
        await calls.signal(userId, socket.id, callId, data);
        return {};
      }),
    );
    socket.on(
      'call:media-state',
      defineHandler(callMediaStateSchema, logger, async (state) => {
        await calls.mediaState(userId, socket.id, state);
        return {};
      }),
    );

    socket.on(
      'groupcall:start',
      defineHandler(groupCallStartInputSchema, logger, async (input) => {
        await enforce(RULES.callInvite, userId);
        return groupCalls.start(userId, socket.id, input);
      }),
    );
    socket.on(
      'groupcall:join',
      defineHandler(groupCallConversationInputSchema, logger, ({ conversationId }) =>
        groupCalls.join(userId, socket.id, conversationId),
      ),
    );
    socket.on(
      'groupcall:leave',
      defineHandler(groupCallConversationInputSchema, logger, async ({ conversationId }) => {
        await groupCalls.leave(userId, socket.id, conversationId);
        return {};
      }),
    );
    socket.on(
      'groupcall:state',
      defineHandler(groupCallConversationInputSchema, logger, async ({ conversationId }) => ({
        call: await groupCalls.state(userId, conversationId),
      })),
    );

    registerWorkspaceSockets(socket, {
      workspaces,
      docs: workspaceDocs,
      logger,
      enforceJoin: (id) => enforce(RULES.workspaceJoin, id),
    });

    socket.on('typing:start', typing(true));
    socket.on('typing:stop', typing(false));

    // ── Heartbeat: keeps presence alive and enforces session / token validity ──
    let ticks = 0;
    const heartbeat = setInterval(() => {
      void (async () => {
        try {
          ticks += 1;
          if (Date.now() / 1000 > socket.data.tokenExp + TOKEN_GRACE_SECONDS) {
            socket.emit('session:revoked', { reason: 'TOKEN_EXPIRED' });
            socket.disconnect(true);
            return;
          }
          if (ticks % 2 === 0 && !(await sessions.isActive(sessionId))) {
            socket.emit('session:revoked', { reason: 'SESSION_REVOKED' });
            socket.disconnect(true);
            return;
          }
          await presence.set(userId, socket.id, state);
        } catch (error) {
          log.warn({ err: error }, 'heartbeat failed');
        }
      })();
    }, HEARTBEAT_MS);
    heartbeat.unref();

    socket.on('disconnect', () => {
      clearInterval(heartbeat);
      for (const id of [...typingTimers.keys()]) stopTyping(id);
      void calls
        .onDisconnect(userId, socket.id)
        .catch((error: unknown) => log.warn({ err: error }, 'call cleanup failed'));
      void groupCalls.onDisconnect(userId, socket.id);
      void presence
        .remove(userId, socket.id)
        .then((change) => broadcastPresence(userId, change.before, change.after))
        .catch((error: unknown) => log.warn({ err: error }, 'presence cleanup failed'));
    });

    // ── Initial subscriptions ───────────────────────────────────────────────
    void (async () => {
      try {
        await socket.join([rooms.user(userId), rooms.session(sessionId)]);
        const conversationIds = await conversations.roomIdsFor(userId);
        await socket.join(conversationIds.map(rooms.conversation));
        const change = await presence.set(userId, socket.id, state);
        await broadcastPresence(userId, change.before, change.after);
        // Everything that was waiting for this device now counts as delivered (grey double tick).
        await messages.markAllDelivered(userId);
        socket.emit('session:ready', {
          userId,
          serverTime: new Date().toISOString(),
          joinedConversationCount: conversationIds.length,
        });
        // Opened from a call notification a moment after the invite: ring this device too.
        const ringing = await calls.ringingFor(userId).catch(() => null);
        if (ringing) socket.emit('call:incoming', ringing);
        log.debug({ deviceId }, 'socket connected');
      } catch (error) {
        log.error({ err: error }, 'socket initialisation failed');
        socket.disconnect(true);
      }
    })();
  });

  return {
    io,
    close: async () => {
      await new Promise<void>((resolve) => void io.close(() => resolve()));
      await workspaceDocs.flushAll();
      for (const close of closers) await close();
    },
  };
}
