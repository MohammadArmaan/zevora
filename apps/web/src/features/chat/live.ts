import type { ChatSocket } from './socket';

/**
 * The currently connected socket, if any. Plain module state (not React state) so that
 * actions such as "send message" work from anywhere without prop drilling.
 */
let current: ChatSocket | null = null;

export const liveSocket = {
  get: (): ChatSocket | null => current,
  set: (socket: ChatSocket | null) => {
    current = socket;
  },
  /** Connected right now (not merely created). */
  connected: (): ChatSocket | null => (current?.connected ? current : null),
};
