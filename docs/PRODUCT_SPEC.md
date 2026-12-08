# Zevora — Product Specification

> Status: Stage 0 draft for review · Last updated: 2026-12-08

## 1. Vision

Zevora is an AI-native communication platform that combines personal messaging and calling (WhatsApp-style) with professional collaboration (Teams-style) and an AI layer that summarizes, searches, schedules and coaches. One account serves both the **Personal** and **Professional** experiences.

Product principles:

1. **Messaging first.** Speed, reliability and clarity of chat beat visual effects.
2. **AI is opt-in, visible and never acts on the user's behalf.** AI drafts; humans send. AI proposes events; humans confirm.
3. **Own the core.** Signaling, presence, media pipeline, calling, search, embeddings, maps and the code sandbox are built and operated by Zevora. We avoid SaaS lock-in except for commodity infrastructure (database, Redis, LLM inference, payments, OAuth identity, email delivery, push delivery).
4. **Honest privacy.** We do not claim end-to-end encryption until it is implemented (see `SECURITY.md`).

## 2. Personas

| Persona                    | Needs                                                       |
| -------------------------- | ----------------------------------------------------------- |
| Everyday user              | Chats, groups, voice notes, calls, media, location, status  |
| Professional / team member | Workspaces, meetings, screen share, summaries, calendar     |
| Job seeker / student       | Mock interviews (voice/text), coding practice, MCQ practice |
| Workspace admin            | Member management, retention settings, AI policy            |

## 3. Experiences

### 3.1 Personal communication

- 1:1 and group conversations (text, image, video, document, audio, voice note, location, system messages)
- Replies, forwards, edits (time-limited), delete-for-me / delete-for-everyone
- Reactions, pinned messages, starred messages
- Sent / delivered / read state; typing indicators; multi-device presence with privacy controls
- Group admin: roles (owner/admin/member), invite links, permissions (who can send, who can edit info)
- Contact discovery (username, email; phone later with mobile), blocking, reporting
- Profiles, avatars, "about", last-seen privacy
- Status updates (24h ephemeral stories: image/video/text)
- GIFs, stickers, memes from Zevora's own library (see §6)
- Message search (keyword now; natural-language search via AI for Pro)
- Static location and live location sharing
- 1:1 and group voice/video calls, call history
- Web push notifications

### 3.2 Professional communication

- Workspaces with members and channels (a channel is a `Conversation` of type `CHANNEL` scoped to a workspace)
- Scheduled and ad-hoc video meetings with screen sharing
- Consent-based transcription, AI meeting summaries, decisions and action items
- Calendar (personal + professional calendars), reminders, attendees
- AI event detection from chats → event proposals → user confirmation
- AI Professional Assistant (premium): mock interviews, coding interviews, MCQ practice, meeting assistant

### 3.3 AI features (summary — details in `AI_ARCHITECTURE.md`)

| Feature                                                    | Tier                 |
| ---------------------------------------------------------- | -------------------- |
| Message assistant (rewrite, shorten, translate, tone)      | Free (limited) / Pro |
| Chat summaries (unread, since last visit, range)           | Free (limited) / Pro |
| Natural-language conversation search with source citations | Pro                  |
| Meme/GIF recommendations                                   | Free (limited) / Pro |
| Event extraction & calendar proposals                      | Pro                  |
| Meeting transcription, summaries, action items             | Professional AI      |
| Mock / coding / MCQ interview practice                     | Professional AI      |

## 4. Screens

Desktop navigation: Chats · Calls · Contacts · Calendar · AI Assistant · Workspace · Settings
Mobile navigation: Chats · Calls · Calendar · AI · Profile

1. Auth (sign in, sign up, Google, verify email, reset password)
2. Onboarding (username, avatar, timezone, AI preferences)
3. Profile (own/others)
4. Conversation list (with Personal / Professional filter)
5. Direct conversation
6. Group conversation + group info
7. Media gallery (per conversation)
8. Contacts
9. Voice call
10. Video call (grid, speaker view, screen share)
11. Call history
12. Calendar (month/week/day)
13. Event details + proposals inbox
14. AI assistant
15. Chat summary panel
16. Meeting summary
17. Mock interview workspace
18. Coding interview workspace
19. Subscription & billing
20. Settings & privacy (sessions/devices, AI access, data export, account deletion)

## 5. Explicit non-goals (v1)

- End-to-end encryption (designed for later; see `SECURITY.md` §7)
- Native mobile apps (Expo app planned after web reaches beta; contracts are shared)
- Phone-number SMS sign-up (needs an SMS provider; revisit with mobile)
- Federation / interop with other messengers
- Covert assistance during real interviews or assessments (permanently out of scope)

## 6. Requirement interpretations and decisions

Resolved with the product owner on 2026-12-08 unless marked otherwise.

| Decision            | Outcome                                                                                                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosting             | Web on Vercel, API on Render (Docker). Free tiers to start, with keep-alive against cold starts                                                                                                       |
| Domain              | None yet; the web app proxies `/api/*` to Render (see `DEPLOYMENT.md` §5)                                                                                                                             |
| Object storage (D6) | **AWS S3** (RustFS (S3-compatible) locally)                                                                                                                                                           |
| Email (D7)          | SMTP via Nodemailer: Gmail SMTP (app password) or a third-party provider                                                                                                                              |
| Group calls (D1)    | Our own WebRTC signaling for 1:1 and mesh ≤ 4 (learning goal: WebSockets/WebRTC protocols). **LiveKit** for larger groups: LiveKit Cloud free tier to start, self-hosted LiveKit OSS later (same API) |
| ORM                 | Prisma                                                                                                                                                                                                |
| Kubernetes          | Not used in production yet; the backend is k8s-ready and manifests live in `infrastructure/k8s`                                                                                                       |

Original analysis:

| #   | Topic                                   | Issue                                                                    | Proposed interpretation                                                                                                                                                                                                          |
| --- | --------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | "No third-party dependency" vs. LiveKit | LiveKit Cloud is a SaaS                                                  | Own WebRTC signaling over Socket.IO for 1:1 (P2P) and groups ≤ 4 (mesh). **Decided:** LiveKit for larger groups, Cloud free tier first, self-hosted OSS when needed.                                                             |
| D2  | TURN/STUN                               | Calls behind NATs need a TURN relay. Render does not accept inbound UDP. | Self-host **coturn** on a small VPS with short-lived HMAC credentials issued by our API.                                                                                                                                         |
| D3  | GIFs / memes                            | External GIF APIs are third-party                                        | Zevora-owned sticker/GIF library in object storage, tagged and searched with our own full-text + embedding search. Optional external provider adapter later.                                                                     |
| D4  | Maps                                    | Map tiles normally come from a provider                                  | MapLibre GL (open source) rendering **self-hosted PMTiles** (OpenStreetMap-derived) from our object storage. No Google Maps/Mapbox.                                                                                              |
| D5  | Embeddings                              | Groq does not offer an embeddings API                                    | Self-hosted embedding model (ONNX via `@huggingface/transformers`) running in our worker; vectors in Neon with `pgvector`.                                                                                                       |
| D6  | Object storage                          | Must be S3-compatible; Render disk is not persistent                     | **Decided: AWS S3.** Local dev uses RustFS (S3-compatible).                                                                                                                                                                      |
| D7  | Email (verification/reset)              | Sending email reliably requires a deliverability provider                | SMTP via Nodemailer behind a `MailProvider` interface; any SMTP provider (or own server) can be plugged in.                                                                                                                      |
| D8  | Push notifications                      | Browser push delivery is operated by browser vendors                     | Standard Web Push (VAPID) implemented ourselves; unavoidable for background notifications.                                                                                                                                       |
| D9  | Code execution                          | Needs strong isolation; Render cannot run Docker-in-Docker               | Self-built sandbox runner service on a VPS (containers with gVisor, no network, CPU/mem/time limits). Stage 8.                                                                                                                   |
| D10 | Realtime transport                      | "WebSockets"                                                             | Socket.IO (WebSocket transport preferred; long-polling fallback) for acks, rooms, reconnection and Redis adapter.                                                                                                                |
| D11 | "Precise location"                      | Browser precision varies (desktop ≈ Wi-Fi/IP)                            | High-accuracy Geolocation API with accuracy metadata, accuracy filtering, throttling and server-side plausibility checks. Accuracy radius is always shown; we never imply GPS precision we don't have. See `ARCHITECTURE.md` §8. |
