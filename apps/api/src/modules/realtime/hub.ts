import type { Server } from 'socket.io';
import type {
  ClientToServerEvents,
  InterServerEvents,
  ServerToClientEvents,
  SocketData,
} from '@zevora/contracts';

export type ChatServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

/** Room names are built here and nowhere else. Clients never send or choose room names. */
export const rooms = {
  user: (userId: string) => `user:${userId}`,
  conversation: (conversationId: string) => `conv:${conversationId}`,
  session: (sessionId: string) => `session:${sessionId}`,
  presence: (userId: string) => `presence:${userId}`,
  workspace: (workspaceId: string) => `ws:${workspaceId}`,
};

/**
 * The only way services talk to connected clients. It starts detached (REST-only
 * processes such as the worker, and unit tests, simply emit nothing) and is attached to
 * the Socket.IO server once the HTTP server exists. With the Redis adapter enabled,
 * every call below reaches sockets on all API instances.
 */
export class RealtimeHub {
  private io: ChatServer | undefined;

  attach(io: ChatServer): void {
    this.io = io;
  }

  get server(): ChatServer | undefined {
    return this.io;
  }

  toConversation<E extends keyof ServerToClientEvents>(
    conversationId: string,
    event: E,
    ...args: Parameters<ServerToClientEvents[E]>
  ): void {
    this.io?.to(rooms.conversation(conversationId)).emit(event, ...args);
  }

  toUser<E extends keyof ServerToClientEvents>(
    userId: string,
    event: E,
    ...args: Parameters<ServerToClientEvents[E]>
  ): void {
    this.io?.to(rooms.user(userId)).emit(event, ...args);
  }

  /** One specific connected device (socket ids are rooms of their own). */
  toSocket<E extends keyof ServerToClientEvents>(
    socketId: string,
    event: E,
    ...args: Parameters<ServerToClientEvents[E]>
  ): void {
    this.io?.to(socketId).emit(event, ...args);
  }

  /** All of a person's devices except one (e.g. stop the other phones ringing). */
  toUserExcept<E extends keyof ServerToClientEvents>(
    userId: string,
    exceptSocketId: string,
    event: E,
    ...args: Parameters<ServerToClientEvents[E]>
  ): void {
    this.io
      ?.to(rooms.user(userId))
      .except(exceptSocketId)
      .emit(event, ...args);
  }

  /** Subscribes every connected device of these users to a conversation's events. */
  joinConversation(userIds: string[], conversationId: string): void {
    if (userIds.length === 0) return;
    this.io?.in(userIds.map(rooms.user)).socketsJoin(rooms.conversation(conversationId));
  }

  leaveConversation(userIds: string[], conversationId: string): void {
    if (userIds.length === 0) return;
    this.io?.in(userIds.map(rooms.user)).socketsLeave(rooms.conversation(conversationId));
  }

  /** Stops one person's devices watching another's presence. */
  /**
   * Takes a person off every shared board and file. Their client joins again, which gives
   * access only where they still belong.
   */
  async closeWorkspaces(userId: string): Promise<void> {
    const sockets = (await this.io?.in(rooms.user(userId)).fetchSockets()) ?? [];
    for (const socket of sockets) {
      for (const room of [...socket.rooms]) {
        if (!room.startsWith(rooms.workspace(''))) continue;
        socket.leave(room);
        socket.emit('workspace:reset', { id: room.slice(rooms.workspace('').length) });
      }
    }
  }

  /** The board or file is gone: everyone on it has to let go. */
  closeWorkspace(workspaceId: string): void {
    const room = rooms.workspace(workspaceId);
    this.io?.to(room).emit('workspace:reset', { id: workspaceId });
    this.io?.in(room).socketsLeave(room);
  }

  unwatchPresence(watcherId: string, watchedId: string): void {
    this.io?.in(rooms.user(watcherId)).socketsLeave(rooms.presence(watchedId));
  }

  /** Signs a session out of realtime immediately (it was revoked elsewhere). */
  disconnectSession(sessionId: string, reason: string): void {
    const room = this.io?.in(rooms.session(sessionId));
    room?.emit('session:revoked', { reason });
    room?.disconnectSockets(true);
  }
}
