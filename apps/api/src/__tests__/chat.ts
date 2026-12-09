import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type {
  ClientToServerEvents,
  ConversationDto,
  MessageDto,
  ServerToClientEvents,
} from '@zevora/contracts';
import { io as connectClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { attachGateway, type Gateway } from '../sockets/gateway.js';
import { signUp, type TestContext } from './integration.js';

export type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export interface ChatUser {
  id: string;
  token: string;
  username: string;
  auth: { Authorization: string };
}

/** Registers, verifies, signs in and claims a username (people without one aren't findable). */
export async function makeUser(
  ctx: TestContext,
  username: string,
  displayName = username,
): Promise<ChatUser> {
  const { accessToken } = await signUp(ctx, `${username}@example.com`, displayName);
  const auth = { Authorization: `Bearer ${accessToken}` };
  const me = await request(ctx.app)
    .patch('/api/v1/me/username')
    .set(auth)
    .send({ username })
    .expect(200);
  return { id: me.body.id as string, token: accessToken, username, auth };
}

export const direct = async (ctx: TestContext, from: ChatUser, to: ChatUser) =>
  (
    await request(ctx.app)
      .post('/api/v1/conversations/direct')
      .set(from.auth)
      .send({ userId: to.id })
      .expect(200)
  ).body as ConversationDto;

export const sendVia = (
  ctx: TestContext,
  user: ChatUser,
  conversationId: string,
  body: string,
  clientMessageId: string = crypto.randomUUID(),
) =>
  request(ctx.app)
    .post(`/api/v1/conversations/${conversationId}/messages`)
    .set(user.auth)
    .send({ clientMessageId, body });

export interface SocketHarness {
  url: string;
  gateway: Gateway;
  connect: (token: string) => ClientSocket;
  /** Connects and waits for `session:ready`. */
  ready: (token: string) => Promise<ClientSocket>;
  close: () => Promise<void>;
}

/** Serves the real gateway on a random port, backed by the test container. */
export async function startSockets(ctx: TestContext): Promise<SocketHarness> {
  const server: Server = createServer(ctx.app);
  const gateway = attachGateway(server, ctx.container);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const clients = new Set<ClientSocket>();

  const connect = (token: string) => {
    const socket: ClientSocket = connectClient(url, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
    });
    clients.add(socket);
    return socket;
  };
  return {
    url,
    gateway,
    connect,
    ready: (token) =>
      new Promise((resolve, reject) => {
        const socket = connect(token);
        socket.once('session:ready', () => resolve(socket));
        socket.once('connect_error', reject);
      }),
    close: async () => {
      for (const client of clients) client.close();
      await gateway.close();
    },
  };
}

/** Generic helpers address events by name; the typed event map isn't needed for that. */
const untyped = (socket: ClientSocket): Socket => socket;

/** Resolves with the next payload of `event`, or rejects after `ms`. */
export function next<E extends keyof ServerToClientEvents>(
  socket: ClientSocket,
  event: E,
  ms = 2000,
): Promise<Parameters<ServerToClientEvents[E]>[0]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), ms);
    untyped(socket).once(String(event), (payload: unknown) => {
      clearTimeout(timer);
      resolve(payload as Parameters<ServerToClientEvents[E]>[0]);
    });
  });
}

/** Asserts that `event` does NOT arrive within `ms`. */
export function never(
  socket: ClientSocket,
  event: keyof ServerToClientEvents,
  ms = 400,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const handler = () => reject(new Error(`unexpected ${event}`));
    untyped(socket).once(String(event), handler);
    setTimeout(() => {
      untyped(socket).off(String(event), handler);
      resolve();
    }, ms);
  });
}

export type Ack<T> =
  { ok: true; data: T } | { ok: false; error: { code: string; retryable: boolean } };

export const emitAck = <T>(
  socket: ClientSocket,
  event: string,
  payload: unknown,
): Promise<Ack<T>> =>
  new Promise((resolve) => {
    untyped(socket).emit(event, payload, (response: Ack<T>) => resolve(response));
  });

export type { MessageDto };
