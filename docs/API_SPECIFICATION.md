# Zevora — REST API Specification

> Status: Stage 0 draft for review. Base URL (as seen by the browser): `https://<app>.vercel.app/api/v1`, proxied by Next.js to `https://<api>.onrender.com/api/v1`. All request/response bodies are defined as Zod schemas in `@zevora/contracts`. An OpenAPI document will be generated from them (`zod-to-openapi`) in Stage 2.

## 1. Conventions

- **Auth:** `Authorization: Bearer <accessToken>` (JWT, 15 min). The refresh token is an httpOnly cookie `zv_rt` (`Path=/api/v1/auth`, `Secure`, `SameSite=Lax`, host-only on the web origin; see SECURITY.md §2).
- **CSRF:** cookie-authenticated endpoints (`/auth/refresh`, `/auth/logout`) require the `X-Zevora-CSRF: 1` header plus a strict `Origin` allow-list check.
- **Errors:**
  ```json
  { "error": { "code": "CONVERSATION_NOT_FOUND", "message": "…", "details": {}, "requestId": "…" } }
  ```
  Status codes: 400 validation, 401 unauthenticated, 403 forbidden / entitlement (`code: PLAN_LIMIT_REACHED`), 404, 409 conflict, 413, 422 semantic, 429 rate limited (with `Retry-After`), 5xx.
- **Pagination:** cursor-based. `?cursor=<opaque>&limit=≤100` → `{ items, nextCursor | null }`. Messages also support `beforeSeq` / `afterSeq`.
- **Idempotency:** mutating endpoints that create resources accept an `Idempotency-Key` header (stored 24 h in Redis).
- **Request IDs:** `X-Request-Id` is echoed or generated.
- **Resource access:** a resource that exists but is not accessible returns **404**, not 403, to avoid leaking existence.

## 2. Auth — `/auth`

| Method | Path                        | Body / notes                                                                                       |
| ------ | --------------------------- | -------------------------------------------------------------------------------------------------- |
| POST   | `/auth/register`            | `{ email, password, displayName }` → 201; sends verification email                                 |
| POST   | `/auth/verify-email`        | `{ token }`                                                                                        |
| POST   | `/auth/resend-verification` | `{ email }` (always 202)                                                                           |
| POST   | `/auth/login`               | `{ email, password, device: { platform, label } }` → `{ accessToken, user }` + sets refresh cookie |
| POST   | `/auth/refresh`             | cookie → rotates → `{ accessToken }`                                                               |
| POST   | `/auth/logout`              | revokes current session                                                                            |
| POST   | `/auth/password/forgot`     | `{ email }` (always 202)                                                                           |
| POST   | `/auth/password/reset`      | `{ token, newPassword }` → revokes all sessions                                                    |
| POST   | `/auth/password/change`     | `{ currentPassword, newPassword }`                                                                 |
| GET    | `/auth/google/start`        | → 302 to Google (state + PKCE + nonce kept in Redis, 10 min)                                       |
| GET    | `/auth/google/callback`     | code exchange, ID-token verification → sets cookie → 302 to `FRONTEND_URL/auth/complete`           |
| GET    | `/auth/sessions`            | list active sessions/devices                                                                       |
| DELETE | `/auth/sessions/:id`        | revoke one (emits `session:revoked`)                                                               |
| DELETE | `/auth/sessions`            | revoke all except current                                                                          |
| GET    | `/auth/providers`           | `{ google: boolean }`: which sign-in providers are configured                                      |

## 3. Users & contacts

| Method          | Path                             | Notes                                                                                            |
| --------------- | -------------------------------- | ------------------------------------------------------------------------------------------------ |
| GET             | `/me`                            | current user + profile + settings + plan summary                                                 |
| PATCH           | `/me/profile`                    | displayName, about, privacy fields (unknown fields are ignored)                                  |
| PUT             | `/me/avatar`                     | multipart field `avatar` (JPEG/PNG/WebP, ≤ 5 MB) → re-encoded 512px WebP; 413 / 415 on bad input |
| DELETE          | `/me/avatar`                     | removes the photo and its stored object                                                          |
| PATCH           | `/me/settings`                   | timezone, locale, notification prefs                                                             |
| GET             | `/users/username-available?u=`   | rate limited                                                                                     |
| PATCH           | `/me/username`                   |                                                                                                  |
| GET             | `/users/:id`                     | public profile (respects privacy & blocks)                                                       |
| GET             | `/users/search?q=`               | exact username / email match only (anti-enumeration)                                             |
| GET/POST/DELETE | `/contacts`, `/contacts/:userId` |                                                                                                  |
| GET/POST/DELETE | `/blocks`, `/blocks/:userId`     |                                                                                                  |
| POST            | `/me/export`                     | queues a data-export job → email/notification with a signed link                                 |
| DELETE          | `/me`                            | account deletion (re-auth required; 14-day grace)                                                |

## 4. Conversations

| Method | Path                                                          | Notes                                                   |
| ------ | ------------------------------------------------------------- | ------------------------------------------------------- |
| GET    | `/conversations?context=PERSONAL\|PROFESSIONAL&cursor=`       | list with last message, unread, member preview          |
| POST   | `/conversations/direct`                                       | `{ userId }` → idempotent via `directKey`               |
| POST   | `/conversations/group`                                        | `{ title, memberIds, avatarAssetId? }`                  |
| GET    | `/conversations/:id`                                          |                                                         |
| PATCH  | `/conversations/:id`                                          | title, description, avatar, settings (admin)            |
| POST   | `/conversations/:id/members`                                  | `{ userIds }` (admin)                                   |
| DELETE | `/conversations/:id/members/:userId`                          | remove (admin) or leave (self)                          |
| PATCH  | `/conversations/:id/members/:userId`                          | `{ role }`                                              |
| PATCH  | `/conversations/:id/me`                                       | mute, archive, pin, clear history                       |
| POST   | `/conversations/:id/invite-links` · `POST /invite/:code/join` |                                                         |
| PATCH  | `/conversations/:id/ai`                                       | `{ aiEnabled }` (see SECURITY.md §6 consent rules)      |
| GET    | `/sync?cursor=`                                               | changed conversations since cursor (reconnect recovery) |

## 5. Messages

Sending, editing, reacting and receipts happen over **Socket.IO** (`SOCKET_EVENTS.md`). REST provides reads plus the same service methods for clients without a socket (e.g. share sheet, mobile background):

| Method | Path                                                             | Notes                                                      |
| ------ | ---------------------------------------------------------------- | ---------------------------------------------------------- |
| GET    | `/conversations/:id/messages?beforeSeq=&afterSeq=&limit=`        | paginated history                                          |
| GET    | `/conversations/:id/messages/:messageId/context`                 | jump to a message (search result)                          |
| POST   | `/conversations/:id/messages`                                    | same service as `message:send`; requires `clientMessageId` |
| GET    | `/conversations/:id/pins`                                        |                                                            |
| GET    | `/me/starred?cursor=` · POST/DELETE `/messages/:id/star`         |                                                            |
| GET    | `/messages/:id/info`                                             | per-member delivery/read (groups ≤ 256)                    |
| GET    | `/search/messages?q=&conversationId=&from=&type=&before=&after=` | keyword FTS, authorized members only                       |
| GET    | `/conversations/:id/media?type=IMAGE\|VIDEO\|DOCUMENT`           | gallery                                                    |

## 6. Media

| Method | Path                                                  | Notes                                                                                                                                                            |
| ------ | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/media/uploads`                                      | `{ kind, mime, sizeBytes, filename, sha256? }` → `{ assetId, upload: { method:'PUT', url, headers } \| { multipart: { uploadId, partSize, parts:[{n,url}] } } }` |
| POST   | `/media/uploads/:assetId/complete`                    | `{ parts? }` → 202, processing starts                                                                                                                            |
| GET    | `/media/:assetId`                                     | metadata + status                                                                                                                                                |
| GET    | `/media/:assetId/url?variant=original\|thumb\|poster` | signed GET URL (5 min) after access check                                                                                                                        |
| DELETE | `/media/:assetId`                                     | owner, if unattached                                                                                                                                             |

## 7. Location

| Method | Path                                        | Notes                                          |
| ------ | ------------------------------------------- | ---------------------------------------------- |
| GET    | `/conversations/:id/location-shares/active` | active live shares (for map view on open)      |
| GET    | `/location-shares/:id`                      | current position (members only)                |
| POST   | `/location-shares/:id/stop`                 | REST equivalent of the socket stop             |
| GET    | `/maps/style.json`                          | MapLibre style pointing at self-hosted PMTiles |

## 8. Calls

| Method | Path                       | Notes                                                        |
| ------ | -------------------------- | ------------------------------------------------------------ |
| GET    | `/calls?cursor=`           | call history                                                 |
| GET    | `/calls/:id`               |                                                              |
| POST   | `/calls/:id/ice-servers`   | short-lived TURN credentials (participants only)             |
| POST   | `/calls/:id/sfu-token`     | (Stage 5b) room-scoped token, TTL ≤ 10 min                   |
| POST   | `/calls/:id/transcription` | `{ action: 'request'\|'consent'\|'stop' }` (Professional AI) |

## 9. Workspaces

`GET/POST /workspaces`, `GET/PATCH/DELETE /workspaces/:id`, `GET/POST/DELETE /workspaces/:id/members`, `POST /workspaces/:id/channels`, `GET /workspaces/:id/channels`.

## 10. Calendar

| Method       | Path                                     | Notes                                                                                        |
| ------------ | ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| GET          | `/calendar/events?from=&to=&calendarId=` | expanded occurrences                                                                         |
| POST         | `/calendar/events`                       | `{ title, startsAt, endsAt, timezone, attendees, reminders }`                                |
| PATCH/DELETE | `/calendar/events/:id`                   | reschedules/cancels reminder jobs                                                            |
| POST         | `/calendar/events/:id/respond`           | `{ response }`                                                                               |
| GET          | `/calendar/proposals?status=PENDING`     | AI-detected proposals                                                                        |
| POST         | `/calendar/proposals/:id/confirm`        | `{ overrides: { title?, startsAt?, endsAt?, timezone? } }`. Required fields must be complete |
| POST         | `/calendar/proposals/:id/dismiss`        |                                                                                              |

## 11. AI — `/ai` (all entitlement-checked and metered server-side)

| Method    | Path                                                           | Notes                                                                                                                                                                   |
| --------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| POST      | `/ai/summaries`                                                | `{ conversationId, scope: 'UNREAD'\|'SINCE_LAST_VISIT'\|'RANGE', from?, to? }` → 202 `{ jobId }`; streamed via `ai:job:progress`                                        |
| POST      | `/ai/search`                                                   | `{ query, conversationIds? }` → `{ answer, facts:[{text, sourceMessageIds}], inferences:[…] }`                                                                          |
| POST      | `/ai/assist`                                                   | `{ action: 'REWRITE'\|'SHORTEN'\|'EXPAND'\|'GRAMMAR'\|'TRANSLATE'\|'TONE', tone?, targetLang?, text, conversationId? }` → `{ suggestions: string[] }` (never auto-sent) |
| POST      | `/ai/reply-suggestions`                                        | `{ conversationId }` → `{ suggestions }`                                                                                                                                |
| POST      | `/ai/gif-suggestions`                                          | `{ conversationId }` → `{ queries, results: StickerDTO[] }`                                                                                                             |
| GET       | `/ai/artifacts?kind=&cursor=` · GET/DELETE `/ai/artifacts/:id` |                                                                                                                                                                         |
| GET/PATCH | `/ai/settings`                                                 |                                                                                                                                                                         |
| GET       | `/ai/usage`                                                    | current-period usage vs. entitlements                                                                                                                                   |

## 12. Stickers / GIFs

`GET /stickers/search?q=&kind=` (own library) · `GET /stickers/packs` · `POST /stickers` (user-uploaded personal stickers).

## 13. Interviews — `/interviews` (Professional AI)

| Method | Path                                                            | Notes                                                                                |
| ------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| POST   | `/interviews/sessions`                                          | `{ mode, config }` → session + first question                                        |
| GET    | `/interviews/sessions?cursor=` · GET `/interviews/sessions/:id` |                                                                                      |
| POST   | `/interviews/sessions/:id/responses`                            | `{ questionId, answerText? , audioAssetId? }` → evaluation + next/follow-up question |
| POST   | `/interviews/sessions/:id/voice-turn`                           | audio chunk upload → STT → LLM → TTS (Stage 8)                                       |
| POST   | `/interviews/sessions/:id/hint`                                 | `{ questionId, level }`                                                              |
| POST   | `/interviews/sessions/:id/submissions`                          | `{ questionId, language, code }` → 202; result via socket                            |
| POST   | `/interviews/sessions/:id/complete`                             | → performance report artifact                                                        |
| POST   | `/interviews/mcq`                                               | `{ topic, difficulty, count, timed }`                                                |

## 14. Billing — `/billing`

| Method | Path                            | Notes                                                                                                       |
| ------ | ------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| GET    | `/billing/plans`                | public; from DB                                                                                             |
| GET    | `/billing/subscription`         | current status + entitlements                                                                               |
| POST   | `/billing/subscriptions`        | `{ planKey }` → Razorpay `subscription_id` + public key for Checkout                                        |
| POST   | `/billing/subscriptions/verify` | Checkout callback signature check → **only** marks "pending confirmation"; access is granted by the webhook |
| POST   | `/billing/subscription/cancel`  | `{ atPeriodEnd: true }`                                                                                     |
| POST   | `/billing/subscription/change`  | `{ planKey }` upgrade/downgrade                                                                             |
| GET    | `/billing/payments?cursor=`     | history                                                                                                     |
| POST   | `/webhooks/razorpay`            | raw body, `X-Razorpay-Signature` HMAC-SHA256 verification, idempotent by event id                           |

## 15. Notifications

`GET /notifications?cursor=` · `POST /notifications/read` · `POST /push/subscriptions` (Web Push subscription) · `DELETE /push/subscriptions/:id`.

## 16. Health

`GET /health/live` · `GET /health/ready` (not under `/api/v1`, no auth).
