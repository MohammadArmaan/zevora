/**
 * Typed Socket.IO event maps. Event names exist ONLY here (see docs/SOCKET_EVENTS.md).
 * Every client→server mutation resolves through an ack (`Ack<T>`).
 */
import type { CallNotesDto } from '../call-notes';
import type {
  ConversationDto,
  DeleteMessageInput,
  EditMessageInput,
  ForwardInput,
  MarkReadInput,
  ReactInput,
  MessageDto,
  PresenceEntry,
  PresenceState,
  SendMessageInput,
} from '../chat';
import type { AckCallback } from './ack';
import type {
  CallDto,
  CallEndReason,
  CallMediaState,
  CallSignal,
  GroupCallDto,
  GroupCallJoin,
  IceServer,
} from '../calls';
import type { UserSummary } from '../chat';

export interface ClientToServerEvents {
  'auth:refresh': (payload: { token: string }, ack: AckCallback<Record<string, never>>) => void;

  'presence:update': (payload: { state: 'online' | 'away' }) => void;
  'presence:subscribe': (
    payload: { userIds: string[] },
    ack: AckCallback<{ users: PresenceEntry[] }>,
  ) => void;
  'presence:unsubscribe': (payload: { userIds: string[] }) => void;

  'conversation:join': (
    payload: { conversationId: string },
    ack: AckCallback<{ lastSeq: number }>,
  ) => void;

  'message:send': (
    payload: SendMessageInput,
    ack: AckCallback<{ message: MessageDto; duplicate: boolean }>,
  ) => void;
  'message:read': (payload: MarkReadInput, ack: AckCallback<{ unreadCount: number }>) => void;
  /** The device received messages up to `upToSeq` (drives the double grey tick). */
  'message:delivered': (payload: MarkReadInput, ack: AckCallback<Record<string, never>>) => void;
  'message:edit': (payload: EditMessageInput, ack: AckCallback<{ message: MessageDto }>) => void;
  'message:delete': (payload: DeleteMessageInput, ack: AckCallback<Record<string, never>>) => void;
  'message:react': (payload: ReactInput, ack: AckCallback<{ message: MessageDto }>) => void;
  'message:forward': (payload: ForwardInput, ack: AckCallback<{ messages: MessageDto[] }>) => void;

  'call:invite': (
    payload: { conversationId: string; kind: 'VOICE' | 'VIDEO' },
    ack: AckCallback<{ call: CallDto; iceServers: IceServer[] }>,
  ) => void;
  'call:accept': (
    payload: { callId: string },
    ack: AckCallback<{ call: CallDto; iceServers: IceServer[] }>,
  ) => void;
  /** Callee declines, or the caller cancels while it is still ringing. */
  'call:reject': (payload: { callId: string }, ack: AckCallback<Record<string, never>>) => void;
  'call:end': (payload: { callId: string }, ack: AckCallback<Record<string, never>>) => void;
  'call:signal': (
    payload: { callId: string; data: CallSignal },
    ack: AckCallback<Record<string, never>>,
  ) => void;
  'call:media-state': (payload: CallMediaState) => void;

  // Group calls run through LiveKit; these only start, join and leave the room.
  'groupcall:start': (
    payload: { conversationId: string; kind: 'VOICE' | 'VIDEO' },
    ack: AckCallback<GroupCallJoin>,
  ) => void;
  'groupcall:join': (payload: { conversationId: string }, ack: AckCallback<GroupCallJoin>) => void;
  'groupcall:leave': (
    payload: { conversationId: string },
    ack: AckCallback<Record<string, never>>,
  ) => void;
  'groupcall:state': (
    payload: { conversationId: string },
    ack: AckCallback<{ call: GroupCallDto | null }>,
  ) => void;

  'typing:start': (payload: { conversationId: string }) => void;
  'typing:stop': (payload: { conversationId: string }) => void;

  // Boards and code files edited together. `update` is a binary Yjs message.
  'workspace:join': (
    payload: { id: string; clientId: number },
    ack: AckCallback<{ state: Uint8Array; canEdit: boolean }>,
  ) => void;
  'workspace:update': (
    payload: { id: string; update: Uint8Array },
    ack: AckCallback<Record<string, never>>,
  ) => void;
  'workspace:awareness': (payload: { id: string; update: Uint8Array }) => void;
  'workspace:leave': (payload: { id: string }) => void;
}

export interface ServerToClientEvents {
  'session:ready': (payload: {
    userId: string;
    serverTime: string;
    joinedConversationCount: number;
  }) => void;
  'session:revoked': (payload: { reason: string }) => void;

  'presence:changed': (payload: {
    userId: string;
    state: PresenceState;
    lastSeenAt?: string;
  }) => void;

  /** You were added to a conversation (new DM or group). */
  'conversation:joined': (payload: { conversation: ConversationDto }) => void;
  /** Note-taking on this chat's call started, changed who is included, or ended (null). */
  'callnotes:updated': (payload: { conversationId: string; notes: CallNotesDto | null }) => void;
  /** You left or were removed: drop the chat. */
  'conversation:removed': (payload: { conversationId: string }) => void;
  'message:new': (payload: { message: MessageDto }) => void;
  /** An edit, a reaction change, or "delete for everyone" (the message arrives as a tombstone). */
  'message:updated': (payload: { message: MessageDto }) => void;
  /** "Delete for me": remove this message from this user's devices only. */
  'message:removed': (payload: { conversationId: string; messageId: string }) => void;
  /** A member's delivered/read watermarks moved. */
  'receipt:update': (payload: {
    conversationId: string;
    userId: string;
    deliveredSeq: number;
    readSeq: number;
  }) => void;
  /** Keeps unread badges in sync across the user's devices. */
  'unread:changed': (payload: { conversationId: string; unreadCount: number }) => void;
  'typing:update': (payload: { conversationId: string; userId: string; isTyping: boolean }) => void;

  'call:incoming': (payload: { call: CallDto; from: UserSummary }) => void;
  /** The callee picked up: the caller should now create and send the offer. */
  'call:accepted': (payload: { callId: string }) => void;
  'call:signal': (payload: { callId: string; data: CallSignal }) => void;
  'call:media-state': (payload: CallMediaState & { userId: string }) => void;
  'call:ended': (payload: { callId: string; reason: CallEndReason; durationMs: number }) => void;
  /** Another of your devices took the call: stop ringing here. */
  'call:answered-elsewhere': (payload: { callId: string }) => void;
  /** A group call started: ring everyone in the group except the starter. */
  'groupcall:incoming': (payload: { call: GroupCallDto; from: UserSummary }) => void;
  /** Who is on a group's call changed (`call: null` once it has ended). */
  'groupcall:updated': (payload: { conversationId: string; call: GroupCallDto | null }) => void;

  // Binary payloads arrive in the browser as ArrayBuffer.
  'workspace:update': (payload: { id: string; update: Uint8Array | ArrayBuffer }) => void;
  'workspace:awareness': (payload: { id: string; update: Uint8Array | ArrayBuffer }) => void;
  /** Someone opened it: send them your cursor. */
  'workspace:peer-joined': (payload: { id: string }) => void;
  'workspace:peer-left': (payload: { id: string; clientId: number }) => void;
  /** Stop listening and join again, which checks your access afresh. */
  'workspace:reset': (payload: { id: string }) => void;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface InterServerEvents {}

export interface SocketData {
  userId: string;
  sessionId: string;
  deviceId: string;
  /** Access-token expiry (epoch seconds); sockets outlive tokens by a grace period. */
  tokenExp: number;
}
