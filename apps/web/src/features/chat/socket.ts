import type { Ack, ClientToServerEvents, ServerToClientEvents } from '@zevora/contracts';
import { io, type Socket } from 'socket.io-client';
import { useAuthStore } from '@/stores/auth-store';

export type ChatSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/**
 * WebSockets connect straight to the API (Vercel can't proxy them). The access token goes in
 * the handshake, never in a URL or cookie. `auth` is a function so every (re)connect sends
 * the *current* token, not the one from the first connection.
 */
export function createChatSocket(): ChatSocket {
  const url = process.env.NEXT_PUBLIC_SOCKET_URL ?? 'http://localhost:4000';
  return io(url, {
    transports: ['websocket'],
    autoConnect: false,
    // Socket.IO already backs off exponentially with jitter, so a restart doesn't stampede.
    reconnectionDelay: 800,
    reconnectionDelayMax: 8000,
    auth: (cb) => cb({ token: useAuthStore.getState().accessToken ?? '' }),
  });
}

/** Resolves with the server's ack, or rejects if it doesn't answer within `timeoutMs`. */
export function emitWithAck<T>(
  socket: ChatSocket,
  event: keyof ClientToServerEvents,
  payload: unknown,
  timeoutMs = 10_000,
): Promise<Ack<T>> {
  return new Promise((resolve, reject) => {
    (socket as Socket)
      .timeout(timeoutMs)
      .emit(event, payload, (error: Error | null, response: Ack<T>) => {
        if (error) reject(error);
        else resolve(response);
      });
  });
}
