import {
  workspaceAwarenessSchema,
  workspaceIdSchema,
  workspaceJoinSchema,
  workspaceUpdateSchema,
  type ClientToServerEvents,
  type InterServerEvents,
  type ServerToClientEvents,
  type SocketData,
} from '@zevora/contracts';
import type { Socket } from 'socket.io';
import type { Logger } from '../../infra/logger.js';
import { AppError } from '../../lib/app-error.js';
import { defineHandler } from '../../sockets/handler.js';
import { rooms } from '../realtime/hub.js';
import type { WorkspaceDocs } from './workspace-docs.js';
import type { WorkspacesService } from './workspaces.service.js';

type ChatSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

/** How long "you may edit this" is trusted. Removal does not wait for it: the room is left. */
const RECHECK_MS = 30_000;

/** A cheap per-connection limit: these events are too frequent to count in Redis. */
function allowance(limit: number, windowMs: number) {
  let count = 0;
  let since = 0;
  return () => {
    const now = Date.now();
    if (now - since > windowMs) [since, count] = [now, 0];
    return (count += 1) <= limit;
  };
}

export function registerWorkspaceSockets(
  socket: ChatSocket,
  deps: {
    workspaces: WorkspacesService;
    docs: WorkspaceDocs;
    logger: Logger;
    enforceJoin: (userId: string) => Promise<void>;
  },
): void {
  const { workspaces, docs, logger, enforceJoin } = deps;
  const { userId } = socket.data;
  const joined = new Map<string, { clientId: number; canEdit: boolean; checkedAt: number }>();
  const updates = allowance(60, 5_000);
  const cursors = allowance(150, 5_000);

  const leave = (id: string) => {
    const mine = joined.get(id);
    if (!mine) return;
    joined.delete(id);
    socket.to(rooms.workspace(id)).emit('workspace:peer-left', { id, clientId: mine.clientId });
    void socket.leave(rooms.workspace(id));
  };

  socket.on(
    'workspace:join',
    defineHandler(workspaceJoinSchema, logger, async ({ id, clientId }) => {
      await enforceJoin(userId);
      await workspaces.access(userId, id);
      await socket.join(rooms.workspace(id));
      try {
        // Asked again now we are listening: a removal in between would not have reached us.
        const { canEdit } = await workspaces.access(userId, id);
        const state = await docs.load(id);
        joined.set(id, { clientId, canEdit, checkedAt: Date.now() });
        socket.to(rooms.workspace(id)).emit('workspace:peer-joined', { id });
        return { state, canEdit };
      } catch (error) {
        await socket.leave(rooms.workspace(id));
        throw error;
      }
    }),
  );

  socket.on(
    'workspace:update',
    defineHandler(workspaceUpdateSchema, logger, async ({ id, update }) => {
      const mine = joined.get(id);
      // Being in the room is the proof of access: removal takes people out of it.
      if (!mine || !socket.rooms.has(rooms.workspace(id))) {
        throw new AppError('FORBIDDEN', 'Open it again');
      }
      if (!updates()) throw new AppError('RATE_LIMITED', 'Slow down a little');
      if (Date.now() - mine.checkedAt > RECHECK_MS) {
        mine.canEdit = (await workspaces.access(userId, id)).canEdit;
        mine.checkedAt = Date.now();
      }
      if (!mine.canEdit) throw new AppError('FORBIDDEN', 'This is read-only');
      docs.apply(id, update);
      socket.to(rooms.workspace(id)).emit('workspace:update', { id, update });
      return {};
    }),
  );

  socket.on('workspace:awareness', (raw: unknown) => {
    const parsed = workspaceAwarenessSchema.safeParse(raw);
    if (!parsed.success || !socket.rooms.has(rooms.workspace(parsed.data.id)) || !cursors()) return;
    socket.to(rooms.workspace(parsed.data.id)).emit('workspace:awareness', parsed.data);
  });

  socket.on('workspace:leave', (raw: unknown) => {
    const parsed = workspaceIdSchema.safeParse(raw);
    if (parsed.success) leave(parsed.data.id);
  });

  socket.on('disconnecting', () => {
    for (const id of [...joined.keys()]) leave(id);
  });
}
