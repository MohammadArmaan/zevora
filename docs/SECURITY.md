# Zevora — Security & Privacy

> Status: Stage 0 draft for review

## 1. Threat model (summary)

| Threat                                                  | Primary controls                                                                                                                                                                        |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account takeover                                        | argon2id, rate-limited login, refresh-token rotation + reuse detection, session list & revoke, email verification                                                                       |
| Horizontal privilege escalation (reading others' chats) | Identity only from verified tokens; membership checks in every service; server-controlled rooms; 404 on inaccessible resources                                                          |
| Socket abuse / spam                                     | Handshake auth, Zod validation per event, Redis rate limits, per-conversation send limits, disconnect + audit on abuse                                                                  |
| Malicious uploads                                       | Presigned uploads with size caps, magic-byte validation, re-encoding images, EXIF stripping, no inline HTML/SVG served from our origin, `Content-Disposition: attachment` for documents |
| Payment fraud                                           | Access granted only from signature-verified, idempotently processed webhooks                                                                                                            |
| Prompt injection / AI data leakage                      | Authorized retrieval only, no agentic actions, validated outputs, citation checks                                                                                                       |
| Code-execution escape                                   | Separate sandbox host, gVisor, no network, resource limits, no secrets on the host                                                                                                      |
| Location stalking                                       | Explicit start, time-boxed shares, visible indicator, instant revoke, short retention, no background collection                                                                         |
| Secret leakage                                          | Secrets only in Render/Vercel env, never in images or the web bundle; `.env*` gitignored; secret scanning in CI                                                                         |

## 2. Authentication

- **Passwords:** argon2id (memory ≥ 19 MiB, t=2, p=1 or stronger), min length 10, check against a local breached-password top-N list (no external call).
- **Access token:** JWT (EdDSA/Ed25519 or HS256 with a 256-bit secret; **recommendation: EdDSA**, so key rotation via `kid` is clean), 15 min TTL, claims `{ sub, sid, did, iat, exp, iss, aud }`. Kept in browser memory only.
- **Refresh token:** 256-bit opaque random value, stored **hashed** (`AuthSession.refreshTokenHash`), 30-day sliding expiry, rotated on every use. Reuse of a rotated token revokes the whole `familyId` and writes an audit log.
- **Cookie:** `zv_rt`, `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth` (host-only, no `Domain`).
  `*.vercel.app` and `*.onrender.com` are different sites, so a cookie set by Render directly would be a third-party cookie and blocked by Safari and others. **Decided approach:** the browser calls REST on the web origin (`/api/v1/*`), and Next.js rewrites proxy it to Render. The cookie is therefore set on, and only sent to, the Vercel origin. When a custom domain is added later, the same setup keeps working unchanged. The API must take the client IP from `X-Forwarded-For` (trust-proxy hops account for Vercel + Render).
- **CSRF:** SameSite=Lax + `Origin` allow-list + custom header requirement on cookie-authenticated endpoints. All other endpoints use the Bearer token (not ambient), so they are not CSRF-able.
- **Google OAuth:** server-side authorization-code flow with PKCE, `state` and `nonce` in Redis (10 min, single use). The ID token is verified against Google's JWKS (`iss`, `aud`, `exp`, `nonce`, `email_verified`). Account linking to an existing email account happens only when Google reports `email_verified=true`, and it notifies the user.
- **Login protection:** per-IP and per-account rate limits, exponential lockout, generic error messages, constant-time comparisons.
- **Sensitive actions** (password/email change, account deletion, revoke all) require a recent auth (≤ 10 min) and are audit-logged.

## 3. Authorization

- `requireAuth` middleware resolves `req.auth = { userId, sessionId, deviceId }` from the JWT and checks the session in a Redis cache (revocation takes effect within ≤ 60 s for REST; immediately for sockets via `session:revoked`).
- **Policies live in services**, e.g. `conversationPolicy.assertMember(userId, conversationId)`, `assertCanSend`, `assertAdmin`. Controllers and socket handlers never implement checks themselves.
- Blocks: a blocked user cannot DM, add to groups, see presence/last seen, or call.
- Entitlements: `entitlements.assert(userId, featureKey, quantity)` runs before any premium operation.

## 4. Transport & infrastructure

- HTTPS/WSS everywhere (Vercel/Render TLS), HSTS on our domains.
- Neon: TLS required (`sslmode=require`); encryption at rest provided by Neon. Upstash: TLS (`rediss://`); encryption at rest per Upstash plan. Object storage: server-side encryption on.
- `helmet` security headers on the API; strict CSP on the web app (`connect-src` limited to the API, WSS, storage, TURN/SFU hosts).
- CORS: an explicit origin allow-list from `CORS_ORIGINS`; `credentials: true` only for allow-listed origins.
- Request body limits (JSON 256 KB; uploads never pass through the API).

## 5. Data protection

- **Media access:** private buckets; signed GET URLs (≤ 5 min) issued only after a membership check; object keys are random UUIDs (unguessable, no PII).
- **Images:** EXIF/GPS metadata stripped during processing. Originals are kept only if the sender chose "HD/original" (still stripped of GPS).
- **Logs:** no message bodies, tokens, passwords, precise coordinates or AI prompts in logs. IDs only.
- **Audit log:** auth events, session revocations, role changes, member removals, AI-consent changes, transcription start/stop, billing changes, data export/deletion.
- **Data export:** async job zips the user's own messages/media references/profile/AI artifacts, available via a signed link for 24 h.
- **Account deletion:** 14-day grace → hard-delete personal data; the user's messages in groups become "Deleted account" tombstones (bodies removed); billing records are kept as legally required.

## 6. AI privacy model

- **Global switch:** `AISettings.aiEnabled` (default **on** for features the user triggers on their own content, e.g. rewriting their own draft).
- **Conversation consent:** AI features that read conversation content (summaries, search, event extraction, embeddings) require `Conversation.aiEnabled`:
  - DMs: both participants must allow it (a request is shown to the other person).
  - Groups: admins enable it; a system message announces the change to all members; members can opt their _own_ messages out of semantic indexing.
- **Transparency:** every AI output is labeled; artifacts are visible only to the requester; users can delete artifacts; artifacts derived from deleted messages are invalidated.
- **Provider data handling:** only the minimum necessary context is sent to Groq; no account identifiers in prompts (names are replaced by stable pseudonyms where possible). Groq's data-retention terms must be reviewed and documented before launch.
- **Meeting transcription:** start requires the Professional AI plan; all participants see a persistent indicator; each participant explicitly consents; non-consenting participants' audio is excluded; anyone can stop it; transcripts are retention-limited.

## 7. End-to-end encryption — explicit position

**Zevora v1 is not end-to-end encrypted.** Messages are encrypted in transit (TLS) and at rest (provider encryption), and the server can read them. That is exactly what makes server-side AI (summaries, search, event extraction) possible.

Marketing, UI and docs **must not** claim E2EE.

**Future path (post-beta):** an opt-in "Private chat" type using an audited protocol (Signal-protocol family or MLS/RFC 9420) where:

- The server stores only ciphertext; AI server features are disabled for those chats.
- On-device AI may be offered later.
- Multi-device key management, backups and key verification UX are their own large project.
  The schema is ready for this (conversation `type`/`settings`, ciphertext stored in `body` with a `metadata.encryption` envelope), but it is not built now.

## 8. Webhooks

- Razorpay: verify `X-Razorpay-Signature` = HMAC-SHA256(raw body, `RAZORPAY_WEBHOOK_SECRET`) with a constant-time compare, **before** JSON parsing (Express route with `express.raw`).
- Idempotency: insert `BillingWebhookEvent(providerEventId)` (from the `x-razorpay-event-id` header) with a unique constraint. A duplicate leads to 200 with no reprocessing.
- Process inside a transaction; respond 2xx quickly; heavy follow-up work is queued.

## 9. Code sandbox (Stage 8)

- Separate host (VPS), never Render; the API talks to it over mTLS or a signed request with a shared secret.
- Each run: fresh container on **gVisor (`runsc`)**, `--network none`, read-only rootfs + small tmpfs, non-root UID, `--pids-limit`, CPU quota, memory cap (256 MB), wall timeout (default 5 s), output cap (64 KB), seccomp default profile, no host mounts, no secrets on the host.
- Language images are pinned by digest. A queue on the runner limits concurrency.
- AI-generated code (e.g. reference solutions used for tests) is executed **only** in the same sandbox, never on the API/worker.

## 10. Location privacy

- Sharing is only possible from an explicit user action. A share always has an expiry (15 min / 1 h / 8 h).
- A persistent "Sharing live location" banner shows while sharing, with stop available from every device.
- Automatic end on: expiry, manual stop, leaving or being removed from the conversation, being blocked, logout of the sharing device, permission revoked (geolocation error code 1).
- Stored history retention: 24 h after the share ends (configurable shorter).

## 11. Rate limiting & abuse

- Redis sliding-window limiter (own implementation, Lua script for atomicity), keyed by IP, user, and (user, conversation).
- New-account throttles (e.g. limits on new DMs to non-contacts per day).
- Abuse reports → `AbuseReport`; admin tools are later.

## 12. Security testing (see DEVELOPMENT_ROADMAP)

Authorization test matrix per endpoint/event, webhook signature/duplicate tests, upload spoofing tests (wrong magic bytes, oversized, polyglots), JWT tamper/expiry tests, refresh reuse detection tests, socket room-escalation tests, `pnpm audit` + secret scanning in CI, and a manual security review at Stage 9.
