# Zevora — System Architecture

> Status: Stage 0 draft for review

## 1. High-level topology

```
                    ┌──────────────────────────────┐
  Browser (Next.js) │  <app>.vercel.app  (Vercel)  │
  ───────────────── └──────────────┬───────────────┘
        │ HTTPS REST via │ WSS (Socket.IO)   │ WebRTC media (UDP/TCP/TLS)
        │ Vercel /api/*  │ direct to Render  │
        │ proxy          │                   │
        ▼                ▼                   ▼
 ┌───────────────────────────────┐   ┌──────────────────────────────┐
 │ <api>.onrender.com (Render)   │   │ Media VPS (self-hosted)      │
 │ Express + Socket.IO (N inst.) │   │  • coturn (STUN/TURN)        │
 │  • REST modules               │   │  • SFU (Stage 5b, groups>4)  │
 │  • Socket gateway             │   │  • Sandbox runner (Stage 8)  │
 └───────┬──────────────┬────────┘   └──────────────────────────────┘
         │              │ enqueue
         │      ┌───────▼───────────────────────┐
         │      │ Worker (Render background)    │
         │      │ BullMQ: AI jobs, media proc., │
         │      │ reminders, embeddings, push   │
         │      └───────┬───────────────────────┘
         ▼              ▼
  ┌─────────────┐  ┌──────────────────┐  ┌──────────────────────────┐
  │ Neon        │  │ Upstash Redis    │  │ AWS S3 (RustFS (S3-compatible) locally)   │
  │ PostgreSQL  │  │ adapter pub/sub, │  │ media, avatars, tiles,   │
  │ + pgvector  │  │ presence, queues,│  │ sticker library          │
  └─────────────┘  │ rate limits      │  └──────────────────────────┘
                   └──────────────────┘
  External: Groq (LLM + STT), Razorpay, Google OAuth, SMTP, Web Push services
```

**Architectural style:** a _modular monolith_. One API codebase, deployed as two process types from the same Docker image:

- `api` — HTTP + Socket.IO (horizontally scalable)
- `worker` — BullMQ consumers (scaled independently)

No microservices until a module has a proven, independent scaling or isolation need. The **only** separately deployed services are those that _must_ be (media relay/SFU needs UDP; sandbox needs kernel-level isolation).

## 2. Repository layout

```
zevora/
├── apps/
│   ├── web/                Next.js (App Router) — Vercel
│   ├── api/                Express + Socket.IO + worker entrypoint — Render
│   │   └── src/
│   │       ├── config/        env parsing (Zod), constants
│   │       ├── infra/         prisma, redis, storage, mailer, logger
│   │       ├── middleware/    auth, request-id, rate-limit, errors
│   │       ├── modules/       feature modules (see §3)
│   │       ├── sockets/       gateway, auth, per-module handlers registry
│   │       ├── jobs/          queue definitions + processors
│   │       ├── providers/     AI / storage / mail / push / billing adapters
│   │       ├── app.ts         express app composition
│   │       ├── server.ts      HTTP + Socket.IO bootstrap
│   │       └── worker.ts      BullMQ bootstrap
│   ├── sandbox-runner/     (Stage 8) isolated code execution service
│   └── mobile/             (later) Expo app
├── packages/
│   ├── contracts/          Zod schemas + inferred types: REST DTOs, socket event map, AI output schemas
│   ├── db/                 Prisma schema, migrations, generated client, seed
│   ├── api-client/         typed REST + Socket.IO client used by web (and mobile later)
│   ├── config/             shared tsconfig, eslint, prettier presets
│   └── design-tokens/      (with mobile) colors, spacing, typography
├── infrastructure/
│   ├── docker/             Dockerfiles, compose overrides
│   ├── render/             render.yaml (blueprint)
│   ├── media-vps/          coturn + SFU config (Stage 5)
│   └── scripts/
├── docs/
├── docker-compose.yml
├── turbo.json · pnpm-workspace.yaml · package.json · .env.example · README.md
```

**Deviations from the master prompt (deliberate):**

- `prisma/` lives in `packages/db` so both `api` and `worker` (and seed scripts) import one generated client.
- `shared`, `contracts`, `validation`, `ai-types` are merged into **one** `contracts` package. Splitting four ways creates circular-dependency friction with no benefit at this size. `socket-client` is part of `api-client`.

## 3. Backend modules

Each module: `*.routes.ts` → `*.controller.ts` (thin) → `*.service.ts` (business logic) → `*.repository.ts` (Prisma access, where useful) + `*.schemas.ts` (from `contracts`) + `*.socket.ts` (socket handlers, if any) + `__tests__/`.

| Module            | Responsibility                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `auth`            | register, login, refresh, logout, Google OAuth, email verification, password reset, sessions |
| `users`           | profiles, usernames, avatars, privacy settings, contacts, blocks                             |
| `conversations`   | DMs, groups, channels, membership, roles, invite links                                       |
| `messages`        | send/edit/delete/react/pin/star, receipts, sync, search                                      |
| `presence`        | multi-device online state, typing                                                            |
| `media`           | upload sessions, validation, processing jobs, signed URLs                                    |
| `location`        | static locations, live sharing sessions, updates                                             |
| `calls`           | call lifecycle, signaling relay, TURN credentials, SFU tokens, history                       |
| `workspaces`      | workspaces, members, channels                                                                |
| `calendar`        | events, attendees, proposals, reminders                                                      |
| `ai`              | orchestrator + feature services (see `AI_ARCHITECTURE.md`)                                   |
| `interviews`      | mock/coding/MCQ sessions (premium module, isolated)                                          |
| `billing`         | plans, subscriptions, Razorpay, webhooks, entitlements, usage                                |
| `notifications`   | in-app notifications, Web Push                                                               |
| `stickers`        | Zevora-owned GIF/sticker/meme library                                                        |
| `admin` / `audit` | audit log, abuse reports                                                                     |

**Composition:** explicit dependency composition in a `container.ts` (plain factory functions, no DI framework). Services receive their dependencies (repositories, providers, queues) as constructor arguments, which keeps them unit-testable.

**One operation, one implementation:** every mutation lives in a service method. REST controllers and socket handlers both call the same service method; they never reimplement logic.

## 4. Frontend architecture (apps/web)

- Next.js App Router, TypeScript, Tailwind, shadcn/ui primitives, Aceternity UI **only** on landing/marketing and onboarding surfaces, Framer Motion for micro-interactions, Lucide icons.
- **Feature-based folders:** `features/chat`, `features/calls`, `features/calendar`, `features/ai`, `features/interviews`, `features/billing`, … each with `components/`, `hooks/`, `api.ts`, `store.ts`.
- **Server state:** TanStack Query (REST). Socket events update the Query cache via `queryClient.setQueryData` so there is one source of truth for messages.
- **Client state:** Zustand for ephemeral UI state (active call, composer drafts, typing state, presence map).
- **Forms:** React Hook Form + Zod resolvers using schemas from `@zevora/contracts`.
- **Rendering:** the app shell is a client-heavy SPA behind auth (`/app/...`); marketing pages are server-rendered. Message lists are virtualized (`@tanstack/react-virtual`).
- **Auth on the web:** the access token lives in memory only; the refresh token is an httpOnly cookie on the API domain (see `SECURITY.md`). Next.js middleware is used only for UX redirects; it is never an authorization boundary.
- No backend secrets in the Next.js app. Only `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_SOCKET_URL`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `NEXT_PUBLIC_RAZORPAY_KEY_ID` (a public key by design) and similar.

## 5. Realtime messaging flow

```
Client                    API instance                   Postgres        Redis adapter      Other clients
  │ message:send {clientMsgId, convId, payload}             │                  │                  │
  │──────────────────────────►│ auth (socket.data.userId)   │                  │                  │
  │                           │ validate (Zod), membership  │                  │                  │
  │                           │ tx: seq = ++conv.lastSeq;   │                  │                  │
  │                           │     insert message (unique  │                  │                  │
  │                           │     senderId+clientMsgId)   │─────────────────►│                  │
  │◄─── ack {ok, message} ────│ (only after commit)         │                  │                  │
  │                           │ io.to(conv:<id>).emit(message:new) ───────────►│─────────────────►│
  │                           │ enqueue: push (offline), AI eligibility jobs   │                  │
```

- **Idempotency:** `UNIQUE(senderId, clientMessageId)`. A retry with the same key returns the already-stored message in the ack.
- **Ordering & recovery:** each conversation has a monotonic `seq`. Clients track `lastSeq` per conversation; on reconnect they call `sync` (`GET /conversations/sync?since=…` or `messages?afterSeq=`) to fetch the gap. Socket.IO connection-state recovery is used opportunistically but never relied on.
- **Receipts:** per-member watermarks (`lastDeliveredSeq`, `lastReadSeq`) rather than one row per message per member. See `DATABASE_SCHEMA.md` §4.
- **Rooms:** server-controlled names only: `user:<userId>` (all of a user's devices), `conv:<conversationId>`, `call:<callId>`. Sockets join `user:` on connect and join `conv:` rooms for **all** their memberships at connect time (bounded; paginated join for very large accounts), so new messages reach the conversation list without opening each chat.

## 6. Calls architecture (built in-house)

| Scenario                                  | Topology                    | Media path                        |
| ----------------------------------------- | --------------------------- | --------------------------------- |
| 1:1 voice/video                           | P2P WebRTC                  | Direct, or relayed via our coturn |
| Group ≤ 4                                 | Mesh WebRTC                 | Each peer ↔ each peer             |
| Group > 4, meetings, screen share to many | SFU (self-hosted, Stage 5b) | Clients ↔ SFU                     |

- Signaling (`call:offer`, `call:answer`, `call:ice-candidate`) is relayed by Socket.IO **only between authorized call participants**. Media never touches Socket.IO.
- TURN credentials: time-limited HMAC credentials (coturn `use-auth-secret` REST scheme), issued by `POST /calls/:id/ice-servers`, TTL ~10 minutes.
- A `MediaProvider` interface (`P2PMeshProvider`, `SfuProvider`) lets the call UI stay the same when the topology changes.
- Media health is monitored separately with `RTCPeerConnection.connectionState`, `getStats()` and ICE restarts. A healthy socket does not mean healthy media.
- **SFU (decided):** LiveKit. Start on the LiveKit Cloud free tier (no media server to operate), then move to self-hosted LiveKit OSS (Apache-2.0) when usage or cost justifies it. Self-hosted and Cloud expose the same API, so the switch is configuration (`LIVEKIT_URL`/keys). 1:1 and small-group calls stay on our own WebRTC signaling.

## 7. Media pipeline

1. `POST /media/uploads` → server checks entitlement/size/type allow-list → creates `MediaAsset(status=PENDING)` → returns presigned PUT (single) or multipart upload URLs.
2. Client uploads directly to object storage (progress via XHR).
3. `POST /media/uploads/:id/complete` → enqueue `media.process`.
4. Worker: reads the first bytes and checks the **file signature** (magic bytes) against the declared MIME. Then: images → `sharp` (strip EXIF GPS, thumbnails, compress); video → `ffmpeg/ffprobe` (duration, dimensions, poster frame, limits); audio → duration + waveform peaks; documents → type check, size. Sets `READY` or `REJECTED`.
5. Messages reference only `READY` assets owned by the sender.
6. Downloads: short-lived signed GET URLs issued after a membership check (`GET /media/:id/url`).

## 8. Location ("precise location")

**Capture (web):** `navigator.geolocation.watchPosition` with `{ enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }`, only after an explicit user action and permission.

**Client-side filtering:**

- Discard fixes with `accuracy > 100 m` while waiting for a better fix (show "improving accuracy…"). Show the accuracy circle always.
- Throttle: send when moved ≥ 10 m **or** 15 s elapsed (and at least every 60 s as a heartbeat), never more than 1 update / 3 s.

**Payload:** `lat, lng, accuracyM, altitude?, altitudeAccuracyM?, heading?, speedMps?, capturedAt` (device time) + `serverReceivedAt`.

**Server validation:**

- Range checks; reject `capturedAt` more than 2 min old or in the future.
- Speed plausibility: implied speed between consecutive points > 300 m/s → flag/drop.
- Rate limit per share.
- Membership + active share + not expired.

**Storage:** the latest point lives in Redis (`loc:share:<id>`, TTL = share expiry) for fan-out. The point history is written to `LocationUpdate` (sampled, ≥ 30 s apart) and purged by a retention job (default 24 h after the share ends).

**Rendering:** MapLibre GL + self-hosted PMTiles (protomaps basemap) in object storage. Reverse geocoding (place names) is optional and comes later via self-hosted Nominatim. Until then, a share shows coordinates + the user-entered label.

**Mobile (later):** `expo-location` foreground only in v1. Background live-location needs OS-level permissions and store-policy review, so it is deferred.

## 9. Background jobs (BullMQ on Upstash)

Queues: `media`, `ai`, `embeddings`, `events` (extraction), `reminders`, `push`, `email`, `billing`, `retention`.

- All job IDs are deterministic where duplication matters (e.g. `reminder:<reminderId>:<fireAt>`), which makes them idempotent.
- Processors re-check state from the DB before acting (e.g. the reminder is still active, the event is not deleted).
- Retry with exponential backoff; dead-letter state is kept in failed jobs plus a `AIJob`/`Notification` status for visibility.

## 10. Cross-cutting concerns

- **Config:** `config/env.ts` parses `process.env` with Zod at boot and fails fast.
- **Logging:** `pino` JSON logs with `requestId` / `socketId` / `userId`; no message bodies or tokens in logs.
- **Errors:** typed `AppError(code, httpStatus, details)`; a central Express error middleware; socket handlers return `{ ok: false, error: { code, message } }` in acks.
- **Health:** `GET /health/live` (process up), `GET /health/ready` (DB + Redis reachable).
- **Graceful shutdown:** on SIGTERM, stop accepting connections, `io.close()` (clients reconnect to another instance), drain in-flight requests, close Prisma/Redis, exit within Render's shutdown window.
- **Observability (Stage 9):** OpenTelemetry traces exported to a self-hostable backend; error tracking via a self-hosted solution (e.g. GlitchTip) to honor the "own the core" principle.

## 11. Key technology decisions

| Area          | Decision                                                                           | Why                                                            |
| ------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Monorepo      | pnpm workspaces + Turborepo                                                        | Shared contracts, cached builds                                |
| DB            | Neon Postgres + Prisma                                                             | Managed Postgres, branching for previews, pgvector             |
| Redis         | Upstash (TCP/TLS via ioredis)                                                      | Managed; supports pub/sub needed by the Socket.IO adapter      |
| Realtime      | Socket.IO + `@socket.io/redis-adapter`                                             | Acks, rooms, reconnection, multi-instance fan-out              |
| Auth          | Own JWT access tokens + rotating opaque refresh tokens; Google OAuth (code + PKCE) | Full control, revocable sessions                               |
| Media RTC     | Native WebRTC + self-hosted coturn, self-hosted SFU later                          | No media SaaS                                                  |
| AI            | Groq behind provider interfaces                                                    | Fast inference; swappable                                      |
| Embeddings    | Self-hosted ONNX model + pgvector                                                  | Groq has no embeddings; no extra vendor                        |
| Payments      | Razorpay Subscriptions behind `BillingProvider`                                    | India-first; Stripe adapter possible                           |
| Storage       | AWS S3 (RustFS (S3-compatible) locally)                                            | Render disk is ephemeral                                       |
| Orchestration | Render now; Kubernetes-ready (`infrastructure/k8s`)                                | Stateless pods, probes, graceful shutdown, migrations as a Job |
| IDs           | UUIDv7 (app-generated)                                                             | Time-ordered → index locality, safe to expose                  |
