/**
 * Typed Socket.IO event maps. Event names exist ONLY here (see docs/SOCKET_EVENTS.md).
 * Domains are added stage by stage; Stage 3 introduces messaging and presence events.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface ClientToServerEvents {}

export interface ServerToClientEvents {
  'session:ready': (payload: { userId: string; serverTime: string }) => void;
  'session:revoked': (payload: { reason: string }) => void;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface InterServerEvents {}

export interface SocketData {
  userId: string;
  sessionId: string;
  deviceId: string;
}
