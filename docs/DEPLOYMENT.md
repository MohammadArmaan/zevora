# Zevora — Deployment

> Status: Stage 0 draft for review

## 1. Environments

| Env        | Web                             | API / Worker                                     | DB                                             | Redis              | Storage           |
| ---------- | ------------------------------- | ------------------------------------------------ | ---------------------------------------------- | ------------------ | ----------------- |
| local      | `next dev` (host)               | `tsx watch` (host) **or** compose `api`          | compose Postgres 17 + pgvector (port **5433**) | compose Redis 7    | compose RustFS    |
| preview    | Vercel preview (`*.vercel.app`) | shared **staging** Render service (later)        | Neon branch `staging`                          | Upstash staging DB | S3 staging bucket |
| production | Vercel `<app>.vercel.app`       | Render `<api>.onrender.com` (free plan to start) | Neon `main`                                    | Upstash prod DB    | AWS S3            |

Local dev deliberately uses plain Postgres/Redis containers rather than Neon/Upstash, so it works offline and tests stay fast. Put Neon, Upstash, S3 and Render in the same region (Singapore / `ap-southeast-1`, the closest to India) to keep latency low.

## 2. Docker

`infrastructure/docker/api.Dockerfile` (multi-stage, built from the repo root) has three useful targets:

| Target              | Contents                                                                             | Used by                                          |
| ------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------ |
| `runtime` (default) | `node:24-slim` + tini, non-root `node` user, pruned production deps, bundled `dist/` | Render web service, k8s API + worker Deployments |
| `migrator`          | Full workspace + Prisma CLI; runs `prisma migrate deploy`                            | compose `migrate` service, k8s `Job`             |
| `build` / `prune`   | intermediate                                                                         | —                                                |

- The API is bundled with tsup and the workspace packages (`contracts`, `db`) are inlined, so the runtime image only needs third-party production dependencies. The Prisma CLI (~250 MB) is **not** in the runtime image.
- The worker uses the same image with `node dist/worker.js`.
- No `.env` is copied (`.dockerignore`). `HEALTHCHECK` hits `/health/live`.
- ffmpeg is added in Stage 4 (media processing), possibly as a separate media-worker image.

`docker-compose.yml`: `postgres`, `redis`, `s3` (RustFS) + `s3-init`, `mailpit`; profile `full` adds `migrate` → `api` → `worker` built from the Dockerfile. The Next.js app is not containerized.

## 3. Render (API)

Blueprint: `infrastructure/render/render.yaml` (Render → New → Blueprint → path `infrastructure/render/render.yaml`).

**Free plan setup (current):**

| Concern                                                            | Approach                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sleeps after ~15 min idle (cold start ≈ 30–60 s, drops WebSockets) | **(1)** API self-ping: `KEEPALIVE_URL=https://<api>.onrender.com/health/live` every 4 min keeps a running instance awake. **(2)** GitHub Actions `keep-alive.yml` pings every 5 min and can _wake_ a sleeping instance (set repo variable `API_HEALTH_URL`). One always-on service fits Render's 750 free instance-hours/month. |
| No background workers on free plan                                 | `RUN_WORKER_IN_PROCESS=true`: BullMQ processors run inside the API process                                                                                                                                                                                                                                                      |
| No pre-deploy command on free plan                                 | `deploy.yml` runs `prisma migrate deploy` against Neon from GitHub Actions, **then** calls the Render deploy hook (`autoDeployTrigger: off`)                                                                                                                                                                                    |
| Health check                                                       | `/health/live`, not `/ready`: Render probes constantly, and DB probes would keep Neon's free compute from ever suspending                                                                                                                                                                                                       |
| 512 MB RAM                                                         | Fine for Stages 1–3. Media processing (ffmpeg) and local embeddings (Stage 4/6) need a paid instance or a separate worker                                                                                                                                                                                                       |

GitHub caveats: scheduled workflows run best-effort (can be delayed) and are disabled automatically after 60 days without repository activity. This is why the self-ping exists as well.

**Email on the free plan:** Render blocks outbound SMTP ports 25, 465 and 587 there. Use a provider that offers another port (Brevo, `smtp-relay.brevo.com:2525`) or a paid instance.

**When moving to a paid plan:** add a separate `worker` service (same image, `dockerCommand: node dist/worker.js`), set `RUN_WORKER_IN_PROCESS=false`, unset `KEEPALIVE_URL`, switch the health check to `/health/ready`, and optionally use `preDeployCommand` for migrations.

Operational notes:

- **WebSockets** work on Render web services. Clients use `transports: ['websocket']`, so no sticky sessions are needed; the Redis adapter fans events out across instances.
- **Graceful shutdown:** SIGTERM → readiness flips to 503 → HTTP server closes → workers close → Prisma/Redis disconnect → exit 0 (verified in the container). Socket.IO clients reconnect elsewhere and run gap recovery.
- **Filesystem is ephemeral:** nothing persistent is written to local disk.
- **No inbound UDP:** Render cannot host TURN or an SFU (see §6).
- **Redis outages:** BullMQ connections retry forever (`maxRetriesPerRequest: null`); cache connections fail fast so features degrade instead of hanging.

## 4. Neon

- `DATABASE_URL`: pooled endpoint (`…-pooler…`, `sslmode=require`) for runtime; Prisma connection limit tuned per instance.
- `DIRECT_DATABASE_URL`: direct endpoint for migrations only.
- Enable `pgvector` (`CREATE EXTENSION vector`) and `citext` in the first migration.
- Production: disable scale-to-zero (cold starts add latency on the first query); enable point-in-time restore; branch `staging` from `main` for the preview environment.

## 5. Vercel (web)

- Project root directory `apps/web` (Vercel detects pnpm + Turborepo).
- Env: `API_ORIGIN=https://<api>.onrender.com` and `PROXY_SHARED_SECRET` (both server-side only, used by `src/proxy.ts`; the secret must equal the API's), `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SOCKET_URL=https://<api>.onrender.com`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`. No other server secrets. (The VAPID keys live only on the API.)
- **REST goes through the web origin.** `src/proxy.ts` (Next 16's replacement for middleware) forwards `/api/v1/*` and `/api/health/*` to `API_ORIGIN`, adding `x-zevora-proxy-secret` and `x-zevora-client-ip`. The API trusts that client IP (for rate limits and session metadata) only when the secret matches. The browser never calls `onrender.com` for REST, so the refresh cookie is first-party on `*.vercel.app`, and CORS isn't involved for REST at all.
- **WebSockets go direct** to `NEXT_PUBLIC_SOCKET_URL` (Vercel cannot proxy them). The socket authenticates with the in-memory access token in the handshake, so it doesn't need cookies. CORS on the API allows `FRONTEND_URL` (+ `CORS_ORIGINS`) for the Socket.IO handshake.
- Google OAuth redirect URI: `https://<app>.vercel.app/api/v1/auth/google/callback` (proxied to the API).
- Preview deployments get unique URLs. Since REST is same-origin via the proxy, previews work for REST automatically; for sockets, add the preview origin pattern to the staging API's `CORS_ORIGINS`.
- The long-running Socket.IO server is **never** deployed as a Vercel function.

## 6. Media VPS (self-hosted; Stage 5 and 8)

When needed (TURN relay for 1:1 calls behind strict NATs, self-hosted LiveKit later, code sandbox), a small Linux VPS (any provider; 2 vCPU / 4 GB to start), managed with Docker Compose from `infrastructure/media-vps/`:

- **coturn**: UDP/TCP 3478, TLS 5349, relay port range (e.g. 49160–49200/udp), `use-auth-secret` with `TURN_SHARED_SECRET` shared with the API, `realm=zevora.<tld>`, `no-multicast-peers`, denied private IP ranges (prevents SSRF through the relay).
- **LiveKit** (Stage 5b): LiveKit Cloud free tier first; this VPS hosts LiveKit OSS later if we self-host.
- **sandbox-runner** (Stage 8): preferably a **separate** VPS from the media services, with gVisor installed.
- Host hardening: firewall allowing only the required ports, SSH keys only, unattended security upgrades.

## 7. Object storage (S3-compatible: Neon storage / AWS S3)

Production currently uses Neon's S3-compatible storage (`AWS_ENDPOINT_URL_S3` = the Neon storage endpoint, bucket `zevora`). The API speaks plain S3, so switching to AWS S3 is a config change (empty `AWS_ENDPOINT_URL_S3`).

- **Avatars (Stage 2)** are uploaded _to the API_ (multipart, 5 MB cap), validated by decoding, re-encoded with sharp to a 512×512 WebP (EXIF/GPS stripped), then stored privately and served through short-lived signed GET URLs. The bucket must not allow anonymous reads.
- **Google profile photos** are copied into storage the same way when a Google account is first connected and the profile has no photo (only `*.googleusercontent.com`, 5 s timeout, 5 MB cap, no redirects). Later sign-ins never re-import, so a removed or replaced photo stays that way.
- **Chat media (Stage 4)** will use presigned PUTs straight from the browser plus server-side verification.

Target layout on AWS: `zevora-media` (private; Block Public Access on) and `zevora-public` (map tiles, sticker thumbnails; served through CloudFront later). Bucket CORS allows `PUT`/`GET` from the web origins for presigned uploads. Lifecycle rule: abort incomplete multipart uploads after 1 day. The API uses an IAM user/role limited to these two buckets. Locally, RustFS provides the same S3 API (`AWS_ENDPOINT_URL_S3`, `S3_FORCE_PATH_STYLE=true`).

## 8. Environment variables

`.env.example` is the authoritative list, grouped by module and annotated with the stage that starts using each value. The API validates its environment with Zod at boot (`apps/api/src/config/env.ts`) and refuses to start on invalid configuration. Blank values (`KEY=`) count as "not set".

## 9. CI/CD (GitHub Actions)

| Workflow         | Trigger                         | Does                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`         | PRs, pushes to `main`           | format check → Prisma generate → migrate a Postgres service container → lint → typecheck → tests (incl. integration against Postgres + Redis services) → build. An `e2e` job runs Playwright against the real web + API with Postgres, Redis, Mailpit and RustFS service containers and throwaway keys. A `docker` job builds the runtime image, checks it starts and serves `/health/live`, and builds the migrator image |
| `deploy.yml`     | CI success on `main`, or manual | `prisma migrate deploy` on Neon (secret `NEON_DIRECT_DATABASE_URL`) → Render deploy hook (secret `RENDER_DEPLOY_HOOK_URL`)                                                                                                                                                                                                                                                                                                 |
| `keep-alive.yml` | every 5 min                     | pings `vars.API_HEALTH_URL`                                                                                                                                                                                                                                                                                                                                                                                                |

Vercel deploys the web app from Git on its own (preview per PR, production on `main`).

Migration policy: **expand → migrate → contract**. Migrations must be backward-compatible with the currently running API, because migrations run before the new code is live.

## 10. Backups & recovery

Neon PITR (prod retention ≥ 7 days), a weekly logical dump to object storage, quarterly restore drills. Redis is not a system of record: queues may lose delayed jobs on a full Redis loss, so the reminder scheduler has a **reconciliation sweep** (every 5 min, re-enqueues due-soon reminders from Postgres) that makes this survivable.
