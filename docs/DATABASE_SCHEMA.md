# Zevora — Database Schema

> Status: Stage 0 draft for review. PostgreSQL (Neon) + Prisma. The final Prisma schema is written in Stage 1–2 from this design.

## 1. Conventions

- **Primary keys:** `id uuid` (UUIDv7, generated in the app).
- **Timestamps:** `createdAt`, `updatedAt` as `timestamptz`; soft delete via `deletedAt` where noted.
- **Naming:** Prisma models are PascalCase; tables are mapped to snake_case (`@@map`).
- **Enums:** Postgres enums for stable sets (message type, roles). Plan/feature keys are strings (configurable data, not code).
- **JSONB:** only for type-specific payloads that are validated by a Zod discriminated union at the boundary (`metadata`). It is never used for data we filter or join on.
- **Raw SQL migrations** for features Prisma can't express: generated `tsvector` columns, GIN indexes, `pgvector` indexes, partial indexes.
- **Neon connections:** `DATABASE_URL` = pooled (`-pooler` host) for runtime; `DIRECT_DATABASE_URL` = direct for `prisma migrate`.

## 2. Entity relationship overview

```
User 1─1 UserProfile          User 1─* AuthSession ─1 Device
User 1─* OAuthAccount         User 1─* PushDevice
User *─* User (Contact, BlockedUser)

Workspace 1─* WorkspaceMember *─1 User
Workspace 1─* Conversation (type=CHANNEL)

Conversation 1─* ConversationMember *─1 User
Conversation 1─* Message *─1 User(sender)
Message 1─* MessageAttachment *─1 MediaAsset
Message 1─* MessageReaction ;  Message 1─* MessageStar(per user) ; Conversation 1─* PinnedMessage
Message ─ replyTo → Message ; forwardedFrom → Message
Message 1─0..1 LocationShare 1─* LocationUpdate

Call 1─* CallParticipant ; Call *─1 Conversation ; Call 1─0..1 Transcript 1─* TranscriptSegment

CalendarEvent 1─* EventAttendee ; CalendarEvent 1─* Reminder
EventProposal *─1 Message(source) → (confirm) → CalendarEvent

AISettings 1─1 User ; AIJob, AIArtifact, AIUsage → User (+ optional Conversation/Call)
MessageEmbedding 1─1 Message

SubscriptionPlan 1─* PlanEntitlement ; Subscription *─1 SubscriptionPlan, *─1 User
Payment *─1 Subscription ; BillingWebhookEvent (standalone, idempotency) ; UsageRecord → User

InterviewSession 1─* InterviewQuestion 1─* InterviewResponse 1─0..1 InterviewEvaluation
InterviewSession 1─* CodingSubmission ; McqAttempt → InterviewSession

Notification → User ; AuditLog → User(actor) ; StickerPack 1─* Sticker
```

## 3. Identity & access

**User** — `id, email (citext, unique), emailVerifiedAt?, passwordHash? (argon2id; null for OAuth-only), username (citext, unique), status (ACTIVE|SUSPENDED|DELETED), timezone (IANA), locale, createdAt, updatedAt, deletedAt?`

**UserProfile** — `userId (PK/FK), displayName, avatarAssetId?, about?, lastSeenVisibility (EVERYONE|CONTACTS|NOBODY), readReceiptsEnabled bool, profilePhotoVisibility`

**OAuthAccount** — `id, userId, provider ('google'), providerAccountId, email, createdAt` · `UNIQUE(provider, providerAccountId)`

**Device** — `id, userId, platform (WEB|IOS|ANDROID|DESKTOP), userAgent, label, createdAt, lastSeenAt`

**AuthSession** — `id, userId, deviceId, refreshTokenHash (sha256), familyId, parentSessionId?, ipAddress, expiresAt, revokedAt?, revokedReason?, lastUsedAt, createdAt` · index `(userId, revokedAt)`, `UNIQUE(refreshTokenHash)`.
Refresh-token rotation: each refresh creates a new row in the same `familyId`. Reusing a rotated token revokes the whole family.

**VerificationToken** — `id, userId, purpose (EMAIL_VERIFY|PASSWORD_RESET|EMAIL_CHANGE), tokenHash, expiresAt, consumedAt?`

**Contact** — `ownerId, contactUserId, nickname?, createdAt` · PK `(ownerId, contactUserId)`
**BlockedUser** — `blockerId, blockedId, createdAt` · PK `(blockerId, blockedId)`, index `(blockedId)`

**PushDevice** — `id, userId, deviceId, type (WEBPUSH|FCM|APNS), endpoint/token, p256dh?, auth?, createdAt, lastSuccessAt?, failedCount` · `UNIQUE(endpoint)`

## 4. Workspaces, conversations, messages

**Workspace** — `id, name, slug (unique), ownerId, avatarAssetId?, settings jsonb (retention, AI policy), createdAt, deletedAt?`
**WorkspaceMember** — `workspaceId, userId, role (OWNER|ADMIN|MEMBER|GUEST), joinedAt` · PK `(workspaceId, userId)`

**Conversation**

```
id, type (DIRECT|GROUP|CHANNEL), context (PERSONAL|PROFESSIONAL),
workspaceId?, title?, avatarAssetId?, description?,
directKey? (UNIQUE; "<minUserId>:<maxUserId>" for DIRECT → prevents duplicate DMs),
lastSeq bigint default 0, lastMessageAt?,
settings jsonb (onlyAdminsCanSend, onlyAdminsEditInfo, disappearingTtl?),
aiEnabled bool default false,      -- conversation-level AI consent, see SECURITY.md
createdById, createdAt, updatedAt, deletedAt?
```

Index: `(workspaceId)`, `(lastMessageAt DESC)`.

**ConversationMember**

```
conversationId, userId, role (OWNER|ADMIN|MEMBER),
joinedAt, leftAt?, joinedAtSeq bigint,        -- history visibility starts here
lastDeliveredSeq bigint, lastReadSeq bigint,  -- receipt watermarks
unreadCount int,                              -- maintained counter
mutedUntil?, archivedAt?, pinnedAt?, clearedAtSeq bigint default 0
PK (conversationId, userId); index (userId, leftAt), (userId, pinnedAt)
```

**Message**

```
id, conversationId, seq bigint, senderId (null for SYSTEM),
type (TEXT|IMAGE|VIDEO|AUDIO|DOCUMENT|VOICE_NOTE|LOCATION|STICKER|SYSTEM),
body text?,                       -- user text / caption; source for FTS
metadata jsonb,                   -- type-specific, Zod-validated (see below)
clientMessageId uuid,             -- idempotency key from the client
replyToMessageId?, forwardedFromMessageId?, forwardCount int default 0,
editedAt?, deletedAt?, deletedForEveryone bool,
createdAt, updatedAt
UNIQUE (conversationId, seq)
UNIQUE (senderId, clientMessageId)
INDEX  (conversationId, createdAt DESC)
search_tsv tsvector GENERATED (to_tsvector('simple', coalesce(body,''))) + GIN index  -- raw SQL
```

`seq` is assigned inside the insert transaction via `UPDATE conversation SET lastSeq = lastSeq + 1 ... RETURNING lastSeq`. The row lock serializes writes per conversation, which is acceptable up to hundreds of msgs/sec per conversation.

`metadata` union (in `@zevora/contracts`):

- `TEXT`: `{ mentions?: userId[], linkPreview?: {...} }`
- `IMAGE|VIDEO|DOCUMENT|AUDIO|VOICE_NOTE`: `{}` (assets in `MessageAttachment`; voice note adds `{ waveform: number[] }`)
- `LOCATION`: `{ mode: 'STATIC'|'LIVE', lat?, lng?, accuracyM?, label?, placeName?, liveShareId? }`
- `STICKER`: `{ stickerId }`
- `SYSTEM`: `{ event: 'MEMBER_ADDED'|'MEMBER_LEFT'|'TITLE_CHANGED'|'CALL_ENDED'|..., actorId, targetIds? }`

When deleted for everyone: `body = null`, `metadata = {}`, attachments are detached and the assets are scheduled for deletion. The tombstone row stays so sequence numbers and reply references remain valid.

**MessageEditHistory** — `id, messageId, previousBody, editedAt` (for audit/abuse; retention-limited)
**MessageAttachment** — `id, messageId, mediaAssetId, position int` · `UNIQUE(messageId, position)`
**MessageReaction** — `messageId, userId, emoji, createdAt` · PK `(messageId, userId, emoji)` (or one reaction per user: PK `(messageId,userId)`. **Decision: one reaction per user, WhatsApp-style**)
**MessageStar** — `userId, messageId, createdAt` · PK `(userId, messageId)`
**PinnedMessage** — `conversationId, messageId, pinnedById, pinnedAt, expiresAt?` · PK `(conversationId, messageId)`
**MessageReceipt** (optional, groups only, ≤ 256 members) — `messageId, userId, deliveredAt?, readAt?`. Only written when a group's "message info" needs exact per-user times. Default UX derives state from watermarks.
**MessageDeletion** — `userId, messageId` (delete-for-me)

## 5. Media & location

**MediaAsset**

```
id, ownerId, kind (IMAGE|VIDEO|AUDIO|DOCUMENT|AVATAR|STICKER|STATUS),
status (PENDING|PROCESSING|READY|REJECTED|DELETED),
storageKey, bucket, declaredMime, detectedMime?, sizeBytes, sha256?,
width?, height?, durationMs?, thumbnailKey?, posterKey?, waveform jsonb?,
rejectionReason?, createdAt, processedAt?, deletedAt?
INDEX (ownerId, createdAt), (status) partial WHERE status IN ('PENDING','PROCESSING')
```

**LocationShare**

```
id, conversationId, userId, messageId (the LOCATION message),
mode (LIVE), startedAt, expiresAt, endedAt?, endReason (MANUAL|EXPIRED|REVOKED|LEFT_CONVERSATION)?,
lastLat?, lastLng?, lastAccuracyM?, lastUpdateAt?
INDEX (conversationId, endedAt), (userId, endedAt)
```

**LocationUpdate** — `id bigserial, shareId, lat, lng, accuracyM, altitude?, heading?, speedMps?, capturedAt, receivedAt` · index `(shareId, capturedAt)`. Purged by the retention job.

**StatusUpdate** — `id, userId, kind (TEXT|IMAGE|VIDEO), body?, mediaAssetId?, audience (CONTACTS|SELECTED|EXCEPT), expiresAt, createdAt` + **StatusView** `(statusId, viewerId, viewedAt)`

**StickerPack / Sticker** — Zevora-owned library: `Sticker { id, packId, mediaAssetId, kind (STICKER|GIF|MEME), tags text[], title, nsfw bool, edgy bool, search_tsv, embedding vector }`

## 6. Calls & transcripts

**Call** — `id, conversationId, initiatorId, kind (VOICE|VIDEO), topology (P2P|MESH|SFU), status (RINGING|ACTIVE|ENDED|MISSED|DECLINED|FAILED), startedAt?, endedAt?, endReason?, createdAt` · index `(conversationId, createdAt DESC)`
**CallParticipant** — `callId, userId, deviceId?, state (INVITED|RINGING|JOINED|LEFT|DECLINED|MISSED), joinedAt?, leftAt?` · PK `(callId, userId)`; index `(userId, callId)` for call history.

**Transcript** — `id, callId, startedById, status (ACTIVE|STOPPED|PROCESSED), language?, consentRecord jsonb (who consented when), createdAt, retentionUntil`
**TranscriptSegment** — `id, transcriptId, speakerUserId?, startMs, endMs, text` · index `(transcriptId, startMs)`

## 7. AI

**AISettings** — `userId PK, aiEnabled, allowConversationSummaries, allowEventExtraction, allowSemanticIndexing, humorLevel (OFF|MILD|SPICY|UNHINGED), blockedHumorTopics text[], preferredLanguage`
**AIJob** — `id, userId, kind (SUMMARY|SEARCH|REWRITE|EVENT_EXTRACT|MEETING_SUMMARY|INTERVIEW_*|GIF_SUGGEST|EMBED), status, inputRef jsonb (ids only, never copies of content), error?, createdAt, startedAt?, finishedAt?`
**AIArtifact** — `id, userId, kind (CHAT_SUMMARY|MEETING_SUMMARY|ACTION_ITEMS|SEARCH_ANSWER|INTERVIEW_REPORT), conversationId?, callId?, content jsonb (validated output), sourceMessageIds uuid[], model, createdAt, expiresAt?` · index `(userId, kind, createdAt)`
**AIUsage** — `id, userId, jobId?, feature, provider, model, inputTokens, outputTokens, audioSeconds?, costMicros bigint, latencyMs, createdAt` · index `(userId, createdAt)`
**MessageEmbedding** — `messageId PK, conversationId, embedding vector(384), model, createdAt` · HNSW index (raw SQL). Only for conversations with `aiEnabled` **and** member opt-in.

## 8. Calendar

**Calendar** — `id, ownerId, kind (PERSONAL|PROFESSIONAL), workspaceId?, name, color`
**CalendarEvent** — `id, calendarId, createdById, title, description?, location?, startsAt timestamptz, endsAt timestamptz, timezone (IANA), allDay, recurrenceRule? (RRULE), sourceProposalId?, callId?, createdAt, updatedAt, deletedAt?` · index `(calendarId, startsAt)`
**EventAttendee** — `eventId, userId, response (PENDING|ACCEPTED|DECLINED|TENTATIVE)` · PK `(eventId, userId)`
**EventProposal**

```
id, conversationId, sourceMessageId, proposedForUserId,
title, startsAt?, endsAt?, timezone?, participantIds uuid[],
confidence numeric(3,2), missingFields text[], status (PENDING|CONFIRMED|DISMISSED|EXPIRED|NEEDS_CLARIFICATION),
dedupeKey text, createdEventId?, createdAt
UNIQUE (proposedForUserId, dedupeKey)   -- dedupeKey = hash(conversationId, normalized title, startsAt)
```

**Reminder** — `id, eventId, userId, fireAt, channel (PUSH|IN_APP|EMAIL), status (SCHEDULED|SENT|CANCELLED), jobId` · `UNIQUE(eventId, userId, fireAt, channel)`

## 9. Billing & usage

**SubscriptionPlan** — `id, key ('free'|'pro'|'pro_ai'), name, interval (MONTH|YEAR), priceMinor int, currency, providerPlanId?, active bool, sortOrder`
**PlanEntitlement** — `planId, featureKey, limitValue bigint? (null = unlimited), period (DAY|MONTH|NONE)` · PK `(planId, featureKey)`
**Subscription** — `id, userId, planId, provider ('razorpay'), providerSubscriptionId (unique), status (CREATED|AUTHENTICATED|ACTIVE|PENDING|HALTED|CANCELLED|COMPLETED|EXPIRED), currentPeriodStart, currentPeriodEnd, cancelAtPeriodEnd bool, graceUntil?, createdAt, updatedAt` · index `(userId, status)`
**Payment** — `id, subscriptionId?, userId, providerPaymentId (unique), amountMinor, currency, status, method?, capturedAt?, raw jsonb (redacted)`
**BillingWebhookEvent** — `id, provider, providerEventId (UNIQUE), eventType, payload jsonb, receivedAt, processedAt?, error?`
**UsageRecord** — `id, userId, featureKey, quantity bigint, unit (REQUEST|TOKEN|SECOND|MS), periodKey ('2026-12'), sourceType, sourceId, createdAt` · `UNIQUE(sourceType, sourceId, featureKey)` (idempotent metering); index `(userId, featureKey, periodKey)`. Hot counters are mirrored in Redis for fast checks.

## 10. Interviews (premium module)

**InterviewSession** — `id, userId, mode (MOCK_TEXT|MOCK_VOICE|CODING|MCQ), config jsonb (role, level, language, topic, difficulty, durationMin, style), status (ACTIVE|COMPLETED|ABANDONED), startedAt, endedAt?, overallScore?`
**InterviewQuestion** — `id, sessionId, order, kind (BEHAVIORAL|TECHNICAL|CODING|MCQ|FOLLOW_UP), prompt, parentQuestionId?, payload jsonb (MCQ options+answer key / coding tests)`
**InterviewResponse** — `id, questionId, answerText?, audioAssetId?, transcript?, submittedAt`
**InterviewEvaluation** — `id, responseId, score, rubric jsonb, feedback, model, createdAt`
**CodingSubmission** — `id, sessionId, questionId, language, code, status (QUEUED|RUNNING|PASSED|FAILED|ERROR|TIMEOUT), results jsonb, runtimeMs?, memoryKb?, createdAt`

## 11. Notifications & audit

**Notification** — `id, userId, kind, payload jsonb, readAt?, createdAt` · index `(userId, readAt, createdAt)`
**AuditLog** — `id, actorId?, action ('auth.login','session.revoke','member.remove','subscription.change',...), targetType, targetId, ip?, metadata jsonb, createdAt` · append-only
**AbuseReport** — `id, reporterId, targetType, targetId, reason, status, createdAt`

## 12. Ownership & authorization boundaries

| Entity               | Who can read                                                | Who can write                                                    |
| -------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------- |
| Message              | Current members, for `seq > max(joinedAtSeq, clearedAtSeq)` | Sender (edit/delete-own); admins (delete-for-everyone in groups) |
| MediaAsset           | Owner; members of conversations where it's attached         | Owner                                                            |
| LocationShare/Update | Members of that conversation while the share is active      | Sharer                                                           |
| Call/Transcript      | Call participants / conversation members per policy         | Server only                                                      |
| AIArtifact           | Requesting user only                                        | Server only                                                      |
| CalendarEvent        | Calendar owner + attendees                                  | Owner (attendees: own response)                                  |
| EventProposal        | `proposedForUserId`                                         | Server creates; that user confirms/dismisses                     |
| Subscription/Payment | Owner                                                       | Server via webhooks only                                         |
| UsageRecord          | Owner (aggregates)                                          | Server only                                                      |
| Interview*           | Owner                                                       | Owner (responses), server (evaluations)                          |

## 13. Retention (defaults, configurable per workspace/user)

| Data                         | Default                                                                  |
| ---------------------------- | ------------------------------------------------------------------------ |
| LocationUpdate history       | 24 h after share ends                                                    |
| Transcripts / segments       | 30 days (Professional AI: user-configurable up to 1 yr)                  |
| AIArtifact                   | Until the user deletes it; summaries of deleted messages are invalidated |
| MessageEditHistory           | 30 days                                                                  |
| Deleted-for-everyone media   | Purged within 24 h                                                       |
| BillingWebhookEvent payloads | 180 days (finance records kept as legally required)                      |
| AuditLog                     | 1 year                                                                   |
