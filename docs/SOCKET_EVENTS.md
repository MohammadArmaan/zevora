# Zevora — Socket.IO Event Contract

> Status: Stage 0 draft for review. Source of truth will be `packages/contracts/src/socket/*.ts`. Every event below has a Zod schema there, and the typed maps `ClientToServerEvents` / `ServerToClientEvents` are inferred from them. No string literals for event names outside `contracts`.

## 1. Conventions

- **Namespace:** default `/` (single gateway). Separate namespaces only if a feature needs different auth (e.g. a future `/admin`).
- **Transport:** `websocket` first, polling fallback. Sticky sessions are not required when the client uses `transports: ['websocket']`. The web client does this, with polling enabled only as a fallback.
- **Naming:** `domain:action` (client intents are imperative, server events are past-tense/state).
- **Acks:** every client→server mutation uses an ack callback returning
  ```ts
  type Ack<T> =
    | { ok: true; data: T }
    | { ok: false; error: { code: ErrorCode; message: string; retryable: boolean } };
  ```
- **Validation:** each handler is wrapped by `defineHandler(schema, fn)`, which parses the payload, applies the per-event rate limit, catches errors and always resolves the ack.
- **Identity:** `socket.data.userId` / `deviceId` / `sessionId` are set during handshake auth. Payloads never carry `userId` for the actor; if they do, it is ignored.
- **Rooms (server-controlled only):** `user:<userId>`, `conv:<conversationId>`, `call:<callId>`, `loc:<shareId>`. Clients never send room names.

## 2. Connection lifecycle

| Event             | Dir | Payload / notes                                                                                            |
| ----------------- | --- | ---------------------------------------------------------------------------------------------------------- |
| handshake         | C→S | `auth: { token: <accessJWT>, deviceId, lastSyncAt? }`                                                      |
| `connect_error`   | S→C | `{ message: 'UNAUTHORIZED' \| 'TOKEN_EXPIRED' \| 'RATE_LIMITED' }` → client refreshes token and reconnects |
| `session:ready`   | S→C | `{ userId, serverTime, joinedConversationCount }` emitted after auto-joins complete                        |
| `session:revoked` | S→C | Session was revoked elsewhere → client logs out; server disconnects                                        |
| `auth:refresh`    | C→S | `{ token }` ack → swap the token on a long-lived socket before expiry                                      |
| `disconnect`      | —   | Server cleans presence, typing, active call ringing                                                        |

**Handshake auth:** verify JWT signature/expiry → load session (check not revoked; Redis-cached 60 s) → set `socket.data` → join `user:<id>` → join `conv:<id>` for all active memberships → presence online.

**Token expiry on open sockets:** a periodic check (every 60 s) disconnects sockets whose session was revoked. Expired access tokens are tolerated for an already-open socket until `exp + 5 min`. The client must call `auth:refresh` before then.

## 3. Presence

| Event                  | Dir | Payload                                                                    |
| ---------------------- | --- | -------------------------------------------------------------------------- |
| `presence:update`      | C→S | `{ state: 'online' \| 'away' }` (tab visibility)                           |
| `presence:subscribe`   | C→S | `{ userIds: uuid[] (≤ 200) }` ack → `presence:snapshot`                    |
| `presence:unsubscribe` | C→S | `{ userIds }`                                                              |
| `presence:snapshot`    | S→C | `{ users: { userId, state: 'online'\|'away'\|'offline', lastSeenAt? }[] }` |
| `presence:changed`     | S→C | `{ userId, state, lastSeenAt? }`                                           |

**Multi-device model (Redis):**

- `presence:conn:<userId>` → hash `{ socketId: deviceId|state|heartbeatTs }`
- A user is **online** if any connection is `online`, **away** if all are `away`, and **offline** when the hash is empty.
- Connections expire through heartbeats (30 s TTL refresh), so crashed instances don't leave ghosts.
- Transitions are emitted only when the aggregate state changes, to the subscribers' `user:` rooms, and are filtered by the target's `lastSeenVisibility` and block lists.

## 4. Conversations & messaging

### Client → Server

| Event                           | Payload                                                                                                                                | Ack data                                      |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `conversation:join`             | `{ conversationId }` (needed only for conversations created after connect; normally auto-joined)                                       | `{ lastSeq }`                                 |
| `conversation:leave`            | `{ conversationId }` (stop receiving room events; not leaving the group)                                                               | `{}`                                          |
| `message:send`                  | `{ clientMessageId: uuid, conversationId, type, body?, metadata, attachmentIds?: uuid[], replyToMessageId?, forwardedFromMessageId? }` | `{ message: MessageDTO, duplicate: boolean }` |
| `message:edit`                  | `{ messageId, body }` (≤ 15 min, TEXT/caption only)                                                                                    | `{ message }`                                 |
| `message:delete`                | `{ messageId, scope: 'me' \| 'everyone' }`                                                                                             | `{}`                                          |
| `message:react`                 | `{ messageId, emoji \| null }`                                                                                                         | `{}`                                          |
| `message:delivered`             | `{ conversationId, upToSeq }`                                                                                                          | `{}`                                          |
| `message:read`                  | `{ conversationId, upToSeq }`                                                                                                          | `{ unreadCount }`                             |
| `message:pin` / `message:unpin` | `{ messageId }`                                                                                                                        | `{}`                                          |
| `typing:start` / `typing:stop`  | `{ conversationId }`                                                                                                                   | none (fire-and-forget, rate limited)          |

### Server → Client

| Event                         | Room                              | Payload                                                                                                                               |
| ----------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `conversation:joined`         | `user:`                           | `{ conversation: ConversationDTO }` (added to a new group/DM)                                                                         |
| `conversation:updated`        | `conv:`                           | `{ conversationId, patch }`                                                                                                           |
| `conversation:member-changed` | `conv:`                           | `{ conversationId, userId, change: 'added'\|'removed'\|'role' }`                                                                      |
| `message:new`                 | `conv:`                           | `{ message: MessageDTO }`                                                                                                             |
| `message:ack`                 | —                                 | Delivered as the ack of `message:send` (not a separate event)                                                                         |
| `message:updated`             | `conv:`                           | `{ message }`                                                                                                                         |
| `message:deleted`             | `conv:` (everyone) / `user:` (me) | `{ conversationId, messageId, scope }`                                                                                                |
| `message:reaction`            | `conv:`                           | `{ messageId, userId, emoji \| null }`                                                                                                |
| `message:delivered`           | `conv:`                           | `{ conversationId, userId, upToSeq }`                                                                                                 |
| `message:read`                | `conv:`                           | `{ conversationId, userId, upToSeq }` (suppressed if the reader disabled read receipts; then sent only to the reader's other devices) |
| `typing:update`               | `conv:` (excluding sender)        | `{ conversationId, userId, isTyping }` (server auto-expires after 6 s)                                                                |
| `unread:changed`              | `user:`                           | `{ conversationId, unreadCount }` (multi-device sync)                                                                                 |

**Send semantics:** see `ARCHITECTURE.md` §5. The ack is returned only after the DB commit. Clients render an optimistic bubble keyed by `clientMessageId` and reconcile on ack/`message:new`. A send with no ack after 10 s is retried with the same `clientMessageId`.

**Reconnect & gap recovery:** on `session:ready`, the client calls `GET /api/v1/sync?cursor=<lastSyncAt>`. It returns the conversations changed since then with their `lastSeq`. For each conversation where `local lastSeq < server lastSeq`, it fetches `GET /conversations/:id/messages?afterSeq=`.

### 3b additions (implemented)

Every mutation also has a REST twin that calls the same service method (`PATCH /messages/:id`, `DELETE /messages/:id?scope=me|everyone`, `PUT /messages/:id/reaction`, `POST /messages/:id/forward`).

| Event (C→S)         | Payload                                  | Notes                                                                               |
| ------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------- |
| `message:edit`      | `{ messageId, body }`                    | Sender only, TEXT only, within 15 min. Others get `message:updated`.                |
| `message:delete`    | `{ messageId, scope: 'me'\|'everyone' }` | `everyone`: sender only, within 48 h; content is wiped, a tombstone remains.        |
| `message:react`     | `{ messageId, emoji \| null }`           | One reaction per person; a new emoji replaces the old; `null` removes it.           |
| `message:forward`   | `{ messageId, conversationIds[≤5] }`     | All targets are checked first (404 if any isn't yours); nothing is sent on failure. |
| `message:delivered` | `{ conversationId, upToSeq }`            | Capped at the real last seq; never moves backwards.                                 |

| Event (S→C)       | Payload                                             | Notes                                                                  |
| ----------------- | --------------------------------------------------- | ---------------------------------------------------------------------- |
| `message:updated` | `{ message }`                                       | Edit, reaction change, or "delete for everyone" tombstone.             |
| `message:removed` | `{ conversationId, messageId }`                     | "Delete for me": sent only to that user's devices.                     |
| `receipt:update`  | `{ conversationId, userId, deliveredSeq, readSeq }` | Drives ticks: ✓ sent, ✓✓ delivered, bright ✓✓ read (groups: everyone). |

A device that connects marks everything waiting for it as delivered. Mentions are sent as `mentions: userId[]` on `message:send`; the server keeps only current members.

## 5. Calls (signaling)

| Event                               | Dir                       | Payload                                                                               |
| ----------------------------------- | ------------------------- | ------------------------------------------------------------------------------------- |
| `call:invite`                       | C→S                       | `{ conversationId, kind: 'VOICE'\|'VIDEO', clientCallId }` ack `{ call, iceServers }` |
| `call:incoming`                     | S→C (`user:` of invitees) | `{ call, from }`                                                                      |
| `call:ringing`                      | C→S / S→C                 | `{ callId }` (callee device is ringing)                                               |
| `call:accept`                       | C→S                       | `{ callId }` ack `{ call, participants, iceServers }`                                 |
| `call:reject`                       | C→S                       | `{ callId, reason?: 'busy'\|'declined' }`                                             |
| `call:offer`                        | C→S→C                     | `{ callId, toUserId, toDeviceId, sdp }` relayed only if both are participants         |
| `call:answer`                       | C→S→C                     | `{ callId, toUserId, toDeviceId, sdp }`                                               |
| `call:ice-candidate`                | C→S→C                     | `{ callId, toUserId, toDeviceId, candidate }` (rate limited; batched)                 |
| `call:ice-restart`                  | C→S→C                     | `{ callId, toUserId, toDeviceId, sdp }`                                               |
| `call:media-state`                  | C→S → `call:`             | `{ callId, audio: bool, video: bool, screen: bool }`                                  |
| `call:participant-joined` / `-left` | S→C (`call:`)             | `{ callId, userId, deviceId }`                                                        |
| `call:end`                          | C→S                       | `{ callId }` (leave; the call ends when < 2 participants remain)                      |
| `call:ended`                        | S→C                       | `{ callId, reason, durationMs }`                                                      |
| `call:answered-elsewhere`           | S→C (`user:`)             | stop ringing on the user's other devices                                              |

- Ringing times out server-side after 45 s → `MISSED`. Calls are tracked in Redis (`call:<id>` state) plus `Call` rows.
- **SFU mode (Stage 5b):** `call:accept` returns `{ sfuUrl, sfuToken (short-lived, room-scoped) }` instead of relaying offers/answers. The SFU does its own media signaling.

## 6. Live location

| Event                    | Dir           | Payload                                                                                       |
| ------------------------ | ------------- | --------------------------------------------------------------------------------------------- |
| `location:share:start`   | C→S           | `{ conversationId, durationMin: 15\|60\|480, initial: LocationFix }` ack `{ share, message }` |
| `location:share:update`  | C→S           | `{ shareId, fix: LocationFix }` (validated, throttled ≤ 1/3 s)                                |
| `location:share:stop`    | C→S           | `{ shareId }`                                                                                 |
| `location:share:updated` | S→C (`conv:`) | `{ shareId, userId, fix }`                                                                    |
| `location:share:ended`   | S→C (`conv:`) | `{ shareId, reason: 'MANUAL'\|'EXPIRED'\|'REVOKED'\|'LEFT_CONVERSATION' }`                    |

`LocationFix = { lat, lng, accuracyM, altitude?, heading?, speedMps?, capturedAt }`. Expiry is enforced by a delayed BullMQ job **and** checked on every update.

## 7. AI, calendar, notifications

| Event                         | Dir           | Payload                                                                 |
| ----------------------------- | ------------- | ----------------------------------------------------------------------- |
| `ai:job:progress`             | S→C (`user:`) | `{ jobId, status, partial? }` (streamed tokens for summaries/assistant) |
| `ai:job:completed`            | S→C (`user:`) | `{ jobId, artifactId }`                                                 |
| `event:proposal`              | S→C (`user:`) | `{ proposal: EventProposalDTO }`                                        |
| `notification:new`            | S→C (`user:`) | `{ notification }`                                                      |
| `meeting:transcription-state` | S→C (`call:`) | `{ callId, active: bool, startedBy }` (mandatory visible indicator)     |

## 8. Rate limits (initial, tunable; Redis sliding window)

| Event                   | Limit                                           |
| ----------------------- | ----------------------------------------------- |
| connect attempts        | 20/min per IP, 10/min per user                  |
| `message:send`          | 30/10 s per user; 5/s per conversation per user |
| `typing:*`              | 1/2 s per conversation                          |
| `message:react`         | 20/10 s                                         |
| `call:ice-candidate`    | 100/10 s per call                               |
| `location:share:update` | 1/3 s per share                                 |
| `presence:subscribe`    | 10/min                                          |

Exceeding a limit → ack `{ ok:false, error:{ code:'RATE_LIMITED', retryable:true } }`. Repeated abuse leads to disconnect and an audit entry.

## 9. Scaling

- `@socket.io/redis-adapter` on Upstash (TCP/TLS, ioredis; separate pub & sub connections).
- No in-memory state is authoritative: presence, typing, call state and live locations live in Redis with TTLs.
- On deploy, Render sends SIGTERM → `io.close()` → clients reconnect (with jittered backoff) to healthy instances and run gap recovery.

## 10. Media messages (3c)

- Files are uploaded over REST first: `POST /conversations/:id/attachments` (multipart: `durationMs`, `voice`, then `file`) returns `{ attachment }`. Then `message:send` (or `POST /conversations/:id/messages`) carries `type` (`IMAGE|VIDEO|AUDIO|DOCUMENT|VOICE_NOTE|LOCATION`), `attachmentIds` (up to 10; photos and videos may be mixed) and an optional `body` caption (≤1024). `LOCATION` carries `location { latitude, longitude, accuracy?, label? }`.
- `GET /media/:id/url` returns fresh signed URLs for a file the caller can see.
- Link previews resolve in the background after the message is stored; the server then broadcasts `message:updated` with `linkPreview` filled in.
- `CONTACT` (`contactUserId`), `POLL` (`poll { question, options[2..12], multiple }`) and `EVENT` (`calendarEvent { title, startsAt, place?, description? }`) are sent the same way; the server stores them in `metadata.contact | poll | calendarEvent`.
- Votes and RSVPs: `PUT /messages/:id/response { values }` (poll: option ids; event: `GOING|MAYBE|NOT_GOING`; empty clears). The result arrives on everyone's devices as `message:updated` with `responses: [{ value, userIds }]`.
- `GET /media/:id/url?download=1` returns a link signed with a "save as" header, so browsers actually save images and videos (the `download` attribute is ignored on cross-origin links).

## 11. Personalisation (3d)

- `PATCH /me/preferences` merges a partial settings object (accent, fontSize, density, reduceMotion, defaultWallpaper, enterToSend, linkPreviews, messageSounds, desktopNotifications, notificationPreview).
- `PUT /conversations/:id/appearance { wallpaper, accent }` sets the caller's private look for one chat (`wallpaper`: `{kind:'preset',id}`, `{kind:'color',value}` or `{kind:'image',assetId}` from `POST /conversations/:id/attachments`). Replacing or clearing a picture deletes the old file. Other members never see it.
- `avatarUrl` is an https link or `preset:pNN` for a built-in avatar; `PATCH /me/profile { avatarPreset }` replaces an uploaded photo.
- With read receipts off, `receipt:update` carries `readSeq: 0` for that person and `lastReadSeq` is reported as 0 to others.

## 12. One-to-one calls (3e, as built)

This replaces the device-based draft in §5 for 1:1 calls. Group calls (LiveKit) come next; `call:invite` on a group returns `VALIDATION_FAILED`.

| Event                     | Dir  | Payload                                                                                 |
| ------------------------- | ---- | --------------------------------------------------------------------------------------- |
| `call:invite`             | C→S  | `{ conversationId, kind }` ack `{ call, iceServers }`. Rings the other person's devices |
| `call:incoming`           | S→C  | `{ call, from }` to every device of the callee                                          |
| `call:accept`             | C→S  | `{ callId }` ack `{ call, iceServers }`. Callee only; binds the call to this socket     |
| `call:accepted`           | S→C  | `{ callId }` to the caller's socket; the caller then sends the offer                    |
| `call:reject`             | C→S  | `{ callId }`. Callee → `DECLINED`; caller while ringing → `CANCELLED`                   |
| `call:signal`             | both | `{ callId, data }` offer / answer / ICE candidate, relayed opaquely to the other socket |
| `call:media-state`        | both | `{ callId, audio, video, screen }`, relayed with `userId`                               |
| `call:end`                | C→S  | `{ callId }`                                                                            |
| `call:ended`              | S→C  | `{ callId, reason, durationMs }` to both users' rooms                                   |
| `call:answered-elsewhere` | S→C  | `{ callId }` to the callee's other devices                                              |

- State lives in Redis (`call:<id>`, `callof:<userId>`, 3 h TTL). Ring timeout 45 s → `MISSED`; a dropped socket during an active call gets 10 s grace, then `DISCONNECTED`. A caller dropping while ringing → `CANCELLED`.
- Both people must be free (`CONFLICT` if either is already in a call). Strangers get `NOT_FOUND`. Only the socket that accepted/placed the call may signal.
- Each finished call becomes a SYSTEM message `{ event: 'CALL', actorId, callKind, outcome, durationMs }`.
- Media flows peer-to-peer. ICE servers come from `STUN_URLS`; with `TURN_URLS` + `TURN_SHARED_SECRET` set, short-lived coturn credentials (`use-auth-secret`, HMAC-SHA1, 1 h) are added. Strict corporate networks need a TURN server (coturn) to connect.
- Browser: the video transceiver always exists, so camera and screen share use `replaceTrack` (no renegotiation). The callee prepares its peer connection before accepting so the offer can never arrive first.

## 13. Group calls (3e-2, as built)

Group chats call through a LiveKit SFU. Our sockets only start, join and leave; audio, video and screen share travel through LiveKit.

| Event                | Dir | Payload                                                                                             |
| -------------------- | --- | --------------------------------------------------------------------------------------------------- |
| `groupcall:start`    | C→S | `{ conversationId, kind }` ack `{ call, livekit: { url, token } }`. Joins if one is already running |
| `groupcall:join`     | C→S | `{ conversationId }` ack `{ call, livekit }`                                                        |
| `groupcall:leave`    | C→S | `{ conversationId }`                                                                                |
| `groupcall:state`    | C→S | `{ conversationId }` ack `{ call \| null }` (used when a group chat opens)                          |
| `groupcall:incoming` | S→C | `{ call, from }` to every other member's devices when a call starts                                 |
| `groupcall:updated`  | S→C | `{ conversationId, call \| null }` to the group's room whenever the roster changes; `null` = ended  |

- Members only (`NOT_FOUND` otherwise), GROUP conversations only, one call per group, and one call per person (`CONFLICT`, shared with 1:1 calls). Without `LIVEKIT_URL`/`LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET` the server answers `VALIDATION_FAILED` ("not set up").
- The token is a 6 h LiveKit room token for room `zevora-<conversationId>`: identity = user id, name = display name, publish and subscribe allowed.
- Roster lives in Redis (`gcall:<conversationId>`); a dropped socket frees its seat. When the last person leaves the call is recorded as a SYSTEM message `{ event: 'CALL', group: true, callKind, outcome: 'ENDED' | 'MISSED', durationMs, participants }` (MISSED = nobody else joined).
- Local dev: `pnpm infra:up` starts LiveKit (dev keys in `infrastructure/livekit/livekit.yaml`; the `.env` values are `ws://localhost:7880` / `devkey` / `devsecret-devsecret-devsecret-0123`). Production: LiveKit Cloud free tier first, self-hosted later, same variables.

## 14. Shared boards and code (workspace)

For members of the organisation that owns the board or file. `update` is a binary Yjs message; awareness carries names and cursors.

| Event                   | Dir | Payload                                                                 |
| ----------------------- | --- | ----------------------------------------------------------------------- |
| `workspace:join`        | C→S | `{ id, clientId }` ack `{ state, canEdit }`                             |
| `workspace:update`      | C↔S | `{ id, update }` (≤ 400 KB; acked to the sender, relayed to the others) |
| `workspace:awareness`   | C↔S | `{ id, update }` (≤ 8 KB, fire-and-forget)                              |
| `workspace:leave`       | C→S | `{ id }`                                                                |
| `workspace:peer-joined` | S→C | `{ id }`: others send their cursor again                                |
| `workspace:peer-left`   | S→C | `{ id, clientId }`                                                      |
| `workspace:reset`       | S→C | `{ id }`: join again (membership changed, or it was deleted)            |

The socket frame limit is 512 KB to allow for board changes.
