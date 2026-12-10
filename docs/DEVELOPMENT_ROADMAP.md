# Zevora — Development Roadmap

> Status: Stage 0 draft for review. Each stage ends with: tests green, typecheck, lint, docs updated, report of what's done and what's open. A feature is **done** only when its tests pass, not when its page renders.

## Stage 0 — Planning ✅

Architecture, schema, socket contract, API contract, AI design, security, deployment, billing, roadmap. Reviewed 2026-12-08.

## Stage 1 — Foundation ✅ (2026-12-08)

- pnpm workspace + Turborepo; `packages/config` (tsconfig/eslint/prettier presets)
- `apps/web` (Next.js App Router, Tailwind, shadcn/ui init, Aceternity added on landing only)
- `apps/api` (Express, TypeScript, pino, helmet, CORS, request IDs, error middleware, Zod env config, health checks, graceful shutdown, `server.ts` + `worker.ts`)
- `packages/db` (Prisma, Neon-compatible config, first migration: extensions + User/Session tables)
- `packages/contracts` (Zod setup, error codes, socket event map skeleton)
- docker-compose (Postgres+pgvector, Redis, RustFS (S3-compatible), Mailpit), API Dockerfile, `.env.example`, README
- Vitest + Supertest setup; GitHub Actions CI
- Added: keep-alive (self-ping + GitHub cron), deploy workflow (migrate → Render hook), Render blueprint, Kubernetes manifests (Kustomize), Vercel `/api` proxy
- **Exit:** `pnpm dev` runs web+api; `docker compose up` works; CI is green; the Docker image builds and passes its health check.
- Deferred to the stage that needs them: TanStack Query/Zustand/RHF (Stage 2–3), Aceternity components (landing page), Socket.IO server (Stage 3).

## Stage 2 — Authentication & profiles ✅ (2026-12-08)

Register/login/logout, argon2id, JWT + rotating refresh with reuse detection, email verification and reset (Mailpit locally), Google OAuth (PKCE), sessions/devices list + revoke, profile, username, avatar (via a minimal upload path), auth UI + onboarding.
**Tests:** token tamper/expiry, refresh reuse, revoked sessions, OAuth state/nonce, rate limits.

- Done as planned, plus: Ed25519 (EdDSA) access tokens, refresh families with a 20 s rotation grace window, Redis-cached revocation, CSRF header + Origin allow-list on cookie endpoints, Redis sliding-window rate limits, anti-enumeration on register/forgot/resend, audit log.
- Avatars upload through the API (sharp re-encode, metadata stripped) to private S3-compatible storage (Neon storage in prod) and are served via signed URLs.
- Next.js `src/proxy.ts` forwards REST with a shared secret so the API can trust the client IP.
- **Tests:** 62 API + 16 contracts unit/integration tests (real Postgres + Redis) and 5 Playwright end-to-end flows (sign-up → verify → onboarding → reload → sign-out; bad password; profile + avatar; remote session revoke; password reset) against local Postgres, Redis, Mailpit and RustFS. All run in CI.

## Stage 3 — Realtime messaging (largest stage; split into 3a–3c)

**Status: 3a–3e-1 committed and pushed (3e-1 = 1:1 calls). 3e-2 (group voice/video calls and screen share via LiveKit) implemented, awaiting review. Next: status + channels (Stage 4).**

3d delivered: 36 built-in avatars drawn in code (stored as `preset:pNN`), motto and bio, app accent colours (9), text size, message spacing, reduce motion, default chat background, per-chat private wallpaper (design, colour or own picture) and accent, contact/group info dialog, Enter-to-send, link-preview toggle, message sounds and desktop notifications (silent for the chat you are reading and for muted chats), and a working read-receipts setting (hides your reads from others and theirs from you). Settings live in `user_profiles.preferences` (validated by `preferencesSchema`); per-chat looks in `conversation_members.appearance`. Tests: 252 API tests, 12 Playwright flows.

3c delivered: uploads through the API with magic-byte type detection (executables blocked), images re-encoded to WebP with EXIF stripped, signed 12 h URLs refreshed on demand, albums, lightbox, document cards, audio and voice-note recorder, static location card (no map tiles, so coordinates never reach a tile server), SSRF-safe server-side Open Graph link previews with the image re-hosted, forwarding shares files by reference. Tests: 228 API tests, 10 Playwright flows. Also in 3c: camera capture (photo and video), place search for locations, shared contacts, polls, events with RSVP, and saving photos/videos/documents to the device. Tests: 240 API tests, 11 Playwright flows. Known follow-ups: cleanup job for uploads never attached to a message; voice recording and link cards are covered by API tests and manual checks, not Playwright; document download links are not auto-refreshed after expiry.

3a delivered: Socket.IO gateway with handshake auth and token refresh; presence (multi-device, privacy-aware); DM and group conversations; send with per-conversation `seq` and idempotency; history pagination; gap sync; chat UI (list, thread, composer); UI redesign (violet → red → orange glass theme, light/dark) and a GSAP landing page. Typing and basic read/unread were pulled forward from 3b. Tests: 135 API tests (`TEST_INTEGRATION=1`), 7 Playwright flows including a two-browser chat.

Decisions worth knowing:

- A DM is invisible to the other person until its first message; that message makes it appear for them live.
- People are found by **exact username only** (no directory browsing).
- Membership failures return 404, never 403, so conversation ids cannot be probed.
- `SOCKET_REDIS_ADAPTER` (default `false`) turns on the Redis adapter for multi-instance. It is off by default because presence heartbeats cost Upstash free-tier commands.
- Set `NEXT_PUBLIC_SOCKET_URL` on Vercel to the Render API origin; the socket connects directly (it does not go through the Next.js proxy).

- **3a:** Socket gateway, handshake auth, Redis adapter, rate limiter, presence (multi-device), conversations (DM/group), message send with seq + idempotency, history pagination, chat UI (list, thread, composer, virtualized list).
- **3b:** Receipts (watermarks), unread counts, typing, reconnection + gap sync, edit/delete/reply/forward/react, pins/stars.
- **3c:** Group admin, invite links, blocks, keyword search (FTS), Web Push for offline users, notifications.
- **Tests:** DM/group delivery, offline → push, duplicate prevention, reconnect gap recovery, read receipts, unauthorized room join, invalid payloads, two-instance Redis-adapter test, multi-device presence.

## Fun & expression phases (requested 2026-12-10; these come next, in this order)

**A — Zevora AI in chats: implemented, awaiting review.** `@zevora` / `@zevoraAI` replies in the chat (roast or chill), reply suggestions and "finish my message" in the composer, private "Catch me up" / "Summarise chat", per-chat off switch. Groq free tier. Not yet: usage metering, as-you-type ghost text, semantic search.

**B — Stickers, GIFs, memes and custom bots: implemented, awaiting review.** Personal sticker library (from any image, `.webp` files, or `.zip` / `.wastickers` packs; save stickers and photos people send), meme captions on Imgflip templates, GIF search via GIPHY when `GIPHY_API_KEY` is set. Bots: describe the job, AI drafts it, add it to a chat, call it by `@handle` or reply to it. Not yet: shared sticker packs, free text placement on memes (phase C), bots that act on a schedule, private chats with a bot, sharing bots between users.

**C — Image editor.** Draw, text, stickers, crop, rotate and filters, used both before sending a camera shot or upload and on any received photo (sent as a new copy).

**D — Stories and status: implemented, awaiting review (2026-12-10).** Photo, video (up to 60 s) and text posts that expire after 24 h, filters, GIFs and memes, replies by direct message, viewers list, and music from four built-in synthesised loops or the person's own audio (commercial songs need licences). Audience: people with a direct chat with you who have written in it. Views are not recorded for people with read receipts off. Not yet: choosing the audience per story, stickers drawn on a story (phase C), scheduled deletion of expired files (they are removed when the author next posts).

### UI pass: landing page and small screens, awaiting review (2026-12-10)

Landing page with screenshots of the app and components adapted from Aceternity UI; full-width message box and compact chat header on phones; Stories tab; Sign out moved from the phone tab bar to Profile.

### Group management, per-chat bots and "Reply for me" ✅ (2026-12-10)

- Groups: name and description, add and remove, admins, leave, admin-only messaging, permission switches.
- Bots designed and tuned per chat; a general assistant that replies for someone who is busy.
- Later, after the SaaS stage: a movie-ticket booking bot (needs paid bookings and a ticketing provider).

### Call notes ✅ (2026-12-10) — the last free feature

A note taker (Zevora AI or one of the chat's bots) on one-to-one and group calls: opt-in per person, summary so far, and notes posted to the chat when the call ends.

**Everything from here on is built under the SaaS layer** (Stage 8): the image editor (phase C), the movie-ticket booking bot and the remaining stages.

### Contact controls, settings and landing page, awaiting review (2026-12-10)

- Private nickname, block and report for the other person in a direct chat; blocked list under Settings → Chats. A block stops messages and calls both ways, hides presence and stories, and stops group adds. Reports are stored with the reported person's last 20 messages in that chat; there is no review screen or alert yet (SaaS stage).
- Settings tabs wrap on phones; the page no longer scrolls sideways.
- Landing page: signed-in visitors get "Open Zevora"; scroll-driven sections for AI, bots, getting started, all features, safety and questions. Pricing and plans arrive with the SaaS stage.

### Push notifications (2026-12-10)

Web Push (VAPID) for new messages when Zevora is closed, switched on by Settings → Notifications. Respects mute, the preview setting and nicknames; signed-out devices get nothing. Not yet: incoming-call alerts, and iPhone (needs an installable app manifest and icons).

## Stage 4 — Media & location

Presigned/multipart uploads, magic-byte validation, sharp/ffmpeg processing, galleries, documents, voice notes (record + waveform), static location, live location (precision pipeline), MapLibre + self-hosted PMTiles, status updates, the sticker/GIF library (own) + upload.
**Tests:** spoofed MIME, size limits, access control on signed URLs, expired URLs, video metadata, location authorization/expiry/revocation.

## Stage 5 — Calls

- **5a:** 1:1 voice/video P2P with our signaling, coturn on the media VPS, TURN credential endpoint, device selection, mute/camera, call history, multi-device ringing, ICE restart/reconnection, screen share (1:1).
- **5b:** Group calls: mesh ≤ 4, then the self-hosted SFU for larger groups/meetings, screen share in groups.
- **Tests:** room authorization, credential expiry, join/leave, permission denial, reconnection.

## Stage 6 — AI core

Provider interfaces + Groq, model registry, orchestrator, validation/repair, usage metering, message assistant, reply suggestions, chat summaries (streaming), self-hosted embeddings + hybrid NL search with citations, GIF suggestions, AI settings & conversation consent.
**Tests:** provider timeouts, invalid output, hallucinated citations dropped, unauthorized context retrieval, limit enforcement.

## Stage 7 — Calendar & meeting intelligence

Calendar CRUD + UI, reminders (BullMQ + reconciliation sweep), event extraction pipeline + proposals UI, workspaces/channels, consent-based transcription, meeting summaries & action items.
**Tests:** ambiguous dates → clarification, timezone handling, DST, dedupe, idempotent reminders, consent enforcement.

## Stage 8 — SaaS & interviews

Plans/entitlements from DB, Razorpay subscriptions + webhooks, billing UI, mock interviews (text → voice), sandbox-runner service (gVisor), coding interviews with Monaco, MCQ practice, analytics/history.
**Tests:** webhook signature/duplicates/ordering, expiry/grace, upgrade/downgrade, premium access denial, sandbox limits (timeout, memory, no network, fork bombs).

## Stage 9 — Production readiness

Security review, load tests (k6: sockets 5k concurrent per instance target, message fan-out), observability (OpenTelemetry + self-hosted error tracking), backup/restore drill, runbooks, Playwright E2E for critical journeys, closed beta.

## Later

Expo mobile app (shared contracts/api-client), opt-in E2EE private chats, self-hosted reverse geocoding, Stripe, Google Calendar sync, admin console.

## Recommended implementation order (critical path)

1 → 2 → 3a → 3b → 4 (uploads only) → 6 (assist + summaries) → 3c → 4 (rest) → 5a → 7 → 8 → 5b → 9.
Rationale: messaging reliability is the product's foundation. Early AI (assist/summaries) proves the differentiator cheaply on top of it. Calls and the SFU carry the most infrastructure risk, so 1:1 calls come before premium features and group SFU last.

## Risk register

| #   | Risk                                                                                           | Impact                             | Mitigation                                                                                                              |
| --- | ---------------------------------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| R1  | Building calls/SFU in-house is very large                                                      | Schedule                           | P2P first; self-host an OSS SFU rather than writing one; keep a `MediaProvider` interface                               |
| R2  | Render has no inbound UDP                                                                      | Calls fail behind NAT              | coturn on a separate VPS (extra ops cost/ownership)                                                                     |
| R3  | Cross-site cookies (Vercel ↔ Render)                                                           | Login breaks in Safari             | **Mitigated:** REST proxied through Next.js rewrites (cookie is first-party)                                            |
| R15 | Free-tier limits (Render sleep, 512 MB, no workers; Neon compute hours; Upstash command quota) | Cold starts, OOM, quota            | Keep-alive, in-process worker, `/health/live` probe, BullMQ `drainDelay`; move to paid plans before beta                |
| R4  | BullMQ on Upstash: per-command pricing + idle polling                                          | Cost surprise                      | Use an Upstash fixed-price plan for prod; tune `drainDelay`/`stalledInterval`; noeviction policy; monitor command count |
| R5  | Upstash connection limits with Socket.IO adapter (2 conns/instance) + BullMQ (several/process) | Connection exhaustion at scale     | Share connections where safe; plan connection budget per instance                                                       |
| R6  | Neon scale-to-zero / pooler limits                                                             | Latency, prepared-statement issues | Disable autosuspend in prod; use pooled URL with Prisma pgbouncer-compatible settings                                   |
| R7  | Groq model deprecations / rate limits                                                          | AI outages                         | Model registry, boot-time availability check, circuit breaker, graceful UI degradation                                  |
| R8  | LLM date/time hallucination                                                                    | Wrong events                       | Resolve dates in code; never auto-confirm; golden tests                                                                 |
| R9  | AI vs privacy expectations                                                                     | Trust                              | Explicit consent per conversation, no E2EE claims, artifacts deletable                                                  |
| R10 | Sandbox escape                                                                                 | Severe                             | gVisor, separate host, no secrets, no network                                                                           |
| R11 | Self-hosting maps/GIFs/embeddings increases ops work                                           | Effort                             | All behind interfaces; start with small curated datasets                                                                |
| R12 | Scope size (this is several products)                                                          | Delivery                           | Strict staging; each stage shippable on its own                                                                         |
| R13 | Email deliverability                                                                           | Users can't verify                 | Pluggable SMTP; allow Google sign-in                                                                                    |
| R14 | Seq row-lock hotspot in very busy groups                                                       | Write latency                      | Acceptable for v1; move to per-conversation sequences or Redis-assigned seqs if measured                                |
